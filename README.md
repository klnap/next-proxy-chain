# @klnap/next-proxy-chain

Compose reusable Next.js proxy functions in a predictable order, with optional per-handler rules, timeouts, recovery, and tracing.

```ts
import type { ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

export const intl: ProxyHandler = (req, event, context) => {
  event.waitUntil(Promise.resolve(req.nextUrl.pathname));
  return NextResponse.next({ headers: { "x-request-id": context.requestId } });
};
```

Handlers stay ordinary functions. Compose them in the Next.js `proxy.ts` entrypoint:

```ts
import { chain } from "@klnap/next-proxy-chain";
import { intl } from "./handlers/intl";
import { auth } from "./handlers/auth";
import { redirects } from "./handlers/redirects";

export default chain([intl, auth, redirects]);

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
```

Move handler-specific configuration to the composition point:

```ts
export default chain([
  intl,
  {
    name: "auth",
    handle: auth,
    rules: { include: "/admin/**", exclude: "/admin/login" },
    timeout: 500,
  },
  redirects,
]);
```

## Install

```sh
bun add @klnap/next-proxy-chain
# or
npm install @klnap/next-proxy-chain
```

## Define handlers

`ProxyHandler` types the native `NextRequest`, `NextFetchEvent`, and request-scoped `ProxyContext` arguments. It accepts synchronous or asynchronous handlers. A handler can omit unused trailing arguments:

```ts
import type { ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

export const auth: ProxyHandler = async (request) => {
  const session = await verifySession(request.cookies.get("session")?.value);
  if (!session) return NextResponse.redirect(new URL("/login", request.url));
  return NextResponse.next();
};
```

Native functions that use `(request, event)` remain valid entries. The chain passes Next.js's event through unchanged and supplies context as the third argument to handlers that request it.

Use `event.waitUntil(promise)` for Next.js-managed background work. The platform controls how long it may run; it is not durable job storage, and a handler timeout does not supervise that promise.

`next-intl`'s middleware is also a handler function. Its `createMiddleware()` result accepts `NextRequest` and returns `NextResponse`, so it can be used directly:

```ts
import createMiddleware from "next-intl/middleware";
import type { ProxyHandler } from "@klnap/next-proxy-chain";

export const intl: ProxyHandler = createMiddleware({
  locales: ["pl", "en"],
  defaultLocale: "pl",
});
```

`next-intl` remains an application dependency; this package does not depend on it.

## Configure a chain

`chain(entries, options?)` runs entries sequentially in array order. An entry can be a `ProxyHandler` or an object with a required non-empty `name` and `handle` function. Configuration is inferred inline; no handler configuration type is needed.

Per-handler properties are `rules`, `timeout`, `debug`, and `onError`. `rules` supports `include`, `exclude`, and `when`. Exclusions take precedence over inclusions. A predicate runs only after scope matching.

Path strings support `*` for one segment and `**` for zero or more segments. Scope objects can match a `path`, a `host`, or both. These rules select which handlers run after the proxy entrypoint starts; they are not an authorization boundary. Verify identity and permissions in application-owned handler and route code.

Next.js `config.matcher` remains the outer filter. It decides which requests invoke `proxy.ts`; handler rules cannot expand that set. Keep the matcher statically analyzable and in the native Next.js entrypoint.

## Execution and responses

- `undefined`, `null`, and `NextResponse.next()` continue to the next handler. `null` is accepted for native Next.js handler compatibility.
- A successful `NextResponse.rewrite()` stages a rewrite and continues. Later handlers see the effective rewritten path.
- Redirects and terminal `Response` values stop the chain.
- Continued response headers and cookies are merged. The defaults use last-write-wins.
- `NextResponse.next({ request: { headers } })` replaces the forwarded request-header set. Clone `request.headers` when preserving existing values.

The original request is not mutated. `ProxyContext` retains the initial URL, path, and host while later handlers receive the active request.

## Context, timeouts, and recovery

Pass an application context type to `ProxyHandler<T>` and `chain<T>()` when handlers share request-scoped state:

