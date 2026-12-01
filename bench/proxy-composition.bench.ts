// Run with: bun run bench/proxy-composition.bench.ts
// Isolates chain() dispatch overhead from the Next.js HTTP server and route rendering.
import { NextRequest, NextResponse } from "next/server";
import { chain } from "../src/index";

const request = new NextRequest("http://localhost/benchmark");
const event = { waitUntil() {} } as never;
const silent = { debug() {}, info() {}, warn() {}, error() {} };
const handlerCounts = [1, 5, 10, 20];
const samples = 7;
const iterationsPerSample = 5_000;
const warmupIterations = 2_000;

const scenarios: Array<[string, (request: NextRequest, event: never) => Promise<Response>]> = [
  ["Next.js native Proxy", async () => NextResponse.next()],
  ...handlerCounts.map(
    (count) =>
      [
        `chain ${count}`,
        chain(
          Array.from({ length: count }, (_, index) => ({
            name: `no-op-${count}-${index}`,
            handle: () => undefined,
          })),
          { debug: false, logger: silent },
        ),
      ] as [string, (request: NextRequest, event: never) => Promise<Response>],
  ),
];

const percentile = (values: number[], p: number) =>
  values[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)];

console.log(
  `Node ${process.version}; Bun ${Bun.version}; in-process NextRequest dispatch; ${samples} x ${iterationsPerSample} measurements per scenario.`,
);
console.log(
  "Latency percentiles are per-request samples; throughput is completed calls / elapsed seconds.",
);

for (const [label, run] of scenarios) {
  for (let i = 0; i < warmupIterations; i++) await run(request, event);

  const latencies: number[] = [];
  const throughputSamples: number[] = [];
  for (let sample = 0; sample < samples; sample++) {
    const started = performance.now();
    for (let i = 0; i < iterationsPerSample; i++) {
      const requestStarted = performance.now();
      await run(request, event);
      latencies.push((performance.now() - requestStarted) * 1_000);
    }
    throughputSamples.push(iterationsPerSample / ((performance.now() - started) / 1_000));
  }

  latencies.sort((a, b) => a - b);
  const throughput = throughputSamples.reduce((sum, value) => sum + value, 0) / samples;
  console.log(
    `${label.padEnd(22)} p50=${percentile(latencies, 0.5).toFixed(2)}µs p95=${percentile(latencies, 0.95).toFixed(2)}µs p99=${percentile(latencies, 0.99).toFixed(2)}µs throughput=${throughput.toFixed(0)} calls/s rss=${(process.memoryUsage().rss / 1024 / 1024).toFixed(1)}MiB`,
  );
}
