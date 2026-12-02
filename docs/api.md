# API reference

The package has one runtime export, `chain()`. Import `ProxyHandler`, `ProxyContext`, and the option or diagnostic types you use:

```ts
import { chain } from "@klnap/next-proxy-chain";
import type { ProxyContext, ProxyHandler } from "@klnap/next-proxy-chain";
```

Use native `NextResponse` and Web APIs for HTTP behavior.

## `ProxyHandler`

`ProxyHandler<TContext>` is an executable function. It is not a configuration object:

```ts
import type { NextFetchEvent, NextRequest } from "next/server";
import type { ProxyContext } from "@klnap/next-proxy-chain";

type ProxyHandler<TContext extends object = object> = (
  request: NextRequest,
  event: NextFetchEvent,
  context: ProxyContext<TContext>,
) => NextResponse | Response | null | void | Promise<NextResponse | Response | null | void>;
```

Functions may declare only the arguments they need. The chain passes Next.js's original event through unchanged and supplies request context as the third argument.

```ts
import type { ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

export const addRequestId: ProxyHandler = (_request, _event, context) => {
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};
```

## `chain()`

```ts
import type { NextFetchEvent, NextRequest } from "next/server";
import type { ChainEntry, ChainOptions } from "@klnap/next-proxy-chain";

chain<TContext extends object = object>(
  entries: readonly ChainEntry<TContext>[],
  options?: ChainOptions<TContext>,
): (request: NextRequest, event: NextFetchEvent) => Promise<NextResponse | Response>
```

Entries run sequentially in array order. An entry is either a `ProxyHandler` or a configuration object written directly in the array. Configuration requires a non-empty `name` and a `handle` function. TypeScript infers its options and callbacks from `chain()`:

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
    rules: {
      include: "/api/**",
      exclude: "/api/health",
      when: (request) => request.method === "GET",
    },
    timeout: 500,
    debug: "compact",
    onError: () => new Response("Temporarily unavailable", { status: 503 }),
  },
]);
```

`handle` contains ordinary Next.js request logic. `rules`, `timeout`, `debug`, and `onError` belong to the composition entry; application-owned functions can be reused without those settings.

## `ChainEntry`

`ChainEntry<TContext>` is the union accepted by `chain()`. It is useful when an application stores or builds a reusable list of entries:

```ts
import { chain, type ChainEntry, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addRequestId: ProxyHandler = (_request, _event, context) => {
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};

const entries: ChainEntry[] = [
  addRequestId,
  { name: "api-request-id", handle: addRequestId, rules: { include: "/api/**" } },
];

export default chain(entries);
```

Ordinary usage can keep configured objects inline and does not need to import this type.

## Matching

Next.js `config.matcher` determines whether the entrypoint runs. Handler `rules` filter configured entries only after invocation and cannot widen the native matcher.

- `include` and `exclude` accept a path string, `RegExp`, or objects with `path` and/or `host`.
- `*` matches one path segment. `**` matches zero or more segments.
- Alternatives within a list use OR semantics. A matching exclusion takes precedence.
- `when(request, event, context)` may return a boolean or `Promise<boolean>` and runs after scope matching.
- Matching uses the active request at each entry. Continued rewrites and native request-header replacements affect later matching; original metadata remains unchanged.
- Rewrites do not change the host used for matching. Host scopes use the effective `host` header, falling back to `x-forwarded-host`.

Routing scopes are not an authorization mechanism. Verify identity and permissions in application code.

## Return values

| Handler returns                        | Chain behavior                                                           |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `undefined`, `null`, or no value       | Continue to the next handler. Native Next.js handlers may return `null`. |
| `NextResponse.next()`                  | Compose response headers and cookies, then continue.                     |
| Successful `NextResponse.rewrite(url)` | Stage the rewrite and continue. Later handlers see the rewritten path.   |
| `NextResponse.redirect(url)`           | Stop and redirect.                                                       |
| Terminal Web `Response`                | Stop and return the response.                                            |

Only Next.js `NextResponse` routing responses are interpreted as continuation or rewrite instructions. A plain `Response` remains terminal, including one with Next.js routing headers. A rewrite with a non-success status is terminal. This is intentionally different from native Next.js, which routes a `NextResponse.rewrite()` with a custom non-success status based on its rewrite header; the chain strips that routing header from the terminal response so it cannot route unexpectedly.

## Request headers

`NextResponse.next({ request: { headers } })` replaces the forwarded request-header set. Clone the active request headers when preserving existing values:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addRequestId: ProxyHandler = (request, _event, context) => {
  const headers = new Headers(request.headers);
  headers.set("x-request-id", context.requestId);
  return NextResponse.next({ request: { headers } });
};

export default chain([addRequestId]);
```

Delete headers from the `Headers` object to remove them downstream. A later entry sees the effective replacement. Request headers remain separate from client-facing response headers.

The chain does not read request or response bodies to compose headers. Request bodies keep native single-use stream behavior, and handlers that need multiple readers must clone before consuming. Terminal response streams are returned without body buffering.

## Response headers and cookies

Mutate the native response:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addSecurityHeaders: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-content-type-options", "nosniff");
  response.cookies.set("site-preference", "compact", { path: "/", sameSite: "lax" });
  return response;
};

