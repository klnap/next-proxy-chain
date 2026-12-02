import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const waitUntilLog = join(tmpdir(), "next-proxy-chain-playground-waituntil.log");

export async function GET() {
  try {
    return Response.json({ markers: await readFile(waitUntilLog, "utf8") });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return Response.json({ markers: "" });
    }
    throw error;
  }
}
