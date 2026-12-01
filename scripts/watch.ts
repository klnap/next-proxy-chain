import { spawnSync } from "node:child_process";
import { readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "src");
const staging = join(root, ".dist-development");
const output = join(root, "dist");
const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function snapshot(directory: string): Promise<string> {
  const files: string[] = [];
  async function walk(current: string) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else {
        const info = await stat(path);
        files.push(`${path.slice(directory.length)}:${info.size}:${info.mtimeMs}`);
      }
    }
  }
  await walk(directory);
  return files.sort().join("\n");
}

async function build() {
  await rm(staging, { recursive: true, force: true });
  const result = spawnSync(
    "bun",
    ["run", "tsup", "src/index.ts", "--format", "cjs,esm", "--dts", "--out-dir", staging],
    { cwd: root, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`tsup development build failed (${result.status})`);
  const files = await readdir(staging);
  const required = ["index.cjs", "index.js", "index.d.ts", "index.d.cts"];
  for (const file of required)
    if (!files.includes(file)) throw new Error(`tsup did not produce ${file}`);
  await (await import("node:fs/promises")).mkdir(output, { recursive: true });
  for (const file of required) {
    const staged = join(staging, file);
    const candidate = join(output, `.${file}.next`);
    await readFile(staged);
    await rename(staged, candidate);
    await rename(candidate, join(output, file));
  }
}

let previous = "";
let building = false;
let pending = false;
let stopping = false;
async function requestBuild() {
  if (stopping) return;
  if (building) {
    pending = true;
    return;
  }
  building = true;
  try {
    do {
      pending = false;
      await sleep(120);
      try {
        await build();
        previous = await snapshot(source);
        console.info("[proxy-chain] development distribution updated");
      } catch (error) {
        console.error(
          "[proxy-chain] development build failed; keeping the last usable dist:",
          error,
        );
      }
    } while (pending);
  } finally {
    building = false;
  }
}

await requestBuild();
console.info("[proxy-chain] watching src for TypeScript changes");
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    stopping = true;
  });
while (!stopping) {
  await sleep(300);
  try {
    const current = await snapshot(source);
    if (current !== previous) {
      previous = current;
      pending = true;
      void requestBuild();
    }
  } catch (error) {
    console.error("[proxy-chain] source scan failed:", error);
  }
}
await rm(staging, { recursive: true, force: true });