```ts
type AppContext = { user?: string; locale?: string };

export const loadUser: ProxyHandler<AppContext> = async (request, _event, context) => {
  context.user = await getUser(request);
};

export default chain<AppContext>([loadUser, requireUser]);
```

Application fields are optional until written. Built-in `ProxyContext` metadata includes `requestId`, `startedAt`, `elapsedMs`, `originalUrl`, `originalPathname`, `originalHostname`, and an execution-scoped `signal`. Application state is shared by handlers for one request and isolated between requests.

The chain-level `timeout` is a per-handler deadline in milliseconds; `0` disables it. A handler can override the chain timeout. Its `when` predicate shares the same deadline. Pass `context.signal` to cancellable work.

Handler-level `onError` takes precedence over chain-level recovery. For ordinary handler errors, returning `NextResponse.next()` or a successful rewrite continues; another `Response` is terminal. Timeout, cancellation, and engine failures accept only terminal Web responses as recovery. Without recovery, failures return a server error.

## Diagnostics

Set `debug` to `true`, `"compact"`, `"detailed"`, or `"verbose"` for formatted diagnostics. Use `onTrace` for structured per-request outcomes and handler traces. Set `tracePath: false` to omit the original request pathname from the top-level trace and formatted request line. Diagnostics omit header values, cookie values, raw query values, application context, and raw errors.

See the [API reference](docs/api.md), [concepts](docs/concepts.md), [guides](docs/guides.md), and [security notes](docs/security.md). Consumers upgrading from the current major can follow the [migration guide](docs/migration.md).

## Compatibility

The package declares `next ^16.0.0` as a peer dependency. Production integration was verified with patched Next.js 16.0.11 on Node.js 20.20.2 and Next.js 16.4.6 on Node.js 26.13.1. Browser verification used Chromium 159.0.8154.6 against Next.js 16.4.6. Next.js 16 requires Node.js 20.9 or newer; Node.js 20.9 itself was not tested. Use a currently security-patched Next.js release. Next.js 15 Middleware and other runtimes have not been verified.

The package ships ESM and CommonJS entrypoints with TypeScript declarations. See [Next.js proxy documentation](https://nextjs.org/docs/app/api-reference/file-conventions/proxy) for native entrypoint and matcher details.

TypeScript's `NodeNext` resolver currently reports the same `next/server` subpath resolution error in a minimal Next.js 16.4.6 consumer with or without this package. Next.js's `Bundler` resolution works. If a project requires `NodeNext`, map `next/server` to the installed Next.js `server.d.ts`; this is a Next.js type-resolution workaround, not a package declaration requirement:

```json
{
  "compilerOptions": {
    "paths": {
      "next/server": ["./node_modules/next/server.d.ts"]
    }
  }
}
```

## Maintainer verification

After installing the frozen Bun lockfile, the Playwright Chromium binary, and OpenSSL, run `bun run verify:production`. It builds the package from source, packs and installs that artifact in the existing Next.js production fixture, then runs HTTP and browser acceptance. Before timing, the A/B/C benchmark checks that native, manual, and `chain()` modes produce the expected request overrides, response header, cookie, rewrite result, and body. It warms each mode and measures three interleaved runs of 300 requests per mode at concurrency 1 and 12 using the same three-handler header, cookie, and internal-rewrite workload. The JSON report includes raw latency samples, p50/p95/p99, throughput, server CPU and RSS, last-response heap and external-memory observations per batch, host pressure, process-lifetime average CPU for top processes, run order, errors, packed package identity, and Node.js/Next.js versions. p99 is an estimate from the pooled 900 samples per mode and should be read with its sample count and between-run variation. These local measurements are diagnostic comparisons, not a deployment capacity guarantee or a published performance claim. The throwaway TLS certificate is trusted only by the isolated test browser context; this exercises HTTPS cookie transport, not certificate trust. Set `NPC_CROSS_BROWSER=1` to also run Firefox and WebKit when their host libraries and browser binaries are available. Generated files stay in the OS temporary directory. To run only the production benchmark and skip browser assertions, use `NPC_BENCHMARK_ONLY=1 bun run verify:production`.

## License

MIT
