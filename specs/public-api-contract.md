# Public API, request context, and cancellation contract

Status: current implementation contract

## Composition-time handler entries

Handlers are ordinary executable functions. `ProxyHandler<TContext>` receives `(request, event, context)` and returns a native `NextResponse`, Web `Response`, or no value. Native two-argument `(request, event)` functions remain valid when they return a result supported by the chain.

`chain()` accepts plain functions and configured objects. Configuration stays directly in the composition list:

```ts
export default chain([
  auth,
  {
    name: "authentication",
    handle: auth,
    rules: { include: "/admin/**", exclude: "/admin/login" },
    timeout: 500,
  },
]);
```

A configured entry requires a non-empty `name` and a function `handle`. Handler options are `rules`, `timeout`, `debug`, and `onError`; there is no nested options wrapper. Runtime validation occurs during chain construction. Malformed entries and tuple entries throw `TypeError`.

The only runtime export is `chain()`. The public types include `ProxyHandler`, `ProxyContext`, `ChainEntry`, `ChainOptions`, diagnostics, and tracing types. The configured entry type is internal.

The package does not export a continuation helper or token. Handlers return native `NextResponse.next()`, `NextResponse.rewrite()`, `NextResponse.redirect()`, a terminal Web `Response`, or `undefined`. `NextResponse.next()` and successful rewrites continue; redirects and terminal responses stop. Ordinary errors may recover with `NextResponse.next()`. Timeout, cancellation, and engine-level recovery remain terminal-only as specified below.

Request headers use native `NextResponse.next({ request: { headers } })` replacement semantics. There is no package request-header policy; handlers choose the forwarded `Headers` set explicitly. Clone the effective request headers to preserve values. Omitted headers are intentionally deleted. Next.js routing metadata remains separate from outgoing response headers and is stripped from terminal responses.

Next.js `config.matcher` determines whether the package entrypoint runs. Per-handler `rules.include` and `rules.exclude` filter entries only after Next.js invokes the chain; they cannot widen the native matcher. Included scopes are ORed, excluded scopes are ORed, and any matching exclusion wins. Within a single host/path scope, host and path both must match.

Each entry is matched against the active request at its turn: request-header overrides from earlier handlers and a rewrite continued by an earlier handler are visible to later matching. `RequestMetadata.originalUrl`, `originalPathname`, and `originalHostname` continue to describe the initial request. Native Next.js matcher behavior remains owned by Next.js.

## Public context

Each chain invocation creates one request identity and immutable request
metadata. The public types are:

```ts
export type RequestMetadata = {
  readonly requestId: string;
  readonly startedAt: number;
  readonly elapsedMs: number;
  readonly originalUrl: string;
  readonly originalPathname: string;
  readonly originalHostname: string;
};

type ApplicationContext<TContext extends object> = string extends keyof TContext
  ? never
  : Omit<Partial<TContext>, keyof RequestMetadata | "signal">;

export type ProxyContext<TContext extends object = object> = RequestMetadata &
  ApplicationContext<TContext> & {
    readonly signal: AbortSignal;
  };
```

`RequestMetadata` is a primitive snapshot from the incoming `NextRequest`.
`startedAt` is Unix epoch milliseconds from `Date.now()`. `elapsedMs` is a
dynamic, read-only value measured from invocation start with `performance.now()`.
`originalPathname` and `originalHostname` use `request.nextUrl`; the original
URL uses `request.url`. Metadata never changes after handlers begin.

The default application context has no application properties. A consumer may
provide `chain<AppContext>(...)`; those properties are optional until written,
mutable between handlers, and isolated to one request. No context factory is
public or required. Reusable descriptors, plain handlers, predicates, and error
recovery use `ProxyContext<TContext>`.
Application context types use finite keys; broad string index signatures cannot
coexist soundly with reserved metadata properties and make `ProxyContext<T>`
resolve to `never`.

The seven reserved properties are `requestId`, `startedAt`, `elapsedMs`,
`originalUrl`, `originalPathname`, `originalHostname`, and `signal`. Consumer
types cannot replace them. Runtime writes, deletes, redefinitions, or prototype
changes to reserved properties fail. Context views use null-prototype backing
state; application properties remain mutable. Predicates and their handler
share one view and signal. Different execution scopes may receive different
view objects while sharing request metadata and application state.

## Request identity and privacy

