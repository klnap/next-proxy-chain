import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { availableParallelism, freemem, loadavg, tmpdir, totalmem } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import { retainTestedArtifact } from "./retain-artifact.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const benchmarkOnly = process.env.NPC_BENCHMARK_ONLY === "1";
const benchmarkOnlyCompleted = Symbol("benchmark-only-completed");
const temporary = await mkdtemp(join(tmpdir(), "npc-production-"));
const packageStage = join(temporary, "package");
const app = join(temporary, "app");
const unpacked = join(app, "node_modules", "@klnap", "next-proxy-chain");
const rootModules = join(root, "node_modules");
const resolvedRootModules = process.env.NPC_ROOT_MODULES ?? rootModules;
const fixtureModules = join(root, "example/next/node_modules");
const captures = new Map();
let nextProcess;
let sink;
let tlsProxy;

async function retainAcceptedPackage(tarball, packageIdentity) {
  if (!packageIdentity.artifact) return;
  await retainTestedArtifact(tarball, packageIdentity.artifact, packageIdentity.sha512);
  console.log(
    `Retained tested package artifact: ${packageIdentity.artifact} (SHA-512 ${packageIdentity.sha512}).`,
  );
}

async function freePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const { port } = server.address();
  await new Promise((resolveClose, reject) =>
    server.close((error) => (error ? reject(error) : resolveClose())),
  );
  return port;
}

async function copyFixture(source, destination) {
  await cp(source, destination, {
    recursive: true,
    filter(path) {
      const relative = path.slice(source.length).replaceAll("\\", "/");
      return !/(^|\/)node_modules($|\/)|(^|\/)\.next($|\/)|(^|\/)\.env(?:\.|$)/u.test(relative);
    },
  });
}

async function linkWorkspaceDependencies(tarball) {
  const modules = join(app, "node_modules");
  await mkdir(modules, { recursive: true });
  const resolvedRoot = await realpath(resolvedRootModules);
  for (const entry of await readdir(resolvedRoot)) {
    if (entry === "@klnap") continue;
    await cp(join(resolvedRoot, entry), join(modules, entry), { recursive: true });
  }
  for (const entry of await readdir(fixtureModules)) {
    if (entry === "@klnap" || entry === ".bin") continue;
    const target = join(modules, entry);
    if (entry.startsWith("@")) {
      await mkdir(target, { recursive: true });
      for (const scopedEntry of await readdir(join(fixtureModules, entry))) {
        const scopedTarget = join(target, scopedEntry);
        try {
          await access(scopedTarget);
        } catch {
          const sourceTarget = await realpath(join(fixtureModules, entry, scopedEntry));
          const storePath = sourceTarget.slice(resolvedRoot.length);
          assert.ok(
            storePath.startsWith("/.bun/"),
            `fixture dependency is not in the local Bun store: ${entry}/${scopedEntry}`,
          );
          const storeTarget = join(modules, storePath.slice(1));
          await symlink(relative(dirname(scopedTarget), storeTarget), scopedTarget, "junction");
        }
      }
      continue;
    }
    try {
      await access(target);
    } catch {
      const sourceTarget = await realpath(join(fixtureModules, entry));
      const storePath = sourceTarget.slice(resolvedRoot.length);
      assert.ok(
        storePath.startsWith("/.bun/"),
        `fixture dependency is not in the local Bun store: ${entry}`,
      );
      await symlink(`.${storePath}`, target, "junction");
    }
  }
  await mkdir(unpacked, { recursive: true });
  execFileSync("tar", ["-xzf", tarball, "-C", unpacked, "--strip-components=1"], {
    stdio: "inherit",
  });
}

