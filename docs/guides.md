# Guides

## Use the native matcher and per-handler rules

Keep `config.matcher` in the Next.js entrypoint. It determines whether the chain is invoked. `rules` filter a configured handler after invocation:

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
  },
]);

export const config = { matcher: ["/api/:path*"] };
```

Path strings support `*` for one segment and `**` for zero or more segments. Scopes can combine a host and path. Routing scopes do not authorize a user; enforce access in application code.

## Change request headers

Next.js treats supplied request headers as a replacement set. Clone the active headers to preserve values:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addRequestMetadata: ProxyHandler = (request) => {
  const headers = new Headers(request.headers);
  headers.set("x-request-class", "standard");
  headers.set("x-request-source", "proxy");
  headers.delete("x-untrusted-client-value");
  return NextResponse.next({ request: { headers } });
};

export default chain([addRequestMetadata]);
```

To replace the whole set, create a new `Headers` and add only values to forward. Omitted values are removed downstream. Validate client-controlled values before using them for identity, authorization, host routing, or rewrite decisions.

The chain does not read or buffer request bodies. When request headers change, it materializes a native `NextRequest` from the active request; an unconsumed body remains available downstream. If a handler reads a body, the normal single-use `Request` rules apply. Clone it before reading when multiple handlers need a body stream.

## Forward a request ID

The chain creates `context.requestId` but does not forward it automatically:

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

This changes request headers seen by later handlers and route code. It does not set a client-facing response header.

## Set response headers and cookies

Use the native response object. Continued response headers and cookies are composed; last write wins by default:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const setHeadersAndCookie: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-content-type-options", "nosniff");
  response.cookies.set("display-mode", "compact", { path: "/", sameSite: "lax" });
  return response;
};

export default chain([setHeadersAndCookie]);
```

## Rewrite and continue

A successful rewrite is staged. Later handlers see the rewritten path, while `context.originalPathname` remains the initial path:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const rewriteLegacy: ProxyHandler = (request) => {
  if (request.nextUrl.pathname !== "/legacy") return;
  return NextResponse.rewrite(new URL("/new", request.url));
};

const setRouteHeader: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-route-version", "new");
  return response;
};

export default chain([
  rewriteLegacy,
  { name: "new-route", handle: setRouteHeader, rules: { include: "/new" } },
]);
```

Internal and external destinations use native `NextResponse.rewrite()`. Validate destinations derived from request data. A later redirect or terminal response stops the chain.

## Redirect

Redirects are terminal. Earlier composed headers and cookies remain on the outgoing response:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const canonicalHost: ProxyHandler = (request) => {
  if (request.nextUrl.hostname !== "www.example.com") {
    return NextResponse.redirect(
      new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, "https://www.example.com"),
    );
  }
};

export default chain([canonicalHost]);
```

## Share typed request state

Declare reusable handlers as functions and put their execution settings in the chain:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type RequestState = { routeGroup?: "api" | "page" };

const classifyRequest: ProxyHandler<RequestState> = (request, _event, context) => {
  context.routeGroup = request.nextUrl.pathname.startsWith("/api/") ? "api" : "page";
};

const addRouteGroupHeader: ProxyHandler<RequestState> = (_request, _event, context) => {
  if (!context.routeGroup) return;
  const response = NextResponse.next();
  response.headers.set("x-route-group", context.routeGroup);
  return response;
};

export default chain<RequestState>([classifyRequest, addRouteGroupHeader]);
```

Application fields are optional until initialized. The chain isolates state between requests.

## Set a timeout and pass cancellation

Set `timeout` on an entry to bound how long the chain waits for its predicate and handler. They share the same per-handler deadline. Pass `context.signal` to native cancellable work such as `fetch`; ignored signals cannot forcibly stop JavaScript or undo its side effects.

## Recover from errors

Handler-level `onError` takes precedence over chain-level recovery. For ordinary errors, `NextResponse.next()` or a successful rewrite continues after the failed handler; use this only when skipping that work is safe. For timeout, cancellation, and engine failures, recovery must be a terminal Web `Response`. A security check that cannot complete safely should fail with a terminal response, and protected application operations must still enforce authorization themselves.

## Read diagnostics

Set `debug` for readable traces and `onTrace` for structured data:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addRequestId: ProxyHandler = (_request, _event, context) => {
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};

export default chain([addRequestId], {
  debug: "detailed",
  onTrace: (trace) => {
    console.info({ requestId: trace.requestId, outcome: trace.outcome.type });
  },
});
```

Compact reached counts include skipped handlers whose scope or predicate was evaluated. `tracePath: false` omits the original path from the top-level trace and formatted request line; paths in scopes and sanitized rewrite or redirect destinations remain visible. Query values, headers, cookies, application context, and raw errors are omitted from built-in diagnostics.

## TypeScript `NodeNext` resolution

In a tested Next.js 16.4.6 consumer, TypeScript `NodeNext` reports a `next/server` subpath resolution error both with and without this package. The native Next.js-only consumer has the same issue; `Bundler` resolution works. If your project requires `NodeNext`, map the subpath to the installed declaration file:

```json
{
  "compilerOptions": {
    "paths": {
      "next/server": ["./node_modules/next/server.d.ts"]
    }
  }
}
```
