// Run sequentially with: bun run bench/reference.bench.ts
// Samples are means of ten operations to amortize timer overhead; percentiles are not per-request tails.
import { NextRequest, NextResponse } from "next/server";
import { chain } from "../src/index";

const event = { waitUntil() {} } as never;
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const url = "http://localhost/dashboard";
const native = (_request: NextRequest) => NextResponse.next();
const direct = (_request: NextRequest) => NextResponse.next();
const one = chain([direct], { logger });
const five = chain(
  Array.from({ length: 5 }, (_, index) => ({
    name: `handler-${index}`,
    handle: () => NextResponse.next(),
  })),
  { logger },
);
const ten = chain(
  Array.from({ length: 10 }, (_, index) => ({
    name: `handler-${index}`,
    handle: () => NextResponse.next(),
  })),
  { logger },
);
const requestOverride = chain(
  [
    (request: NextRequest) => {
      const headers = new Headers(request.headers);
      headers.set("x-benchmark", "first");
      return NextResponse.next({ request: { headers } });
    },
    (request: NextRequest) => {
      const headers = new Headers(request.headers);
      headers.delete("x-benchmark");
      return NextResponse.next({ request: { headers } });
    },
  ],
  { logger },
);
const cookieComposition = chain(
  [
    () => {
      const response = NextResponse.next();
      response.headers.append("set-cookie", "session=one; Path=/; HttpOnly; SameSite=Lax");
      response.headers.append(
        "set-cookie",
        "locale=en; Path=/; Expires=Wed, 21 Oct 2037 07:28:00 GMT",
      );
      return response;
    },
    () => {
      const response = NextResponse.next();
      response.headers.append("set-cookie", "session=two; Path=/; HttpOnly; SameSite=Lax");
      return response;
    },
  ],
  { logger },
);

const cases: Array<[string, () => unknown]> = [
  ["native NextResponse.next", () => native(new NextRequest(url))],
  ["chain: 1 handler", () => one(new NextRequest(url), event)],
  ["chain: 5 handlers", () => five(new NextRequest(url), event)],
  ["chain: 10 handlers", () => ten(new NextRequest(url), event)],
  ["chain: request override", () => requestOverride(new NextRequest(url), event)],
  ["chain: cookie composition", () => cookieComposition(new NextRequest(url), event)],
];

const warmupPerCase = 2_000;
const rounds = 3;
const samplesPerRound = 1_500;
const operationsPerSample = 10;

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? 0;
}

async function measure(label: string, operation: () => unknown): Promise<void> {
  for (let i = 0; i < warmupPerCase; i++) await operation();

  const samples: number[] = [];
  const throughput: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const roundStarted = performance.now();
    for (let sample = 0; sample < samplesPerRound; sample++) {
      const started = performance.now();
      for (let op = 0; op < operationsPerSample; op++) await operation();
      samples.push(((performance.now() - started) * 1_000) / operationsPerSample);
    }
    const elapsedMs = performance.now() - roundStarted;
    throughput.push((samplesPerRound * operationsPerSample * 1_000) / elapsedMs);
  }

  samples.sort((a, b) => a - b);
  throughput.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      label,
      samples: samples.length,
      batchSize: operationsPerSample,
      p50BatchMeanUs: Number(percentile(samples, 0.5).toFixed(2)),
      p95BatchMeanUs: Number(percentile(samples, 0.95).toFixed(2)),
      p99BatchMeanUs: Number(percentile(samples, 0.99).toFixed(2)),
      medianThroughputOpsPerSec: Math.round(percentile(throughput, 0.5)),
    }),
  );
}

const memoryBefore = process.memoryUsage();
console.log(
  JSON.stringify({
    environment: {
      bun: Bun.version,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpuCount: navigator.hardwareConcurrency,
    },
    methodology: {
      warmupPerCase,
      rounds,
      samplesPerRound,
      operationsPerSample,
      note: "pXX values describe ten-operation batch means; timer and process scheduling contribute to observed spread",
    },
  }),
);

for (const [label, operation] of cases) await measure(label, operation);

const concurrent = chain(
  Array.from({ length: 5 }, (_, index) => ({ name: `handler-${index}`, handle: () => undefined })),
  { logger },
);
const concurrentRounds: number[] = [];
for (let round = 0; round < rounds; round++) {
  const start = performance.now();
  for (let batch = 0; batch < 300; batch++) {
    await Promise.all(Array.from({ length: 16 }, () => concurrent(new NextRequest(url), event)));
  }
  concurrentRounds.push((300 * 16 * 1_000) / (performance.now() - start));
}
concurrentRounds.sort((a, b) => a - b);
console.log(
  JSON.stringify({
    label: "chain: 5 handlers, 16 requests in parallel",
    independentRuns: rounds,
    requestsPerRun: 4_800,
    medianThroughputRequestsPerSec: Math.round(percentile(concurrentRounds, 0.5)),
  }),
);

const memoryAfter = process.memoryUsage();
console.log(
  JSON.stringify({
    observedProcessMemoryBytes: {
      beforeHeapUsed: memoryBefore.heapUsed,
      afterHeapUsed: memoryAfter.heapUsed,
      beforeRss: memoryBefore.rss,
      afterRss: memoryAfter.rss,
      note: "single-process snapshots without forced GC; not a leak or allocation profile",
    },
  }),
);