async function startNext(port, externalOrigin) {
  nextProcess = spawn(
    process.execPath,
    [
      join(app, "node_modules/next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: app,
      env: {
        ...process.env,
        NPC_EXTERNAL_ORIGIN: externalOrigin,
        NODE_ENV: "production",
        TMPDIR: temporary,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  nextProcess.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  nextProcess.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (nextProcess.exitCode !== null)
      throw new Error(`Next exited early (${nextProcess.exitCode}):\n${output}`);
    try {
      const response = await fetch(base);
      if (response.ok) return { base, output: () => output };
    } catch {
      /* Wait for the production listener. */
    }
    await delay(250);
  }
  throw new Error(`Next readiness timed out:\n${output}`);
}

async function startTlsProxy(port, targetPort, certificate, key) {
  tlsProxy = createHttpsServer({ cert: certificate, key }, (incoming, outgoing) => {
    const host = `proxy-chain.test:${port}`;
    const headers = {
      ...incoming.headers,
      host,
      "x-forwarded-host": host,
      "x-forwarded-proto": "https",
    };
    const upstream = httpRequest(
      {
        hostname: "127.0.0.1",
        port: targetPort,
        method: incoming.method,
        path: incoming.url,
        headers,
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    upstream.on("error", (error) => {
      outgoing.writeHead(502, { "content-type": "text/plain" });
      outgoing.end(`local TLS proxy failed: ${error.message}`);
    });
    incoming.pipe(upstream);
  });
  await new Promise((resolveListen, reject) => {
    tlsProxy.once("error", reject);
    tlsProxy.listen(port, "127.0.0.1", resolveListen);
  });
  return `https://proxy-chain.test:${port}`;
}

async function stopNext() {
  if (!nextProcess || nextProcess.exitCode !== null) return;
  nextProcess.kill("SIGTERM");
  await Promise.race([
    new Promise((resolveExit) => nextProcess.once("exit", resolveExit)),
    delay(5_000).then(() => {
      if (nextProcess.exitCode === null) nextProcess.kill("SIGKILL");
    }),
  ]);
}

function percentile(samples, value) {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(value * sorted.length) - 1)];
}

const benchmarkModes = ["native", "manual", "manual-equivalent", "chain"];
const benchmarkRequestsPerRun = 300;
const benchmarkWarmupRequests = 30;
const benchmarkRuns = 3;
const benchmarkClockTicks =
  process.platform === "linux"
    ? Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim())
    : null;

function hostWorkloadSnapshot() {
  const topProcessesLifetimeAverageCpu = execFileSync(
    "ps",
    ["-eo", "comm=,pcpu=", "--sort=-pcpu"],
    {
      encoding: "utf8",
    },
  )
    .trim()
    .split("\n")
    .slice(0, 8)
    .map((line) => line.trim().replace(/\s+/gu, " "));
  return {
    loadAverage: loadavg(),
    availableParallelism: availableParallelism(),
    memoryAvailableMiB: Math.round(freemem() / 1024 / 1024),
    memoryTotalMiB: Math.round(totalmem() / 1024 / 1024),
    memoryPressure: readSystemFile("/proc/pressure/memory"),
    cpuPressure: readSystemFile("/proc/pressure/cpu"),
    ioPressure: readSystemFile("/proc/pressure/io"),
    swapActivity:
      readSystemFile("/proc/vmstat")
        ?.split("\n")
        .filter((line) => /^(?:pswpin|pswpout)\s/u.test(line)) ?? null,
    topProcessesLifetimeAverageCpu,
  };
}

function readSystemFile(path) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

async function serverProcessSnapshot(rootPid) {
  if (process.platform !== "linux") return null;
  const processes = new Map();
  for (const entry of await readdir("/proc", { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d+$/u.test(entry.name)) continue;
    try {
      const stat = await readFile(`/proc/${entry.name}/stat`, "utf8");
      const fields = stat
        .slice(stat.lastIndexOf(")") + 2)
        .trim()
        .split(/\s+/u);
      processes.set(Number(entry.name), {
        parent: Number(fields[1]),
        cpuTicks: Number(fields[11]) + Number(fields[12]),
      });
    } catch {
      // Processes can exit while the process table is sampled.
    }
  }

  const descendants = new Set([rootPid]);
  const pending = [rootPid];
  while (pending.length > 0) {
    const parent = pending.pop();
    for (const [pid, processInfo] of processes) {
      if (processInfo.parent === parent && !descendants.has(pid)) {
        descendants.add(pid);
        pending.push(pid);
      }
    }
  }

  let rssKiB = 0;
  for (const pid of descendants) {
    try {
      const status = await readFile(`/proc/${pid}/status`, "utf8");
      rssKiB += Number(status.match(/^VmRSS:\s+(\d+)\s+kB$/mu)?.[1] ?? 0);
    } catch {
      // Processes can exit while memory is sampled.
    }
  }
  return {
    cpuTicksByPid: new Map(
      [...descendants]
        .map((pid) => [pid, processes.get(pid)?.cpuTicks])
        .filter((entry) => entry[1] !== undefined),
    ),
    rssKiB,
    processCount: descendants.size,
  };
}

function serverCpuDeltaMs(before, after) {
  if (!before || !after || !benchmarkClockTicks) return null;
  let ticks = 0;
  for (const [pid, endTicks] of after.cpuTicksByPid) {
    const startTicks = before.cpuTicksByPid.get(pid);
    if (startTicks !== undefined && endTicks >= startTicks) ticks += endTicks - startTicks;
  }
  return (ticks * 1_000) / benchmarkClockTicks;
}

function benchmarkSetCookies(headers) {
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : headers.get("set-cookie")
      ? [headers.get("set-cookie")]
      : [];
}

let serverOutput = () => "";

async function fetchBenchmarkMode(base, mode, requestId) {
  const response = await fetch(`${base}/b/composition-workload?mode=${mode}&sample=${requestId}`, {
    cache: "no-store",
    headers: {
      "x-bench-remove": "must-disappear",
      "x-bench-caller": "identical-input",
    },
  });
  if (response.status !== 200) {
    const body = (await response.text()).slice(0, 2_000);
    assert.fail(
      `benchmark mode=${mode} sample=${requestId} returned ${response.status}: ${body}\n${serverOutput().slice(-6_000)}`,
    );
  }
  const observation = {
    status: response.status,
    responseHeader: response.headers.get("x-bench-response"),
    setCookies: benchmarkSetCookies(response.headers),
    body: await response.json(),
  };
  const composed = mode !== "native";
  assert.equal(observation.responseHeader, composed ? "composed" : null);
  assert.equal(
    observation.setCookies.some((cookie) => cookie.startsWith("npc-bench=ok;")),
    composed,
  );
  assert.equal(observation.body.added, composed ? "present" : null);
  assert.equal(observation.body.removed, composed ? null : "must-disappear");
  return observation;
}

async function verifyCompositionEquivalence(base) {
  const native = await fetchBenchmarkMode(base, "native", "preflight-native");
  const manual = await fetchBenchmarkMode(base, "manual", "preflight-manual");
  const manualEquivalent = await fetchBenchmarkMode(
    base,
    "manual-equivalent",
    "preflight-manual-equivalent",
  );
  const composed = await fetchBenchmarkMode(base, "chain", "preflight-chain");
  const semanticResult = ({ status, responseHeader, setCookies, body }) => ({
    status,
    responseHeader,
    setCookies,
    added: body.added,
    removed: body.removed,
  });
  assert.deepEqual(
    semanticResult(manual),
    semanticResult(composed),
    "manual and chain composition have identical observable response and downstream request semantics",
  );
  assert.deepEqual(
    semanticResult(manualEquivalent),
    semanticResult(composed),
    "manual composition with per-handler cancellation scopes matches chain output",
  );
  assert.equal(native.status, manual.status);
  return {
    native: semanticResult(native),
    manual: semanticResult(manual),
    manualEquivalent: semanticResult(manualEquivalent),
    chain: semanticResult(composed),
    manualEqualsChain: true,
    manualEquivalentEqualsChain: true,
  };
}

async function productionCompositionBenchmark(base, packageIdentity) {
  const equivalence = await verifyCompositionEquivalence(base);
  const summaries = {};
  const hostAtStart = hostWorkloadSnapshot();
  const runOrder = [];

  async function runBatch(mode, concurrency, sampleCount, record) {
    const latencies = [];
    let cursor = 0;
    const warmup = !record;
    const hostBefore = record ? hostWorkloadSnapshot() : null;
    const before = record ? await serverProcessSnapshot(nextProcess.pid) : null;
    const started = performance.now();
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (true) {
          const index = cursor++;
          if (index >= sampleCount) return;
          const requestStarted = performance.now();
          const observation = await fetchBenchmarkMode(
            base,
            mode,
            `${concurrency}-${warmup ? "warmup" : "measured"}-${index}-${Date.now()}`,
          );
          latencies.push(performance.now() - requestStarted);
          if (record) {
            record.lastHeapUsedBytes = observation.body.memory.heapUsed;
            record.lastExternalMemoryBytes = observation.body.memory.external;
          }
        }
      }),
    );
    const durationMs = performance.now() - started;
    if (!record) return;
    const after = await serverProcessSnapshot(nextProcess.pid);
    const hostAfter = hostWorkloadSnapshot();
    const cpuMs = serverCpuDeltaMs(before, after);
    record.latencies.push(...latencies);
    record.runThroughputRps.push((sampleCount * 1_000) / durationMs);
    record.runCpuMs.push(serverCpuDeltaMs(before, after));
    record.serverRssAfterKiB.push(after?.rssKiB ?? null);
    record.serverProcessCountAfter.push(after?.processCount ?? null);
    record.perRun.push({
      p50LatencyMs: percentile(latencies, 0.5),
      p95LatencyMs: percentile(latencies, 0.95),
      p99LatencyMs: percentile(latencies, 0.99),
      throughputRequestsPerSecond: (sampleCount * 1_000) / durationMs,
      serverCpuMs: cpuMs,
      serverCpuPercent: cpuMs === null ? null : (cpuMs / durationMs) * 100,
      serverRssKiB: after?.rssKiB ?? null,
      serverHeapUsedLastResponseObservationKiB: Math.round(record.lastHeapUsedBytes / 1024),
      serverExternalMemoryLastResponseObservationKiB: Math.round(
        record.lastExternalMemoryBytes / 1024,
      ),
      hostBefore,
      hostAfter,
    });
  }

  for (const concurrency of [1, 12]) {
    for (const mode of benchmarkModes) {
      await runBatch(mode, concurrency, benchmarkWarmupRequests, null);
    }

    const results = new Map(
      benchmarkModes.map((mode) => [
        mode,
        {
          latencies: [],
          runThroughputRps: [],
          runCpuMs: [],
          serverRssAfterKiB: [],
          serverProcessCountAfter: [],
          serverHeapUsedAfterKiB: [],
          perRun: [],
        },
      ]),
    );
    const orders = [
      ["native", "manual", "manual-equivalent", "chain"],
      ["manual", "chain", "native", "manual-equivalent"],
      ["manual-equivalent", "native", "chain", "manual"],
    ];
    for (let run = 0; run < benchmarkRuns; run++) {
      const order = orders[run];
      runOrder.push({ concurrency, run: run + 1, modes: order });
      for (const mode of order) {
        const result = results.get(mode);
        await runBatch(mode, concurrency, benchmarkRequestsPerRun, result);
        result.serverHeapUsedAfterKiB.push(Math.round(result.lastHeapUsedBytes / 1024));
      }
    }

    const modeSummaries = Object.fromEntries(
      [...results].map(([mode, result]) => [
        mode,
        {
          runs: benchmarkRuns,
          requestsPerRun: benchmarkRequestsPerRun,
          samples: result.latencies.length,
          failedRequests: benchmarkRuns * benchmarkRequestsPerRun - result.latencies.length,
          requestErrorRate:
            (benchmarkRuns * benchmarkRequestsPerRun - result.latencies.length) /
            (benchmarkRuns * benchmarkRequestsPerRun),
          p50LatencyMs: percentile(result.latencies, 0.5),
          p95LatencyMs: percentile(result.latencies, 0.95),
          p99LatencyMs: percentile(result.latencies, 0.99),
          rawLatencySamplesMs: result.latencies,
          medianThroughputRequestsPerSecond: percentile(result.runThroughputRps, 0.5),
          medianServerCpuMsPerRun: percentile(result.runCpuMs, 0.5),
          medianServerCpuPercent: (() => {
            const samples = result.perRun
              .map(({ serverCpuPercent }) => serverCpuPercent)
              .filter(Number.isFinite);
            return samples.length ? percentile(samples, 0.5) : null;
          })(),
          serverCpuMsPerRun: result.runCpuMs,
          serverRssAfterBatchKiB: result.serverRssAfterKiB,
          serverHeapUsedLastResponseObservationPerRunKiB: result.serverHeapUsedAfterKiB,
          serverProcessCountAfterBatch: result.serverProcessCountAfter,
          perRun: result.perRun,
        },
      ]),
    );
    const contrast = (baseline, measured) => ({
      p50LatencyDeltaMs: measured.p50LatencyMs - baseline.p50LatencyMs,
      p95LatencyDeltaMs: measured.p95LatencyMs - baseline.p95LatencyMs,
      p99LatencyDeltaMs: measured.p99LatencyMs - baseline.p99LatencyMs,
      throughputDeltaRequestsPerSecond:
        measured.medianThroughputRequestsPerSecond - baseline.medianThroughputRequestsPerSecond,
      throughputDeltaPercent:
        ((measured.medianThroughputRequestsPerSecond - baseline.medianThroughputRequestsPerSecond) /
          baseline.medianThroughputRequestsPerSecond) *
        100,
      serverCpuDeltaMsPerRun: measured.medianServerCpuMsPerRun - baseline.medianServerCpuMsPerRun,
    });
    summaries[concurrency] = {
      modes: modeSummaries,
      chainMinusManual: contrast(modeSummaries.manual, modeSummaries.chain),
      chainMinusManualEquivalent: contrast(modeSummaries["manual-equivalent"], modeSummaries.chain),
      manualEquivalentMinusManual: contrast(
        modeSummaries.manual,
        modeSummaries["manual-equivalent"],
      ),
      chainMinusNative: contrast(modeSummaries.native, modeSummaries.chain),
    };
  }

  console.log(
    JSON.stringify(
      {
        productionCompositionBenchmark: {
          workload:
            "same three handlers: request-header add/delete materialized for later handlers, response header and Set-Cookie, then internal rewrite; response body fully consumed",
          modeLabels: {
            native: "native NextResponse.rewrite; minimum framework baseline",
            manual: "specialized manual composition with a shared signal",
            "manual-equivalent": "manual composition with per-handler cancellation scopes",
            chain: "next-proxy-chain composition",
          },
          manualComposition:
            "specialized dispatcher invokes the same handlers with one shared request-cancellation signal, materializes the complete request override for later handlers, and merges response metadata without chain()",
          equivalentManualComposition:
            "specialized dispatcher gives each handler a separate cooperative request-cancellation scope and materializes the complete request override, without using chain()",
          command: "NPC_BENCHMARK_ONLY=1 bun run verify:production",
          package: packageIdentity,
          warmupRequestsPerModeAndConcurrency: benchmarkWarmupRequests,
          independentInterleavedRuns: benchmarkRuns,
          requestsPerModePerRun: benchmarkRequestsPerRun,
          concurrencyLevels: [1, 12],
          runOrder,
          cpuMeasurement: "Linux process-tree user+system CPU tick deltas for the Next.js server",
          memoryMeasurement:
            "sum of Next.js server process-tree RSS; Route Handler process heap after each batch",
          cancellationScopeMeasurement:
            "preflight asserts shared signal identity in specialized manual mode and distinct, non-aborted per-handler signals in equivalent manual and chain modes; no request abort is included in timed samples",
          equivalence,
          hostAtStart,
          hostAtEnd: hostWorkloadSnapshot(),
          results: summaries,
        },
      },
      null,
      2,
    ),
  );
}

