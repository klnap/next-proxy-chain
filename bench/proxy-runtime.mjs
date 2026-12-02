// Run after packing/installing the package into the Next.js 16 acceptance app:
//   node bench/proxy-runtime.mjs /path/to/consumer-app
// Builds and measures a production Next.js server; it does not report synthetic microbenchmarks.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const cwd = resolve(process.argv[2] ?? "tests/acceptance/next16-app");
const port = await new Promise((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") return reject(new Error("No test port assigned."));
    server.close((error) => (error ? reject(error) : resolvePort(address.port)));
  });
});

async function runBuild() {
  const build = spawn("./node_modules/.bin/next", ["build"], {
    cwd,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: "inherit",
  });
  const code = await new Promise((done, reject) => {
    build.once("error", reject);
    build.once("exit", done);
  });
  if (code !== 0) throw new Error(`Next.js production build failed (${code}).`);
}

await runBuild();
const child = spawn(
  "./node_modules/.bin/next",
  ["start", "--hostname", "127.0.0.1", "--port", String(port)],
  {
    cwd,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    detached: process.platform !== "win32",
    stdio: "ignore",
  },
);
const baseUrl = `http://127.0.0.1:${port}`;

async function waitForServer() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Next.js exited early (${child.exitCode}).`);
    try {
      const response = await fetch(`${baseUrl}/bench-native`);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error("Next.js production server did not become ready in 90 seconds.");
}

const percentile = (values, p) =>
  values[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)];
const scenarios = [
  ["Next.js native Proxy", "/bench-native"],
  ...[1, 5, 10, 20].map((count) => [`chain ${count}`, `/bench-chain-${count}`]),
];

try {
  await waitForServer();
  const nextVersion = JSON.parse(
    await readFile(resolve(cwd, "node_modules/next/package.json"), "utf8"),
  ).version;
  console.log(`Node ${process.version}; Next.js ${nextVersion}`);
  console.log(
    "Production HTTP benchmark; 300 warm-up requests per scenario, 5 x 300 measured requests, concurrency 16.",
  );
  console.log(
    "Each request records client-observed latency; throughput includes HTTP/runtime overhead.",
  );

  const serverRss = () => {
    try {
      return (
        Number(
          execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).trim(),
        ) * 1024
      );
    } catch {
      return null;
    }
  };

  for (const [label, path] of scenarios) {
    const url = `${baseUrl}${path}`;
    for (let i = 0; i < 300; i++) {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    }

    const latencies = [];
    const sampleThroughput = [];
    for (let sample = 0; sample < 5; sample++) {
      const started = performance.now();
      for (let offset = 0; offset < 300; offset += 16) {
        const batch = Array.from({ length: Math.min(16, 300 - offset) }, async () => {
          const requestStarted = performance.now();
          const response = await fetch(url);
          assert.equal(response.status, 200);
          await response.arrayBuffer();
          return performance.now() - requestStarted;
        });
        latencies.push(...(await Promise.all(batch)));
      }
      sampleThroughput.push(300 / ((performance.now() - started) / 1_000));
    }
    latencies.sort((a, b) => a - b);
    const throughput =
      sampleThroughput.reduce((total, value) => total + value, 0) / sampleThroughput.length;
    console.log(
      `${label.padEnd(22)} p50=${percentile(latencies, 0.5).toFixed(2)}ms p95=${percentile(latencies, 0.95).toFixed(2)}ms p99=${percentile(latencies, 0.99).toFixed(2)}ms throughput=${throughput.toFixed(0)} req/s`,
    );
  }
  const rss = serverRss();
  console.log(
    `Next server child RSS after benchmark: ${rss === null ? "not available on this platform" : `${(rss / 1024 / 1024).toFixed(1)}MiB`}.`,
  );
} finally {
  if (child.pid) {
    try {
      process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM");
    } catch {}
  }
}
