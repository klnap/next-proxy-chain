import { spawn, spawnSync } from "node:child_process";
import { copyFile, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const example = join(root, "example/next");
const bunVersion = process.versions.bun;
const [bunMajor = 0, bunMinor = 0, bunPatch = 0] = (bunVersion ?? "").split(".").map(Number);
if (
  bunVersion === undefined ||
  ![bunMajor, bunMinor, bunPatch].every(Number.isFinite) ||
  bunMajor < 1 ||
  (bunMajor === 1 && (bunMinor < 4 || (bunMinor === 4 && bunPatch < 5)))
)
  throw new Error("Run this playground with Bun 1.4.5 or newer.");
const nodeVersion = spawnSync("node", ["-p", "process.versions.node"], { encoding: "utf8" });
const [nodeMajor, nodeMinor] = (nodeVersion.stdout ?? "").trim().split(".").map(Number);
if (
  nodeVersion.error ||
  !Number.isFinite(nodeMajor) ||
  !Number.isFinite(nodeMinor) ||
  nodeMajor < 20 ||
  (nodeMajor === 20 && nodeMinor < 9)
)
  throw new Error("Next.js 16 requires Node.js 20.9 or newer on PATH.");
const envPath = join(example, ".env.local");
try {
  await readFile(envPath, "utf8");
} catch {
  await copyFile(join(example, ".env.example"), envPath);
}
const env = Object.fromEntries(
  (await readFile(envPath, "utf8")).split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match) return [];
    const [, key, value] = match;
    return key === undefined || value === undefined
      ? []
      : [[key, value.replace(/^['"]|['"]$/g, "")]];
  }),
);
const port = process.env.PROXY_CHAIN_PORT ?? env.PROXY_CHAIN_PORT ?? "3300";
const portNumber = Number(port);
if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65_535)
  throw new Error(`Invalid playground port "${port}"; use an integer from 1 to 65535.`);
const checkPort = () =>
  new Promise<void>((resolvePort, reject) => {
    const server = createServer();
    server.once("error", (error) =>
      reject(
        new Error(
          `Cannot use Next Proxy Chain playground port ${port}: ${error.message}. Set PROXY_CHAIN_PORT to a free local port and restart.`,
        ),
      ),
    );
    server.listen(portNumber, "127.0.0.1", () =>
      server.close((error) => (error ? reject(error) : resolvePort())),
    );
  });
await checkPort();
const build = spawnSync("bun", ["run", "build"], { cwd: root, stdio: "inherit" });
if (build.error) throw build.error;
if (build.status !== 0)
  throw new Error("Initial package build failed; the playground was not started.");

const children: Array<ReturnType<typeof spawn>> = [];
let stopping = false;
const descendants = (pid: number): number[] => {
  if (process.platform === "win32") return [];
  const rows = spawnSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" })
    .stdout.trim()
    .split("\n")
    .map((row) => row.trim().split(/\s+/).map(Number));
  const byParent = new Map<number, number[]>();
  for (const [child, parent] of rows)
    if (child && parent) byParent.set(parent, [...(byParent.get(parent) ?? []), child]);
  const collect = (current: number): number[] =>
    (byParent.get(current) ?? []).flatMap((child) => [...collect(child), child]);
  return collect(pid);
};
const shutdown = async (signal: NodeJS.Signals, exitCode = 0) => {
  if (stopping) return;
  stopping = true;
  console.info(`[proxy-chain] stopping playground (${signal})`);
  for (const child of children)
    if (child.pid) {
      for (const pid of descendants(child.pid))
        try {
          process.kill(pid, signal);
        } catch {}
      try {
        process.kill(process.platform === "win32" ? child.pid : -child.pid, signal);
      } catch {}
    }
  await Promise.all(
    children.map((child) =>
      Promise.race([
        new Promise<void>((done) => child.once("exit", () => done())),
        new Promise<void>((done) => setTimeout(done, 1500)),
      ]),
    ),
  );
  process.exit(exitCode);
};
process.on("exit", () => {
  for (const child of children)
    if (child.pid) {
      for (const pid of descendants(child.pid))
        try {
          process.kill(pid, "SIGTERM");
        } catch {}
      try {
        process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM");
      } catch {}
    }
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void shutdown(signal);
  });
const watcher = spawn(process.execPath, ["run", "scripts/watch.ts"], {
  cwd: root,
  stdio: "inherit",
});
watcher.on("exit", (code) => {
  if (!stopping) {
    console.error(`[proxy-chain] package watcher exited (${code ?? "signal"})`);
    void shutdown("SIGTERM", code ?? 1);
  }
});
children.push(watcher);
const app = spawn(process.execPath, ["run", "dev"], {
  cwd: example,
  stdio: "inherit",
  env: { ...process.env, PROXY_CHAIN_PORT: port },
});
app.on("exit", (code) => {
  if (!stopping) {
    console.error(`[proxy-chain] Next.js app exited (${code ?? "signal"})`);
    void shutdown("SIGTERM", code ?? 1);
  }
});
children.push(app);
console.info(`[proxy-chain] Next.js playground: http://localhost:${port}`);
await new Promise<void>(() => {});
