# Contributing

Open short-lived branches and pull requests against `main`. Use squash merges and Conventional
Commit pull request titles.

Install the pinned dependencies and run the package checks before opening a pull request:

```sh
bun install --frozen-lockfile
bun run check
```

The checks cover formatting, linting, typechecking, tests, the dual ESM/CJS build, `publint`, and
Are the Types Wrong. CI also packs the package, type-checks it in an isolated Next.js 16.4.6
consumer, runs the runtime fixture on Node.js 24, and smoke-tests the packed CommonJS consumer on
Node.js 20.9, 22, 24, and 26.

## Production verification and benchmark

Install the frozen Bun dependencies, Playwright Chromium, and OpenSSL, then run:

```sh
bun run verify:production
```

The runner builds and packs the package, installs that artifact in the production Next.js fixture,
and runs HTTP and browser acceptance. Its A/B/C benchmark first checks equivalent native, manual,
and `chain()` rewrite/header/cookie behavior. It warms each mode, then collects three interleaved
runs of 300 requests per mode at concurrency 1 and 12. The JSON report retains latency samples,
percentiles, throughput, server CPU/RSS and per-batch heap/external memory, host pressure, run order,
errors, package identity, and runtime versions. Pooled p99 values are estimates and must be read
with the sample count and between-run variation. These local comparisons are diagnostic, not a
deployment capacity guarantee. To run only the benchmark:

```sh
NPC_BENCHMARK_ONLY=1 bun run verify:production
```

Set `NPC_CROSS_BROWSER=1` to include Firefox and WebKit when their binaries and host libraries are
available. The runner keeps generated files in the OS temporary directory.

Add a changeset for consumer-visible changes:

```sh
bun run changeset
```

Use `patch` for compatible fixes, `minor` for compatible features, and `major` for breaking changes.
Documentation-only, test-only, and internal infrastructure changes do not need a changeset.

## Release process

Changesets opens or updates a release pull request after changes merge to `main`. Merging that
release pull request packs and verifies the package, then publishes the verified artifact through
npm Trusted Publishing. The workflow creates the matching Git tag and GitHub Release afterward.

The trusted publisher workflow is `.github/workflows/release.yml`. Keep its filename synchronized
with the package's npm Trusted Publisher configuration.