export default chain([addSecurityHeaders]);
```

Headers and cookies from continuing entries are merged into the final response. `headerMergeStrategy` and `cookieMergeStrategy` default to `"last-write-wins"`; each can also be `"first-write-wins"` or a custom resolver. A resolver may return `null` to remove a header or cookie identity.

Cookie identity includes name, domain, effective path, and partitioned status. An omitted or invalid `Path` uses the default path derived from the original request URL. Domain comparison ignores ASCII case and one leading dot; paths are case-sensitive.

## `ProxyContext`

`ProxyContext<TContext>` contains:

- `requestId`: generated request identifier.
- `startedAt`: request start time.
- `elapsedMs`: live elapsed duration.
- `originalUrl`, `originalPathname`, and `originalHostname`: initial request metadata.
- `signal`: execution-scoped `AbortSignal`.
- Optional mutable application fields from `TContext`.

For `chain<TContext>()`, application fields are optional until initialized. State is shared between entries for one request and isolated between requests. The chain does not automatically forward context to route handlers.

## Timeouts and errors

`timeout` is a per-handler execution budget in milliseconds; `0` disables timeouts. Handler timeout and chain timeout use the same setting, with a handler value taking precedence. The `when` predicate shares its handler's budget. A timeout aborts the execution signal and stops the chain.

Handler-level `onError` takes precedence over chain-level recovery. For ordinary errors, `NextResponse.next()` and a successful rewrite resume the chain; another `Response` is terminal. A missing recovery value fails closed.

Timeout, request cancellation, and engine failures accept only terminal Web responses as recovery. Continuation and rewrite recovery are rejected because they would resume routing. Without recovery, timeout and engine failures return `500`. Request cancellation stops the chain and hands off a native continuation response to Next.js.

## Chain options

| Option                | Default             | Meaning                                                                                 |
| --------------------- | ------------------- | --------------------------------------------------------------------------------------- |
| `timeout`             | `0`                 | Per-handler deadline in milliseconds.                                                   |
| `debug`               | `false`             | Disable logs or select `true`, `"compact"`, `"detailed"`, or `"verbose"`.               |
| `logger`              | Console logger      | Logger with `debug`, `info`, `warn`, and `error` methods.                               |
| `onError`             | None                | Chain-level error recovery.                                                             |
| `onTrace`             | None                | Receives structured request traces.                                                     |
| `tracePath`           | `true`              | Include the original path in the top-level trace and formatted request line.            |
| `headerMergeStrategy` | `"last-write-wins"` | Resolve response-header conflicts.                                                      |
| `cookieMergeStrategy` | `"last-write-wins"` | Resolve cookie conflicts.                                                               |
| `strictOverrideCheck` | `false`             | Throw at chain creation if Next.js request-header override metadata cannot be verified. |

The strict override probe checks whether `NextResponse.next()` encodes sentinel request-header override metadata. It runs once per module instance. A failed probe warns by default; `strictOverrideCheck: true` throws during chain construction. The package does not emulate unsupported Next.js behavior.

`tracePath: false` removes only the original pathname from the top-level structured trace and formatted request line. Paths in matched scope details and rewrite or redirect destinations remain visible; destination query values are replaced with `?[query]`.

## Public types

The package exports `ProxyHandler`, `ProxyContext`, `RequestMetadata`, `ChainEntry`, `ChainOptions`, `ChainLogger`, `HandlerWhen`, `OnErrorHandler`, `OnErrorResult`, matcher types, and structured diagnostic and tracing types. The runtime entry exports only `chain`.
