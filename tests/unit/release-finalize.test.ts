import { describe, expect, it } from "bun:test";
import { finalizeRelease } from "../../scripts/finalize-release.mjs";
import { releaseOutcome } from "../../scripts/release-outcome";
import { hasExpectedGitHubProvenance } from "../../scripts/verify-provenance.mjs";

const identity = {
  token: "test-token",
  repository: "klnap/next-proxy-chain",
  sourceSha: "a".repeat(40),
  publishedPackages: [{ name: "@klnap/next-proxy-chain", version: "5.0.0" }],
  packageName: "@klnap/next-proxy-chain",
  version: "5.0.0",
};

type FakeRef = { object: { type: "commit" | "tag"; sha: string } } | null;
type FakeRelease = {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  immutable: boolean;
} | null;

function createFakeGitHub(initial: { tag?: FakeRef; release?: FakeRelease } = {}) {
  const state: { tag: FakeRef; release: FakeRelease } = {
    tag: initial.tag ?? null,
    release: initial.release ?? null,
  };
  const calls: Array<{ repository: string; path: string; token: string; method: string }> = [];
  const api = async (
    repository: string,
    path: string,
    token: string,
    options?: { method?: string; body?: string },
  ) => {
    calls.push({ repository, path, token, method: options?.method ?? "GET" });
    if (repository !== identity.repository || token !== identity.token)
      throw new Error("Unexpected API scope.");
    if (path === "git/ref/tags/v5.0.0" && !options?.method) return state.tag;
    if (path === "releases/tags/v5.0.0" && !options?.method) return state.release;
    if (path === "git/refs" && options?.method === "POST") {
      state.tag = { object: { type: "commit", sha: JSON.parse(options.body ?? "{}").sha } };
      return state.tag;
    }
    if (path === "releases" && options?.method === "POST") {
      const body = JSON.parse(options.body ?? "{}");
      state.release = {
        tag_name: body.tag_name,
        draft: false,
        prerelease: false,
        immutable: true,
      };
      return state.release;
    }
    throw new Error(`Unexpected API request: ${options?.method ?? "GET"} ${path}`);
  };
  return { api, calls, state };
}

describe("release finalization", () => {
  it("creates the exact source tag and immutable release after publication verification", async () => {
    const fake = createFakeGitHub({ tag: null, release: null });
    const result = await finalizeRelease({ ...identity, api: fake.api });

    expect(result).toEqual({ tag: "v5.0.0", sourceSha: identity.sourceSha });
    expect(fake.state.tag?.object.sha).toBe(identity.sourceSha);
    expect(fake.state.release?.immutable).toBe(true);
    expect(fake.calls.map(({ path, method }) => `${method} ${path}`)).toEqual([
      "GET releases/tags/v5.0.0",
      "GET git/ref/tags/v5.0.0",
      "POST git/refs",
      "GET git/ref/tags/v5.0.0",
      "GET releases/tags/v5.0.0",
      "POST releases",
    ]);
  });

  it("safely resumes a matching tag after a partial publication", async () => {
    const fake = createFakeGitHub({
      tag: { object: { type: "commit", sha: identity.sourceSha } },
      release: null,
    });
    await expect(finalizeRelease({ ...identity, api: fake.api })).resolves.toEqual({
      tag: "v5.0.0",
      sourceSha: identity.sourceSha,
    });
    expect(fake.calls.some(({ path, method }) => path === "git/refs" && method === "POST")).toBe(
      false,
    );
  });

  it("fails closed for mismatched identity, tag, or mutable release state", async () => {
    await expect(
      finalizeRelease({
        ...identity,
        publishedPackages: [{ name: identity.packageName, version: "4.0.0" }],
      }),
    ).rejects.toThrow("Published package identity");

    const mismatchedTag = createFakeGitHub({
      tag: { object: { type: "commit", sha: "b".repeat(40) } },
      release: null,
    });
    await expect(finalizeRelease({ ...identity, api: mismatchedTag.api })).rejects.toThrow(
      "different source commit",
    );

    const mutableRelease = createFakeGitHub({
      tag: { object: { type: "commit", sha: identity.sourceSha } },
      release: { tag_name: "v5.0.0", draft: false, prerelease: false, immutable: false },
    });
    await expect(finalizeRelease({ ...identity, api: mutableRelease.api })).rejects.toThrow(
      "not immutable",
    );
  });

  it("requires post-publication verification and finalization in the workflow outcome", () => {
    const published = {
      prepare: "success" as const,
      mode: "publish",
      version: "skipped" as const,
      pack: "success" as const,
      publish: "success" as const,
      published: "true",
      verify: "success" as const,
      finalize: "success" as const,
    };
    expect(releaseOutcome(published)).toBe("published");
    expect(() => releaseOutcome({ ...published, finalize: "failure" })).toThrow(
      "post-verification GitHub release metadata",
    );
    expect(() => releaseOutcome({ ...published, verify: "failure" })).toThrow(
      "post-verification GitHub release metadata",
    );
  });
});

