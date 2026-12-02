# @klnap/next-proxy-chain

Compose reusable Next.js proxy functions in a predictable order, with optional per-handler rules, timeouts, recovery, and tracing.

## Installation

```sh
bun add @klnap/next-proxy-chain
# or
npm install @klnap/next-proxy-chain
```

## Usage

Handlers are ordinary `ProxyHandler` functions. Use native `NextResponse` values for HTTP effects:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const rewriteLegacy: ProxyHandler = (request) => {
  if (request.nextUrl.pathname !== "/legacy") return;
  return NextResponse.rewrite(new URL("/new", request.url));
};

const addRequestId: ProxyHandler = (_request, _event, context) => {
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};

export default chain([rewriteLegacy, addRequestId]);

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
```

A handler can also return a terminal redirect:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const redirectOldPath: ProxyHandler = (request) => {
  if (request.nextUrl.pathname === "/old") {
    return NextResponse.redirect(new URL("/new", request.url), 308);
  }
};

export default chain([redirectOldPath]);
```

## Configuration

`chain()` infers configuration for reusable handlers:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addRequestId: ProxyHandler = (_request, _event, context) => {
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};

export default chain([
  {
    name: "api-request-id",
    handle: addRequestId,
    rules: { include: "/api/**", exclude: "/api/health" },
    timeout: 500,
  },
]);
```

| Level   | Options                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Handler | `name`, `handle`, `rules`, `timeout`, `debug`, `onError`                                                                             |
| Chain   | `timeout`, `debug`, `logger`, `onError`, `onTrace`, `tracePath`, `headerMergeStrategy`, `cookieMergeStrategy`, `strictOverrideCheck` |

`rules` supports path or host scopes and a `when` predicate; exclusions take precedence. Rules select handlers, not authorize users. Next.js `config.matcher` is the static outer filter for `proxy.ts` and cannot be widened by handler rules.

## Execution semantics

Handlers run in array order. `undefined`, `null`, and `NextResponse.next()` continue. A successful `NextResponse.rewrite()` stages a rewrite and continues with the rewritten request; redirects and other terminal responses stop the chain.

Continuing responses compose headers and cookies, last-write-wins by default. `NextResponse.next({ request: { headers } })` replaces forwarded request headers; clone active headers to preserve values. Request and response headers stay separate. The chain does not read or buffer bodies.

Outgoing cookies are response instructions for the browser; they do not mutate the current request's cookies.

Timeouts are per-handler deadlines; a handler setting takes precedence and its `when` predicate shares the deadline. The chain aborts its signal and stops waiting, but cannot stop JavaScript that ignores it. Handler `onError` takes precedence over chain recovery. Ordinary errors may continue or rewrite; timeout, cancellation, and engine failures require terminal recovery. Unrecovered failures return an error response.

## Context and diagnostics

Handlers receive native `NextRequest`, `NextFetchEvent`, then request-scoped `ProxyContext`. Context includes a request ID, timing, immutable original-request metadata, and an execution-scoped `AbortSignal`. Typed application state is shared within one request and isolated between requests.

Use `debug` for formatted diagnostics or `onTrace` for structured traces. Built-in diagnostics omit header/cookie values, query values, application context, and raw errors. `tracePath: false` omits the original path from the top-level trace, not from scope details or rewrite destinations.

## Compatibility

The peer range is `next ^16.0.0`; Node.js 20.9 or newer is required. Use patched Next.js 16. Next.js 15 Middleware and other runtimes are unverified. ESM, CommonJS, and TypeScript declarations are shipped under the MIT license.

## Documentation

Read the [API reference](docs/api.md), [concepts](docs/concepts.md), [guides](docs/guides.md), [security notes](docs/security.md), and [migration guide](docs/migration.md). For native entrypoint and matcher details, see the [Next.js Proxy documentation](https://nextjs.org/docs/app/api-reference/file-conventions/proxy).
