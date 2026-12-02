import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validateSecurityException } from "../../scripts/security-exception";

const read = (path: string) => readFileSync(join(import.meta.dir, "../..", path), "utf8");
const exception = JSON.parse(read("security/exceptions/5.0.0.json"));
const exception501 = JSON.parse(read("security/exceptions/5.0.1.json"));
const baselineRaw = read("security/audit-results/5.0.0-bun-audit.json");
const baseline501Raw = read("security/audit-results/5.0.1-bun-audit.json");
const rawStderr = read("security/audit-results/5.0.0-bun-audit.stderr");
const rawExitCode = read("security/audit-results/5.0.0-bun-audit.exit-code");
const lockRaw = read("bun.lock");
const packageManifest = JSON.parse(read("package.json"));
const changesetPath = join(import.meta.dir, "../..", ".changeset/clear-proxies-compose.md");
const changesetText = existsSync(changesetPath)
  ? read(".changeset/clear-proxies-compose.md")
  : undefined;
const changeset501Path = join(import.meta.dir, "../..", ".changeset/native-docs-clarify.md");
const changeset501Text = existsSync(changeset501Path)
  ? read(".changeset/native-docs-clarify.md")
  : undefined;
const changelogText = read("CHANGELOG.md");

const args = (overrides: Record<string, unknown> = {}) => ({
  now: new Date("2026-12-03T00:00:00Z"),
  releaseEnvironment: "5.0.0",
  packageManifest: { ...packageManifest, version: exception.releaseVersion },
  changesetText,
  changelogText,
  exception: {
    ...exception,
    approvedAt: "2026-12-02T00:00:00Z",
    expiresAt: "2026-12-16T00:00:00Z",
  },
  baselineRaw,
  currentRaw: baselineRaw,
  baselineStderr: rawStderr,
  baselineExitCode: rawExitCode,
  rawStderr,
  rawExitCode,
  lockRaw,
  installedNpmVersion: "12.2.3",
  installedTarVersion: "7.5.22",
  ...overrides,
});

describe("release-scoped npm/tar security exception", () => {
  it("accepts only the exact approved 5.0.0 baseline", () => {
    expect(validateSecurityException(args())).toHaveLength(19);
  });

  it("accepts the versioned release after Changesets consumes the Changeset", () => {
    expect(
      validateSecurityException(
        args({
          packageManifest: { ...packageManifest, version: "5.0.0" },
          changesetText: undefined,
          changelogText: `## 5.0.0\n${changelogText}`,
        }),
      ),
    ).toHaveLength(19);
  });

  it("rejects any changed audit report, including a new advisory", () => {
    const changed = JSON.stringify({
      ...JSON.parse(baselineRaw),
      tar: [
        ...JSON.parse(baselineRaw).tar,
        {
          url: "https://github.com/advisories/GHSA-2345-6789-2345",
          severity: "high",
          vulnerable_versions: "*",
        },
      ],
    });
    expect(() => validateSecurityException(args({ currentRaw: changed }))).toThrow(
      "The npm/tar installation or complete audit baseline changed",
    );
  });

  it("rejects an advisory set widened beyond the approved IDs", () => {
    const widened = {
      ...exception,
      approvedAt: "2026-12-02T00:00:00Z",
      expiresAt: "2026-12-16T00:00:00Z",
      advisories: [
        ...exception.advisories,
        { ...exception.advisories[0], id: "GHSA-2345-6789-2345" },
      ],
    };
    expect(() => validateSecurityException(args({ exception: widened }))).toThrow(
      "Only the exact 19 approved high tar advisories may be excepted",
    );
  });

  it("rejects a changed dependency path", () => {
    const changed = structuredClone(args().exception);
    changed.advisories[0].dependencyPaths[0] = "another dependency path";
    expect(() => validateSecurityException(args({ exception: changed }))).toThrow(
      "The exception scope does not exactly match",
    );
  });

  it("rejects an exception longer than 14 days or for another release", () => {
    const tooLong = {
      ...args().exception,
      expiresAt: "2026-12-16T00:00:01Z",
    };
    expect(() => validateSecurityException(args({ exception: tooLong }))).toThrow(
      "invalid validity window",
    );
    expect(() => validateSecurityException(args({ releaseEnvironment: "4.0.0" }))).toThrow(
      "not enabled for this release",
    );
  });

  it("accepts a separate patch-release exception with the same exact baseline and original expiry", () => {
    expect(exception501.expiresAt).toBe(exception.expiresAt);
    const changesetStillPending = changeset501Text !== undefined;
    expect(
      validateSecurityException(
        args({
          releaseEnvironment: "5.0.1",
          exception: exception501,
          packageManifest: changesetStillPending
            ? { ...packageManifest, version: exception501.sourceVersion }
            : { ...packageManifest, version: exception501.releaseVersion },
          changesetText: changesetStillPending ? changeset501Text : undefined,
          changelogText: changesetStillPending
            ? changelogText
            : `## ${exception501.releaseVersion}\n${changelogText}`,
          baselineRaw: baseline501Raw,
          currentRaw: baseline501Raw,
        }),
      ),
    ).toHaveLength(19);
  });

  it("accepts the 5.0.1 release candidate after Changesets consumes the patch Changeset", () => {
    expect(
      validateSecurityException(
        args({
          releaseEnvironment: "5.0.1",
          exception: exception501,
          packageManifest: { ...packageManifest, version: "5.0.1" },
          changesetText: undefined,
          changelogText: `## 5.0.1\n${changelogText}`,
          baselineRaw: baseline501Raw,
          currentRaw: baseline501Raw,
        }),
      ),
    ).toHaveLength(19);
  });

  it("rejects widening the 5.0.1 exception expiry", () => {
    expect(() =>
      validateSecurityException(
        args({
          releaseEnvironment: "5.0.1",
          exception: { ...exception501, expiresAt: "2026-12-17T00:00:00Z" },
          changesetText: changeset501Text,
          baselineRaw: baseline501Raw,
          currentRaw: baseline501Raw,
        }),
      ),
    ).toThrow("invalid validity window");
  });
});