Each invocation creates exactly one `req_${crypto.randomUUID()}` identifier.
It is independent of incoming headers and contains no user data. The ID is
stable across handlers, predicates, rewrites, reconstruction, recovery, and
traces. It is not a distributed tracing identifier.

The package does not automatically add request or response headers. It does not serialize the
context, original URL, query, headers, cookies, bodies, errors, or cancellation
reasons into diagnostics. Consumers may forward the ID explicitly with native
Next.js request-header APIs.

## Cancellation and timeout

Each matched handler gets an execution scope with a fresh native
`AbortController`. Its predicate and handler share that scope and one effective
deadline. The scope signal follows `request.signal` and the handler timeout.
Different handlers never share a signal. Successful completion does not abort
the signal. Owned timers and request-signal listeners are removed when a scope
settles.

The chain-level `timeout` option sets the default per-handler deadline; a configured entry may override it. An omitted handler timeout inherits the chain timeout. Zero
disables that timeout. The default is disabled. Values must be finite integers
from zero through `2_147_483_647` milliseconds; invalid values throw before
request processing. The timeout covers the predicate and handler together.

Timeout aborts the execution signal, records a timeout classification, and
stops the chain. The engine stops waiting at the deadline even if user code
ignores the signal. A predicate that finishes after timeout cannot start its
handler. Ordinary handler errors retain explicit `onError` recovery, including
continuation. Timeout recovery uses a separate context view linked only to the
native request signal; only a terminal `Response` is accepted. Missing,
throwing, or continuing recovery fails closed with status 500.

When the native request signal is already aborted, no handler starts. If it
aborts during a predicate or handler, the active scope is aborted and no later
chain handler starts. Cancellation is classified separately from timeout and
ordinary `AbortError` exceptions. Error recovery receives a separate context
view linked to the native request signal; only a terminal response is accepted.
Without one, the chain returns `NextResponse.next()` as the framework-native
handoff. This does not guarantee that the framework will skip downstream route
work after a client disconnect.

Recovery has no separate timeout. Cooperative cancellation cannot stop
synchronous JavaScript, force operations that ignore `AbortSignal` to stop,
undo side effects, revoke references held by user code, or provide transaction
isolation. It does not automatically cancel promises registered with
`event.waitUntil()`. Native client-disconnect propagation depends on the
Next.js runtime and deployment platform.

The original `NextFetchEvent` is passed through unchanged. Handler timeout
supervises the awaited predicate and handler result only; it does not supervise
background work registered with `waitUntil()`. A signal explicitly passed to
background work has the handler scope's lifecycle.

## Timing and traces

`startedAt` uses wall-clock time once per invocation. `elapsedMs`, handler
durations, and trace `durationMs` use monotonic time. Handler duration covers
predicate plus handler execution until completion, timeout, or cancellation;
it excludes recovery. Trace duration covers the full chain, including recovery
and response finalization.

Every emitted structured `ChainTrace` contains `requestId`, `startedAt`, and
`durationMs`. Traces distinguish timeout, native request cancellation, ordinary
failure, recovery, skipped handlers, and handlers not reached. They never
contain signal/controller instances or raw cancellation reasons. `tracePath`
continues to control pathname disclosure.

Every enabled built-in debug mode includes the request ID. Compact mode remains
one line; detailed and verbose modes include a request line and handler status.
Existing color, Unicode, sanitization, truncation, local debug overrides, and
logger/callback failure isolation remain in force.

## Scope

The package is a generic native Next.js composition layer. It retains host
normalization, wildcard host matching, host/path combinations, native rewrites,
and request/response composition. Application-specific routing and security
remain in ordinary user-defined handlers.

## Runtime and verification boundary

The package keeps zero runtime dependencies and declares `next ^16.0.0` as a
peer dependency. The current runtime fixture uses Next.js 16.4.6. Request and
response reconstruction preserves the native request signal. `AbortSignal.any()`
is not required; cancellation composition uses native `AbortController` and
`AbortSignal` listener APIs.

Tests cover the public handler seam, request isolation, cancellation races,
timeout recovery, diagnostics, and routing. Packed consumers cover ESM,
CommonJS, and TypeScript against Next.js 16.4.6, the only Next.js version CI verifies. Live runtime
compatibility is reported separately from mocked `NextRequest` tests; client
disconnect behavior is not claimed unless verified in a live runtime.
