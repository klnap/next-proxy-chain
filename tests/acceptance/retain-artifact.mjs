import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { dirname } from "node:path";

export async function retainTestedArtifact(source, destination, expectedSha512) {
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination, constants.COPYFILE_EXCL);

  try {
    const actualSha512 = createHash("sha512")
      .update(await readFile(destination))
      .digest("hex");
    if (actualSha512 !== expectedSha512) {
      throw new Error("Retained artifact SHA-512 does not match the tested package.");
    }
    return actualSha512;
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }
}
