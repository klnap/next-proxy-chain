# Next Proxy Chain playground

A small Next.js App Router application that consumes the local `@klnap/next-proxy-chain` package and demonstrates handler order, matching, rewrites, redirects, request context, terminal responses, errors, timeouts, cancellation, and structured diagnostics.

## Prerequisites

- Bun 1.4.5 or newer
- Node.js 20.9 or newer, as required by Next.js 16

## Start

From the library root:

```bash
bun install
bun run dev
```

Open <http://localhost:3300>. Set `PROXY_CHAIN_PORT` in `example/next/.env.local` to choose another port. The starter creates that file from `.env.example` when needed. No database, credentials, or external services are used.

The root command builds the package before starting its watcher and the Next.js development server. The app imports the package through Bun's workspace symlink and its public package export, backed by the local `dist/` output. Changes under `src/` rebuild declarations and CJS/ESM artifacts into a staging directory and atomically replace usable distribution files. If a build fails, the last good output stays in place; fixing the source triggers another build.

## Scenarios

- `/rewrite` rewrites internally and matches the rewritten path in a later handler.
- `/old` redirects to `/new` with status 308.
- `/dashboard` checks a local cookie and redirects to `/login`; use a browser cookie named `playground-session` to continue.
- `/terminal` returns a native terminal response.
- `/timeout` times out a handler and returns its recovered 504 response.
- `/error` shows ordinary handler error recovery.
- `/cancel` waits on a cancellable request signal; navigate away while it is pending and inspect the dev terminal.

Structured handler traces are printed by the real library to the development terminal. For response codes and headers, use:

```bash
curl -i http://localhost:3300/old
curl -i http://localhost:3300/terminal
curl -i http://localhost:3300/timeout
```

## Stop

Press Ctrl+C in the terminal running `bun run dev`. The Next.js app and package watcher stop together. This playground does not use Docker or PostgreSQL.
