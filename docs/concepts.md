# Concepts

Handlers are ordinary Next.js functions. `chain()` chooses their order and any per-handler execution settings. Handlers return native `NextResponse` or Web `Response` values; the package does not add a response wrapper.

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const rewriteLegacy: ProxyHandler = (request) => {
  if (request.nextUrl.pathname !== "/legacy") return;
  return NextResponse.rewrite(new URL("/new", request.url));
};

const securityHeaders: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-content-type-options", "nosniff");
  return response;
};

export default chain([rewriteLegacy, securityHeaders]);
```

## Execution

Handlers run in array order. `undefined`, `null`, and `NextResponse.next()` continue. `null` is accepted for native Next.js handler compatibility. A successful `NextResponse.rewrite()` stages a rewrite and continues. A redirect or terminal `Response` stops the chain. If all handlers continue, the chain returns a pass-through response or the final staged rewrite.

The original request is not mutated. Later handlers receive the effective request after continued rewrites and native request-header replacements. `ProxyContext` retains the initial URL, path, and hostname.

## Matching

Next.js `config.matcher` is the outer filter: it decides whether the `proxy.ts` entrypoint runs. Per-handler `rules.include` and `rules.exclude` are evaluated only after invocation and cannot widen the native matcher. Alternatives within each list use OR semantics; an exclusion takes precedence.

Scopes accept path strings, regular expressions, or objects containing a host and/or path. `*` matches one path segment and `**` matches zero or more. An optional asynchronous `when(request, event, context)` predicate runs after scope matching.

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addRequestId: ProxyHandler = (_request, _event, context) => {
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};

export default chain([
  { name: "api-request-id", handle: addRequestId, rules: { include: "/api/**" } },
]);
```

Scopes select when a handler runs; they do not prove identity or authorize access. Keep authorization checks in application code. Later matching uses the active request. A rewrite changes the path but not the host used for matching; host scopes read the effective `host` header, falling back to `x-forwarded-host`.

## Native HTTP composition

| Handler returns                        | Effect                                               |
| -------------------------------------- | ---------------------------------------------------- |
| `undefined` or `null`                  | Continue without adding HTTP effects.                |
| `NextResponse.next()`                  | Compose response headers and cookies, then continue. |
| Successful `NextResponse.rewrite(url)` | Stage the rewrite and continue.                      |
| `NextResponse.redirect(url)`           | Stop and redirect.                                   |
| Terminal `Response`                    | Stop and return it.                                  |

`NextResponse.next({ request: { headers } })` replaces the forwarded request-header set. Clone `request.headers` to preserve current values. The engine decodes native Next.js override metadata so later handlers see the effective request. Request headers do not become response headers.

Continuing responses compose headers and cookies; last-write-wins is the default. Cookie identity includes name, domain, effective path, and partitioned status.

The original `NextFetchEvent` is passed to every handler. `event.waitUntil()` retains its native Next.js lifecycle; the chain does not wait for that work or make it durable. Handler timeouts do not supervise it.

## Context

`ProxyContext<TContext>` supplies a request ID, start and elapsed time, original URL/path/hostname, and an execution-scoped `AbortSignal`. Optional application state can be typed through `ProxyHandler<TContext>` and `chain<TContext>()`. It is mutable between handlers, shared within one request, and isolated across requests. Application fields may be undefined until initialized and are not forwarded to route handlers automatically.

## Errors and timeouts

A handler's `timeout` and `when` predicate share one deadline. Timeout or request cancellation aborts the execution signal and stops the pipeline from waiting. Cooperative handlers should pass `context.signal` to cancellable work; ignored work may continue.

For ordinary errors, handler-level `onError` takes precedence over chain-level recovery. `NextResponse.next()` and a successful rewrite continue after the failed handler; another `Response` is terminal. Timeout, request cancellation, and engine failures accept only terminal Web responses as recovery. Continuation or rewrite recovery is rejected.

## Diagnostics

Formatted diagnostics include one outcome per handler. Compact reached counts include skipped handlers because their scopes or predicates were evaluated; handlers after a terminal response count only in the total.

`onTrace` receives the request ID, outcome, timing, and handler details. `tracePath: false` omits the original path from the top-level trace and formatted request line. Matched scope details and sanitized rewrite or redirect paths remain visible; destination query values become `?[query]`. Displayed names and destinations are sanitized and truncated.