describe("published provenance source identity", () => {
  const expected = {
    packageName: "@klnap/next-proxy-chain",
    version: "5.0.0",
    repository: "https://github.com/klnap/next-proxy-chain",
    workflowPath: ".github/workflows/release.yml",
    ref: "refs/heads/main",
    commit: "a".repeat(40),
    sha512: "b".repeat(128),
  };

  function attestation(
    overrides: {
      repository?: string;
      workflowPath?: string;
      ref?: string;
      commit?: string;
      sha512?: string;
      predicateType?: string;
    } = {},
  ) {
    const statement = {
      predicateType: overrides.predicateType ?? "https://slsa.dev/provenance/v1",
      subject: [
        {
          name: "pkg:npm/%40klnap/next-proxy-chain@5.0.0",
          digest: { sha512: overrides.sha512 ?? expected.sha512 },
        },
      ],
      predicate: {
        buildDefinition: {
          externalParameters: {
            workflow: {
              repository: overrides.repository ?? expected.repository,
              path: overrides.workflowPath ?? expected.workflowPath,
              ref: overrides.ref ?? expected.ref,
            },
          },
          resolvedDependencies: [
            {
              uri: `git+${overrides.repository ?? expected.repository}@${overrides.ref ?? expected.ref}`,
              digest: { gitCommit: overrides.commit ?? expected.commit },
            },
          ],
        },
      },
    };
    return {
      name: expected.packageName,
      version: expected.version,
      attestationBundles: [
        {
          bundle: {
            dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") },
          },
        },
      ],
    };
  }

  it("accepts provenance for the exact artifact, workflow, ref, and source commit", () => {
    expect(hasExpectedGitHubProvenance([attestation()], expected)).toBe(true);
  });

  it("rejects a wrong repository, workflow, ref, commit, digest, or predicate", () => {
    for (const altered of [
      attestation({ repository: "https://github.com/attacker/repo" }),
      attestation({ workflowPath: ".github/workflows/other.yml" }),
      attestation({ ref: "refs/heads/feature" }),
      attestation({ commit: "c".repeat(40) }),
      attestation({ sha512: "d".repeat(128) }),
      attestation({ predicateType: "https://example.test/untrusted" }),
    ]) {
      expect(hasExpectedGitHubProvenance([altered], expected)).toBe(false);
    }
  });

  it("rejects malformed or missing provenance payloads and malformed entries", () => {
    expect(hasExpectedGitHubProvenance([], expected)).toBe(false);
    expect(hasExpectedGitHubProvenance([null], expected)).toBe(false);
    expect(
      hasExpectedGitHubProvenance(
        [{ name: expected.packageName, version: expected.version }],
        expected,
      ),
    ).toBe(false);
    const valid = attestation();
    const payload = valid.attestationBundles[0].bundle.dsseEnvelope.payload;
    expect(
      hasExpectedGitHubProvenance(
        [{ ...valid, attestationBundles: [{ dsseEnvelope: { payload: `${payload}%%%` } }] }],
        expected,
      ),
    ).toBe(false);
    expect(
      hasExpectedGitHubProvenance(
        [{ ...valid, attestationBundles: [{ dsseEnvelope: { payload: "%%%" } }] }],
        expected,
      ),
    ).toBe(false);
  });

  it("binds provenance to the exact verified npm package and one exact artifact subject", () => {
    const valid = attestation();
    expect(hasExpectedGitHubProvenance([{ ...valid, name: "other-package" }], expected)).toBe(
      false,
    );
    expect(hasExpectedGitHubProvenance([{ ...valid, version: "4.0.0" }], expected)).toBe(false);

    const statement = JSON.parse(
      Buffer.from(valid.attestationBundles[0].bundle.dsseEnvelope.payload, "base64").toString(
        "utf8",
      ),
    );
    statement.subject.push({
      name: "pkg:npm/attacker@5.0.0",
      digest: { sha512: expected.sha512 },
    });
    const multipleSubjects = {
      ...valid,
      attestationBundles: [
        {
          dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") },
        },
      ],
    };
    expect(hasExpectedGitHubProvenance([multipleSubjects], expected)).toBe(false);
  });
});