try {
  await mkdir(packageStage, { recursive: true });
  for (const file of ["package.json", "tsconfig.json", "README.md", "CHANGELOG.md", "LICENSE"]) {
    await cp(join(root, file), join(packageStage, file));
  }
  await cp(join(root, "src"), join(packageStage, "src"), { recursive: true });
  await symlink(resolvedRootModules, join(packageStage, "node_modules"), "junction");
  await mkdir(join(packageStage, "dist"), { recursive: true });
  await writeFile(join(packageStage, "dist/index.js"), "// stale artifact sentinel\n");
  const packOutput = execFileSync("npm", ["pack", "--json", "--pack-destination", temporary], {
    cwd: packageStage,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  // npm 11 prints an array and npm 12 an object; lifecycle output precedes either.
  const jsonStart = Math.max(packOutput.lastIndexOf("\n["), packOutput.lastIndexOf("\n{"));
  assert.notEqual(jsonStart, -1, `npm pack did not return JSON metadata:\n${packOutput}`);
  const packMetadata = JSON.parse(packOutput.slice(jsonStart + 1));
  const packed = Array.isArray(packMetadata)
    ? packMetadata[0]
    : packMetadata["@klnap/next-proxy-chain"];
  const tarball = join(temporary, packed.filename);
  const packageBytes = await readFile(tarball);
  const packageIdentity = {
    name: "@klnap/next-proxy-chain",
    version: packed.version,
    filename: packed.filename,
    files: packed.files.length,
    size: packed.size,
    unpackedSize: packed.unpackedSize,
    integrity: packed.integrity,
    sha512: createHash("sha512").update(packageBytes).digest("hex"),
  };
  if (process.env.NPC_ARTIFACT_OUT) {
    packageIdentity.artifact = resolve(process.env.NPC_ARTIFACT_OUT);
  }
  const declaration = execFileSync("tar", ["-xOf", tarball, "package/dist/index.d.ts"], {
    encoding: "utf8",
  });
  assert.match(declaration, /null/u, "packed declarations include null continuation");
  assert.doesNotMatch(
    declaration,
    /defineHandler|NativeProxy|HandlerContext|HandlerConfig/u,
    "removed names are absent from declarations",
  );
  const manifest = JSON.parse(
    execFileSync("tar", ["-xOf", tarball, "package/package.json"], { encoding: "utf8" }),
  );
  assert.equal(Object.keys(manifest.exports["."]).length, 2);
  assert.deepEqual(manifest.dependencies ?? {}, {});

  await copyFixture(join(root, "example/next"), app);
  await writeFile(
    join(app, "next.config.ts"),
    'import type { NextConfig } from "next";\n\nconst config: NextConfig = { experimental: { cpus: 2 }, turbopack: { root: process.cwd() } };\n\nexport default config;\n',
  );
  const appManifestPath = join(app, "package.json");
  const appManifest = JSON.parse(await readFile(appManifestPath, "utf8"));
  appManifest.dependencies["@klnap/next-proxy-chain"] = "4.0.0";
  await writeFile(appManifestPath, `${JSON.stringify(appManifest, null, 2)}\n`);
  await linkWorkspaceDependencies(tarball);
  for (const dependency of ["next/package.json", "react/package.json", "react-dom/package.json"]) {
    await access(join(app, "node_modules", dependency));
  }

  sink = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const snapshot = {
      method: request.method,
      headers: request.headers,
      body: Buffer.concat(chunks).toString("base64"),
    };
    captures.set(request.url, snapshot);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(snapshot));
  });
  await new Promise((resolveListen, reject) => {
    sink.once("error", reject);
    sink.listen(0, "127.0.0.1", resolveListen);
  });
  const externalOrigin = `http://127.0.0.1:${sink.address().port}`;
  const port = await freePort();
  let secureBase;
  let tlsPort;
  let certificatePath;
  let keyPath;
  if (!benchmarkOnly) {
    tlsPort = await freePort();
    const tlsDirectory = join(temporary, "tls");
    await mkdir(tlsDirectory, { recursive: true });
    certificatePath = join(tlsDirectory, "certificate.pem");
    keyPath = join(tlsDirectory, "key.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-keyout",
        keyPath,
        "-out",
        certificatePath,
        "-subj",
        "/CN=proxy-chain.test",
        "-addext",
        "subjectAltName=DNS:proxy-chain.test",
      ],
      { stdio: "ignore", timeout: 15_000 },
    );
  }
  execFileSync(
    process.execPath,
    [join(app, "node_modules/next/dist/bin/next"), "build", "--webpack"],
    {
      cwd: app,
      env: {
        ...process.env,
        NPC_EXTERNAL_ORIGIN: externalOrigin,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        TMPDIR: temporary,
      },
      stdio: "inherit",
      timeout: 180_000,
    },
  );
  const { base, output: nextOutput } = await startNext(port, externalOrigin);
  serverOutput = nextOutput;
  if (!benchmarkOnly) {
    secureBase = await startTlsProxy(
      tlsPort,
      port,
      await readFile(certificatePath),
      await readFile(keyPath),
    );
  }
  const nextVersion = JSON.parse(
    await readFile(join(app, "node_modules/next/package.json"), "utf8"),
  ).version;
  await productionCompositionBenchmark(base, {
    ...packageIdentity,
    runtime: { node: process.version, next: nextVersion },
  });

  if (benchmarkOnly) {
    await retainAcceptedPackage(tarball, packageIdentity);
    throw benchmarkOnlyCompleted;
  }

  const canaries = {
    authorization: "Bearer synthetic-canary",
    cookie: "npc-session=synthetic-canary",
    "x-app-api-key": "synthetic-api-canary",
    "x-proxy-added": "client-original",
    "x-remove-me": "must-disappear",
    "x-response-only": "client-input-canary",
    "x-middleware-rewrite": "http://attacker.invalid/",
  };
  for (const variant of ["native", "chain", "native-strip", "chain-strip", "terminal"]) {
    const response = await fetch(`${base}/external/${variant}`, {
      headers: canaries,
      redirect: "manual",
    });
    if (variant === "terminal") {
      assert.equal(response.status, 202);
      assert.equal(
        captures.has("/capture/terminal"),
        false,
        "terminal response prevents staged external request",
      );
      continue;
    }
    assert.equal(response.status, 200, `${variant} external rewrite reaches sink`);
    const capture = captures.get(`/capture/${variant}`);
    assert.ok(capture, `${variant} destination request captured`);
    assert.equal(capture.headers["x-proxy-added"], "second-stage");
    assert.equal(
      capture.headers["x-remove-me"],
      undefined,
      "explicit request-header deletion survives",
    );
    assert.equal(
      capture.headers.authorization,
      variant.endsWith("strip") ? undefined : canaries.authorization,
    );
    assert.equal(capture.headers.cookie, variant.endsWith("strip") ? undefined : canaries.cookie);
    assert.equal(
      capture.headers["x-app-api-key"],
      variant.endsWith("strip") ? undefined : canaries["x-app-api-key"],
    );
    assert.equal(
      capture.headers["x-middleware-rewrite"],
      undefined,
      "client protocol-looking header is filtered by Next",
    );
    assert.equal(
      capture.headers["x-response-only"],
      "response-canary",
      "the handler-generated response header follows native Next.js external-rewrite semantics",
    );
  }
  for (const suffix of ["", "-strip"]) {
    const native = captures.get(`/capture/native${suffix}`);
    const composed = captures.get(`/capture/chain${suffix}`);
    for (const header of [
      "authorization",
      "cookie",
      "x-app-api-key",
      "x-proxy-added",
      "x-remove-me",
      "x-response-only",
    ]) {
      assert.equal(
        composed.headers[header],
        native.headers[header],
        `native and chain ${suffix || "forwarding"} behavior agrees for ${header}`,
      );
    }
  }

  const nullResponse = await fetch(`${base}/native-null`);
  assert.equal((await nullResponse.json()).continued, "true", "null continues to the next handler");
  assert.equal((await fetch(`${base}/terminal`)).status, 202);
  for (const matched of [
    "/gs/edit",
    "/gs/a/b/edit",
    "/gs-root",
    "/x/y/gs-root",
    "/gs-all",
    "/gs-all/a/b",
  ]) {
    const response = await fetch(`${base}${matched}`);
    assert.equal(response.status, 202, `include globstar matches ${matched}`);
    assert.equal(await response.text(), "globstar");
  }
  for (const [missed, status] of [
    ["/gs", 200],
    ["/gs/editor", 404],
    ["/gs/edit/more", 404],
  ]) {
    const response = await fetch(`${base}${missed}`);
    assert.equal(response.status, status, `include globstar skips ${missed}`);
    assert.notEqual(await response.text(), "globstar");
  }
  for (const included of ["/gsx", "/gsx/a", "/gsx/a/b"]) {
    const response = await fetch(`${base}${included}`);
    assert.equal(response.status, 203, `scope includes ${included}`);
    assert.equal(await response.text(), "globstar-scoped");
  }
  for (const excluded of ["/gsx/skip", "/gsx/a/skip"]) {
    const response = await fetch(`${base}${excluded}`);
    assert.equal(response.status, 404, `exclude globstar skips ${excluded}`);
    assert.notEqual(await response.text(), "globstar-scoped");
  }
  assert.equal((await fetch(`${base}/timeout`)).status, 504);
  assert.equal((await fetch(`${base}/error`)).status, 500);
  assert.equal((await fetch(base)).headers.get("x-proxy-chain"), "active");
  const nativeRejectedTask = await fetch(`${base}/waituntil-reject-native`);
  const composedRejectedTask = await fetch(`${base}/waituntil-reject-chain?id=rejection-probe`);
  assert.equal(composedRejectedTask.status, nativeRejectedTask.status);
  assert.equal(
    (await fetch(base)).status,
    200,
    "native waitUntil rejection does not replace later requests",
  );
  assert.doesNotMatch(nextOutput(), /UnhandledPromiseRejection|unhandled rejection/iu);

  const streamParts = Array.from(
    { length: 4 },
    (_, index) => `part-${index}:${"x".repeat(16_384)}`,
  );
  const streamBody = () => {
    let index = 0;
    return new ReadableStream({
      pull(controller) {
        if (index >= streamParts.length) {
          controller.close();
          return;
        }
        controller.enqueue(Buffer.from(streamParts[index++]));
      },
    });
  };
  const expectedStreamBody = streamParts.join("");
  async function postStream(pathname) {
    const response = await fetch(`${base}${pathname}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: streamBody(),
      duplex: "half",
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const [nativeStream, composedStream] = await Promise.all([
    postStream("/b/native-work-stream"),
    postStream("/b/chain-work-stream"),
  ]);
  assert.equal(nativeStream.body, expectedStreamBody);
  assert.equal(composedStream.body, nativeStream.body);
  assert.equal(composedStream.bytes, Buffer.byteLength(expectedStreamBody));
  assert.ok(composedStream.chunks > 0);

  const browserEngines =
    process.env.NPC_CROSS_BROWSER === "1" ? [chromium, firefox, webkit] : [chromium];
  for (const engine of browserEngines) {
    const browser = await engine.launch({
      headless: true,
      ...(engine === chromium
        ? { args: ["--host-resolver-rules=MAP proxy-chain.test 127.0.0.1"] }
        : {}),
    });
    try {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      await page.goto(`${secureBase}/browser-cookie/set`);
      const cookies = await context.cookies(`${secureBase}/browser-cookie/read`);
      assert.ok(
        cookies.some((cookie) => cookie.name === "browser-host" && cookie.value === "replacement"),
      );
      assert.ok(
        cookies.some((cookie) => cookie.name === "browser-host" && cookie.value === "child-path"),
        "same-name cookies with different paths remain distinct in the browser jar",
      );
      assert.deepEqual(
        new Set(
          cookies.filter((cookie) => cookie.name === "browser-scope").map(({ value }) => value),
        ),
        new Set(["host-only", "domain"]),
        "same-name host-only and Domain cookies remain distinct in the browser jar",
      );
      assert.ok(
        cookies.some(
          (cookie) =>
            cookie.name === "browser-secure" && cookie.value === "stored" && cookie.secure,
        ),
        "Secure cookie is stored over the HTTPS test origin",
      );
      assert.ok(
        cookies.some((cookie) => cookie.name === "browser-host" && cookie.httpOnly),
        "HttpOnly attribute is retained by the browser",
      );
      assert.ok(
        cookies.some(
          (cookie) => cookie.name === "browser-domain" && cookie.value === "plain-domain",
        ),
        "leading-dot and plain Domain spellings replace the same scoped cookie",
      );
      assert.ok(cookies.some((cookie) => cookie.name === "browser-expires"));
      assert.equal(
        cookies.some((cookie) => cookie.name === "browser-deleted"),
        false,
      );
      assert.equal(
        cookies.some((cookie) => cookie.name === "browser-expires-deleted"),
        false,
      );
      await page.goto(`${secureBase}/browser-cookie/read`);
      assert.match(await page.locator("body").textContent(), /browser-host/u);
      const redirectResponse = await page.goto(`${base}/browser-cookie/redirect`);
      assert.ok(redirectResponse?.ok(), "redirect target is loaded by the production server");
      assert.ok(
        (await context.cookies(`${base}/browser-cookie/read`)).some(
          (cookie) => cookie.name === "browser-redirect",
        ),
      );
      const rewriteResponse = await page.goto(`${base}/browser-cookie/rewrite`);
      const rewriteBody = await rewriteResponse?.text();
      assert.ok(
        rewriteResponse?.ok(),
        `rewrite target is loaded by the production server (url=${rewriteResponse?.url()}, status=${rewriteResponse?.status()}, body=${rewriteBody})\n${nextOutput().slice(-6_000)}`,
      );
      assert.ok(
        (await context.cookies(`${base}/browser-cookie/read`)).some(
          (cookie) => cookie.name === "browser-rewrite",
        ),
      );
      const terminalResponse = await page.goto(`${base}/browser-cookie/terminal`);
      assert.equal(terminalResponse?.status(), 202);
      assert.ok(
        (await context.cookies(`${base}/browser-cookie/read`)).some(
          (cookie) => cookie.name === "browser-terminal",
        ),
      );
      const rscRequests = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.searchParams.has("_rsc")) {
          rscRequests.push({
            url: url.href,
            pathname: url.pathname,
            prefetch: request.headers()["next-router-prefetch"] !== undefined,
          });
        }
      });
      const waitForPrefetch = (pathnames) =>
        page.waitForRequest(
          (request) =>
            request.url().includes("_rsc=") &&
            pathnames.includes(new URL(request.url()).pathname) &&
            request.headers()["next-router-prefetch"] !== undefined,
          { timeout: 10_000 },
        );
      const countNavigationRequests = (pathname) =>
        rscRequests.filter((request) => request.pathname === pathname && !request.prefetch).length;
      const chainPrefetchRequest = waitForPrefetch(["/rewrite", "/rewritten"]);
      await page.goto(base);
      await page.getByRole("link", { name: /Rewrite/u }).hover();
      const chainPrefetchResponse = await (await chainPrefetchRequest).response();
      assert.ok(chainPrefetchResponse?.ok(), "chain rewrite target prefetch succeeds");
      // Headers arrive before the body; the click must wait for the full payload to finish.
      assert.equal(await chainPrefetchResponse.finished(), null, "chain prefetch body completes");
      const chainBeforeNavigation = countNavigationRequests("/rewrite");
      await page.getByRole("link", { name: /Rewrite/u }).click();
      await page.getByRole("heading", { name: "Rewritten" }).waitFor();
      const chainPrefetchConsumed = countNavigationRequests("/rewrite") === chainBeforeNavigation;
      const refreshRequest = page.waitForRequest(
        (request) =>
          request.url().includes("_rsc=") &&
          new URL(request.url()).pathname === "/rewrite" &&
          request.headers()["next-router-prefetch"] === undefined,
        { timeout: 10_000 },
      );
      await page.getByRole("button", { name: "Refresh this route" }).click();
      const refreshedPayload = await refreshRequest;
      assert.equal(new URL(refreshedPayload.url()).pathname, "/rewrite");
      assert.ok(
        (await refreshedPayload.response())?.ok(),
        "router.refresh receives a fresh RSC response",
      );
      const nativePrefetchRequest = waitForPrefetch(["/native-rewrite", "/rewritten"]);
      await page.goto(base);
      await page.getByRole("link", { name: /Native rewrite/u }).hover();
      const nativePrefetchResponse = await (await nativePrefetchRequest).response();
      assert.ok(nativePrefetchResponse?.ok(), "native rewrite target prefetch succeeds");
      assert.equal(await nativePrefetchResponse.finished(), null, "native prefetch body completes");
      const nativeBeforeNavigation = countNavigationRequests("/native-rewrite");
      await page.getByRole("link", { name: /Native rewrite/u }).click();
      await page.getByRole("heading", { name: "Rewritten" }).waitFor();
      const nativePrefetchConsumed =
        countNavigationRequests("/native-rewrite") === nativeBeforeNavigation;
      console.log(
        JSON.stringify({
          rscPrefetchComparison: { chainPrefetchConsumed, nativePrefetchConsumed },
        }),
      );
      assert.equal(
        chainPrefetchConsumed,
        nativePrefetchConsumed,
        "chain rewrite prefetch consumption matches the native Next.js rewrite baseline",
      );
      await page.goto(`${base}/action`);
      await page.getByLabel("Submitted value").fill(`reproducible-${engine.name()}`);
      await page.getByLabel("Optional small upload").setInputFiles({
        name: "synthetic.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("synthetic multipart body"),
      });
      await page.getByRole("button", { name: "Submit action" }).click();
      await page.locator("#action-result").waitFor();
      assert.match(page.url(), /proxy=seen/u);
      assert.equal(await page.locator("#upload-name").textContent(), "synthetic.txt");
      assert.equal(
        await page.locator("#action-cookie").textContent(),
        `reproducible-${engine.name()}`,
      );
      await page.goto(`${base}/action`);
      await page.getByLabel("Submitted value").fill("");
      await page.getByRole("button", { name: "Submit action" }).click();
      await page.locator("#action-result").waitFor();
      assert.match(
        page.url(),
        /result=invalid/u,
        "expected Server Action validation failure is returned",
      );
      await page.goto(`${base}/action`);
      await page.getByLabel("Submitted value").fill("throw-expected");
      const actionCookieBeforeFailure = (await context.cookies(`${base}/action`))
        .filter((cookie) => cookie.name === "browser-action")
        .map(({ name, value, path, domain }) => ({ name, value, path, domain }));
      const thrownAction = page.waitForResponse((response) => {
        const request = response.request();
        return request.method() === "POST" && "next-action" in request.headers();
      });
      await page.getByRole("button", { name: "Submit action" }).click();
      const thrownActionResponse = await thrownAction;
      assert.ok(
        thrownActionResponse.status() >= 400,
        `controlled Server Action failure remains an HTTP failure, got ${thrownActionResponse.status()}`,
      );
      assert.equal(thrownActionResponse.headers()["set-cookie"], undefined);
      assert.deepEqual(
        (await context.cookies(`${base}/action`))
          .filter((cookie) => cookie.name === "browser-action")
          .map(({ name, value, path, domain }) => ({ name, value, path, domain })),
        actionCookieBeforeFailure,
        "a thrown Server Action does not mutate the browser cookie jar",
      );
      await page.goto(`${base}/waituntil?id=reproducible-${engine.name()}`);
      await context.close();
    } finally {
      await browser.close();
    }
  }
  const logPath = join(temporary, "next-proxy-chain-playground-waituntil.log");
  const deadline = Date.now() + 5_000;
  let logged = "";
  while (Date.now() < deadline) {
    try {
      logged = await readFile(logPath, "utf8");
    } catch {
      /* first write is pending */
    }
    if (logged.includes("reproducible-chromium:second")) break;
    await delay(100);
  }
  assert.match(logged, /reproducible-chromium:first/u);
  assert.match(logged, /reproducible-chromium:second/u);

  await retainAcceptedPackage(tarball, packageIdentity);
  console.log(
    `Production package/browser verification passed (${packed.filename}, ${packed.files.length} files).`,
  );
} catch (error) {
  if (error !== benchmarkOnlyCompleted) throw error;
} finally {
  await stopNext();
  if (tlsProxy?.listening) await new Promise((resolveClose) => tlsProxy.close(resolveClose));
  if (sink?.listening) await new Promise((resolveClose) => sink.close(resolveClose));
  await rm(temporary, { recursive: true, force: true });
}
