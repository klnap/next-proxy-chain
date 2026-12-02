import { afterEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { retainTestedArtifact } from "../acceptance/retain-artifact.mjs";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), "npc-artifact-retention-"));
  temporaryDirectories.push(directory);
  const source = join(directory, "tested.tgz");
  const destination = join(directory, "artifacts", "candidate.tgz");
  const bytes = Buffer.from("synthetic tested tarball");
  await writeFile(source, bytes);
  const sha512 = createHash("sha512").update(bytes).digest("hex");
  return { source, destination, sha512, bytes };
}

describe("tested artifact retention", () => {
  it("retains and verifies an exact tested tarball", async () => {
    const fixture = await setup();
    await expect(
      retainTestedArtifact(fixture.source, fixture.destination, fixture.sha512),
    ).resolves.toBe(fixture.sha512);
    expect(await readFile(fixture.destination)).toEqual(fixture.bytes);
  });

  it("refuses to overwrite a destination and preserves its existing content", async () => {
    const fixture = await setup();
    await mkdir(dirname(fixture.destination), { recursive: true });
    await writeFile(fixture.destination, "historical artifact");

    await expect(
      retainTestedArtifact(fixture.source, fixture.destination, fixture.sha512),
    ).rejects.toMatchObject({ code: "EEXIST" });
    expect(await readFile(fixture.destination, "utf8")).toBe("historical artifact");
  });

  it("removes only its newly copied artifact when the checksum mismatches", async () => {
    const fixture = await setup();
    await expect(
      retainTestedArtifact(fixture.source, fixture.destination, "0".repeat(128)),
    ).rejects.toThrow("Retained artifact SHA-512 does not match the tested package.");
    await expect(access(fixture.destination)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
