# Guides

## Use the native matcher and per-handler rules

Keep `config.matcher` in the Next.js entrypoint. It determines whether the chain is invoked. `rules` filter a configured handler after invocation:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const verifyApiRequest: ProxyHandler = (request) => {
  if (!request.headers.get("authorization")) return new Response("Unauthorized", { status: 401 });
  return NextResponse.next();
};

export default chain([
  {
    name: "api-auth",
    handle: verifyApiRequest,
    rules: { include: "/api/**", exclude: "/api/public/**" },
  },
]);

export const config = { matcher: ["/api/:path*"] };
```

Path strings support `*` for one segment and `**` for zero or more segments. Scopes can combine a host and path. Routing scopes do not authorize a user; enforce access in application code.

## Change request headers

Next.js treats supplied request headers as a replacement set. Clone the active headers to preserve values:

```ts
const addRequestMetadata: ProxyHandler = (request) => {
  const headers = new Headers(request.headers);
  headers.set("x-user-tier", "free");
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
const setHeadersAndCookie: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-content-type-options", "nosniff");
  response.cookies.set("locale", "en");
  return response;
};

export default chain([setHeadersAndCookie]);
```

## Rewrite and continue

A successful rewrite is staged. Later handlers see the rewritten path, while `context.originalPathname` remains the initial path:

```ts
const localize: ProxyHandler = (request) => {
  if (request.nextUrl.pathname.startsWith("/pl/")) return;
  return NextResponse.rewrite(new URL(`/pl${request.nextUrl.pathname}`, request.url));
};

const setLocaleHeader: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("content-language", "pl");
  return response;
};

export default chain([
  localize,
  { name: "polish-routes", handle: setLocaleHeader, rules: { include: "/pl/**" } },
]);
```

Internal and external destinations use native `NextResponse.rewrite()`. Validate destinations derived from request data. A later redirect or terminal response stops the chain.

## Redirect

Redirects are terminal. Earlier composed headers and cookies remain on the outgoing response:

```ts
const canonicalHost: ProxyHandler = (request) => {
  if (request.nextUrl.hostname !== "www.example.com") {
    return NextResponse.redirect(
      new URL(`https://www.example.com${request.nextUrl.pathname}`, request.url),
    );
  }
};

export default chain([canonicalHost]);
```

## Share typed request state

Declare reusable handlers as functions and put their execution settings in the chain:

```ts
type RequestState = { locale?: "en" | "pl" };

const detectLocale: ProxyHandler<RequestState> = (request, _event, context) => {
  context.locale = request.headers.get("accept-language")?.startsWith("pl") ? "pl" : "en";
};

const addLocaleHeader: ProxyHandler<RequestState> = (_request, _event, context) => {
  if (!context.locale) return;
  const response = NextResponse.next();
  response.headers.set("content-language", context.locale);
  return response;
};

export default chain<RequestState>([detectLocale, addLocaleHeader]);
```

Application fields are optional until initialized. The chain isolates state between requests.

## Set a timeout and pass cancellation

The predicate and handler share the same per-handler deadline. Pass `context.signal` to cancellable APIs:

```ts
const loadSettings: ProxyHandler = async (_request, _event, context) =>
  fetchSettings({ signal: context.signal });

export default chain([{ name: "remote-settings", handle: loadSettings, timeout: 500 }]);
```

Timeout stops later handlers. Synchronous JavaScript and work that ignores the signal cannot be forcibly stopped or undone.

## Recover from errors

For optional work, ordinary errors may continue with native `NextResponse.next()`:

```ts
export default chain([
  {
    name: "optional-profile",
    handle: async () => loadOptionalProfile(),
    onError: () => NextResponse.next(),
  },
]);
```

For timeout and request cancellation, recovery must be a terminal Web `Response`:

```ts
export default chain([
  {
    name: "critical-profile",
    handle: async (_request, _event, context) => loadProfile({ signal: context.signal }),
    timeout: 500,
    onError: () => new Response("Service unavailable", { status: 503 }),
  },
]);
```

Handler-level `onError` takes precedence over chain-level recovery. A continuing recovery skips the handler that failed, so use it only when that work is optional. A security check that cannot complete safely should return a terminal denial or service-unavailable response.

## Read diagnostics

Set `debug` for readable traces and `onTrace` for structured data:

```ts
export default chain(handlers, {
  debug: "detailed",
  onTrace: (trace) => {
    console.info({ requestId: trace.requestId, outcome: trace.outcome.type });
  },
});
```

Compact reached counts include skipped handlers whose scope or predicate was evaluated. `tracePath: false` omits the original path from the top-level trace and formatted request line; paths in scopes and sanitized rewrite or redirect destinations remain visible. Query values, headers, cookies, application context, and raw errors are omitted from built-in diagnostics.
