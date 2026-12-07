import { appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chain, type ProxyContext, type ProxyHandler } from "@klnap/next-proxy-chain";
import { type NextFetchEvent, NextRequest, NextResponse } from "next/server";
import { runManualCancellationScope } from "./manual-cancellation-scope";

const waitUntilLog = join(tmpdir(), "next-proxy-chain-playground-waituntil.log");
const observedEvents = new WeakSet<object>();

type AppContext = { visited: string[] };

const history = (context: ProxyContext<AppContext>) => (context.visited ??= []);
const continueWithHistory = (request: NextRequest, context: ProxyContext<AppContext>) => {
  const headers = new Headers(request.headers);
  headers.set("x-proxy-handlers", history(context).join(" > "));
  return NextResponse.next({ request: { headers } });
};

const requestContext: ProxyHandler<AppContext> = (request, _event, context) => {
  history(context).push("request-context");
  const headers = new Headers(request.headers);
  headers.set("x-proxy-request-id", context.requestId);
  headers.set("x-proxy-handlers", history(context).join(" > "));
  if (request.headers.has("next-action")) headers.set("x-proxy-action", "seen-by-proxy");
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("x-proxy-chain", "active");
  return response;
};

const nativeEventProbe: ProxyHandler<AppContext> = (request, event) => {
  if (
    request.nextUrl.pathname !== "/waituntil" &&
    request.nextUrl.pathname !== "/waituntil-terminal" &&
    request.nextUrl.pathname !== "/waituntil-reject-chain"
  )
    return;
  const marker = request.nextUrl.searchParams.get("id");
  if (!marker || !/^[a-z0-9-]{1,48}$/u.test(marker)) {
    return new Response("invalid marker", { status: 400 });
  }
  observedEvents.add(event);
  if (request.nextUrl.pathname === "/waituntil-reject-chain") {
    event.waitUntil(Promise.reject(new Error("synthetic waitUntil rejection")));
    return;
  }
  event.waitUntil(
    new Promise((resolve) => setTimeout(resolve, 40)).then(() =>
      appendFile(waitUntilLog, `${marker}:first\n`),
    ),
  );
};

const nativeNullResult: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname === "/native-null") return null;
};

const afterNativeNull: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname !== "/native-null") return;
  const headers = new Headers(request.headers);
  headers.set("x-native-null-continued", "true");
  return NextResponse.next({ request: { headers } });
};

const secondNativeEventProbe: ProxyHandler<AppContext> = (request, event) => {
  if (
    request.nextUrl.pathname !== "/waituntil" &&
    request.nextUrl.pathname !== "/waituntil-terminal" &&
    request.nextUrl.pathname !== "/waituntil-reject-chain"
  )
    return;
  const marker = request.nextUrl.searchParams.get("id");
  if (!marker || !observedEvents.has(event)) {
    return new Response("NextFetchEvent identity changed between handlers", { status: 500 });
  }
  event.waitUntil(
    request.nextUrl.pathname === "/waituntil-reject-chain"
      ? Promise.reject(new Error("second synthetic waitUntil rejection"))
      : new Promise((resolve) => setTimeout(resolve, 60)).then(() =>
          appendFile(waitUntilLog, `${marker}:second\n`),
        ),
  );
};

const waitUntilTerminal: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname === "/waituntil-terminal") {
    return new Response("terminal after waitUntil registration", { status: 202 });
  }
};

const browserCookieOne: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname !== "/browser-cookie/set") return;
  const response = NextResponse.next();
  response.cookies.set("browser-host", "first", {
    path: "/browser-cookie",
    httpOnly: true,
    sameSite: "lax",
  });
  response.cookies.set("browser-scope", "host-only", {
    path: "/browser-cookie",
    httpOnly: true,
  });
  response.headers.append(
    "set-cookie",
    "browser-expires=stored; Path=/; Expires=Wed, 21 Oct 2037 07:28:00 GMT; SameSite=Lax",
  );
  response.headers.append(
    "set-cookie",
    "browser-secure=stored; Path=/; Secure; HttpOnly; SameSite=None",
  );
  response.headers.append(
    "set-cookie",
    "browser-domain=leading-dot; Domain=.proxy-chain.test; Path=/browser-cookie; HttpOnly",
  );
  response.headers.append(
    "set-cookie",
    "browser-host=domain-scope; Domain=proxy-chain.test; Path=/browser-cookie; HttpOnly",
  );
  response.headers.append(
    "set-cookie",
    "browser-scope=domain; Domain=proxy-chain.test; Path=/browser-cookie; HttpOnly",
  );
  response.headers.append("set-cookie", "browser-deleted=old; Path=/; Max-Age=0");
  response.headers.append(
    "set-cookie",
    "browser-expires-deleted=old; Path=/; Expires=Wed, 21 Oct 2015 07:28:00 GMT",
  );
  return response;
};

const browserCookieTwo: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname !== "/browser-cookie/set") return;
  const response = NextResponse.next();
  response.cookies.set("browser-host", "replacement", {
    path: "/browser-cookie",
    httpOnly: true,
    sameSite: "lax",
  });
  response.cookies.set("browser-deleted", "", { path: "/", maxAge: 0 });
  response.headers.append(
    "set-cookie",
    "browser-domain=plain-domain; Domain=proxy-chain.test; Path=/browser-cookie; HttpOnly",
  );
  return response;
};

const browserCookieThree: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname !== "/browser-cookie/set") return;
  const response = NextResponse.next();
  response.headers.append(
    "set-cookie",
    "browser-host=child-path; Path=/browser-cookie/read; HttpOnly; SameSite=Strict",
  );
  return response;
};

const browserCookieRedirect: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname !== "/browser-cookie/redirect") return;
  const response = NextResponse.redirect(new URL("/browser-cookie/read", request.url));
  response.cookies.set("browser-redirect", "stored", { path: "/browser-cookie", httpOnly: true });
  return response;
};

const browserCookieRewrite: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname !== "/browser-cookie/rewrite") return;
  const response = NextResponse.rewrite(new URL("/browser-cookie/rewritten", request.url));
  response.cookies.set("browser-rewrite", "stored", { path: "/browser-cookie", httpOnly: true });
  return response;
};

const browserCookieTerminal: ProxyHandler<AppContext> = (request) => {
  if (request.nextUrl.pathname !== "/browser-cookie/terminal") return;
  const response = new Response("terminal cookie response", { status: 202 });
  response.headers.append("set-cookie", "browser-terminal=stored; Path=/browser-cookie; HttpOnly");
  return response;
};

const dashboardGuard: ProxyHandler<AppContext> = (request, _event, context) => {
  history(context).push("dashboard-guard");
  if (!request.cookies.has("playground-session")) {
    return NextResponse.redirect(new URL("/login", request.url), 307);
  }
  return continueWithHistory(request, context);
};

const rewriteDemo: ProxyHandler<AppContext> = (request, _event, context) => {
  history(context).push("rewrite-demo");
  const headers = new Headers(request.headers);
  headers.set("x-proxy-handlers", history(context).join(" > "));
  return NextResponse.rewrite(new URL("/rewritten", request.url), { request: { headers } });
};

const rewrittenPath: ProxyHandler<AppContext> = (request, _event, context) => {
  history(context).push("rewritten-path");
  return continueWithHistory(request, context);
};

const legacyRedirect: ProxyHandler<AppContext> = (request, _event, context) => {
  history(context).push("legacy-redirect");
  return NextResponse.redirect(new URL("/new", request.url), 308);
};

const terminalResponse: ProxyHandler<AppContext> = (_request, _event, context) => {
  history(context).push("terminal-response");
  return new Response(`Terminal response after: ${history(context).join(" > ")}`, { status: 202 });
};

const timeoutDemo: ProxyHandler<AppContext> = async () =>
  new Promise<void>((resolve) => setTimeout(resolve, 1_500));

const errorDemo: ProxyHandler<AppContext> = () => {
  throw new Error("intentional playground error");
};

const cancellationDemo: ProxyHandler<AppContext> = async (_request, _event, context) => {
  context.signal.addEventListener(
    "abort",
    () => console.info("[playground] handler signal aborted", context.requestId),
    { once: true },
  );
  await new Promise((resolve) => setTimeout(resolve, 2_000));
};

const mark =
  (name: string): ProxyHandler<AppContext> =>
  (_request, _event, context) => {
    history(context).push(name);
    return NextResponse.next();
  };

const externalRewritePath = (request: NextRequest) =>
  request.nextUrl.pathname === "/external/native" ||
  request.nextUrl.pathname === "/external/native-strip" ||
  request.nextUrl.pathname === "/external/chain" ||
  request.nextUrl.pathname === "/external/chain-strip";

function externalDestination(request: NextRequest): URL {
  const origin = process.env.NPC_EXTERNAL_ORIGIN;
  if (!origin)
    throw new Error("NPC_EXTERNAL_ORIGIN is required for external rewrite verification.");
  const variant = request.nextUrl.pathname.split("/").at(-1);
  return new URL(`/capture/${variant}`, origin);
}

function externalRequestHeaders(request: NextRequest, stage: "first" | "second" | "native") {
  const headers = new Headers(request.headers);
  if (stage === "first") {
    headers.set("x-proxy-added", "first-stage");
    headers.delete("x-remove-me");
  } else {
    headers.set("x-proxy-added", "second-stage");
    headers.delete("x-remove-me");
    if (request.nextUrl.pathname.endsWith("strip")) {
      headers.delete("authorization");
      headers.delete("cookie");
      headers.delete("x-app-api-key");
    }
  }
  return headers;
}

function nativeExternalReference(request: NextRequest): NextResponse {
  const headers = externalRequestHeaders(request, "native");
  const response = NextResponse.rewrite(externalDestination(request), { request: { headers } });
  response.headers.set("x-response-only", "response-canary");
  return response;
}

const externalStageOne: ProxyHandler = (request) => {
  if (!externalRewritePath(request) && request.nextUrl.pathname !== "/external/terminal") return;
  if (request.nextUrl.pathname === "/external/terminal") {
    const response = NextResponse.rewrite(externalDestination(request));
    response.headers.set("x-response-only", "terminal-response-canary");
    return response;
  }
  const response = NextResponse.next({
    request: { headers: externalRequestHeaders(request, "first") },
  });
  response.headers.set("x-response-only", "response-canary");
  return response;
};

const externalStageTwo: ProxyHandler = (request) => {
  if (!externalRewritePath(request)) return;
  return NextResponse.rewrite(externalDestination(request), {
    request: { headers: externalRequestHeaders(request, "second") },
  });
};

const externalTerminal: ProxyHandler = (request) => {
  if (request.nextUrl.pathname === "/capture/terminal") {
    return new Response("terminal superseded staged rewrite", { status: 202 });
  }
};

const externalChain = chain([externalStageOne, externalStageTwo, externalTerminal]);

const benchmarkNoop = (_request: NextRequest, _event: NextFetchEvent): void => {};
const benchmarkChains = {
  1: chain([benchmarkNoop]),
  5: chain(Array.from({ length: 5 }, () => benchmarkNoop)),
  10: chain(Array.from({ length: 10 }, () => benchmarkNoop)),
};

const benchmarkWorkPaths = new Set(["/b/composition-workload", "/b/manual-workload"]);
const benchmarkSignalsByRequest = new Map<string, AbortSignal[]>();

function isBenchmarkWorkPath(request: NextRequest): boolean {
  return benchmarkWorkPaths.has(request.nextUrl.pathname);
}

function benchmarkRequestHeaders(request: NextRequest): Headers {
  const headers = new Headers(request.headers);
  headers.set("x-bench-added", "present");
  headers.delete("x-bench-remove");
  return headers;
}

function assertBenchmarkRequestHeaders(request: NextRequest): void {
  if (!isBenchmarkWorkPath(request)) return;
  if (request.headers.get("x-bench-added") !== "present" || request.headers.has("x-bench-remove")) {
    throw new Error("Earlier benchmark request-header changes were not visible to this handler.");
  }
}

function assertBenchmarkSignalScope(request: NextRequest, context: ProxyContext): void {
  if (!isBenchmarkWorkPath(request)) return;
  if (context.signal.aborted) throw new Error("Benchmark handler signal started aborted.");
  const mode = request.nextUrl.searchParams.get("mode");
  if (mode !== "manual" && mode !== "manual-equivalent" && mode !== "chain") return;
  const signals = benchmarkSignalsByRequest.get(context.requestId) ?? [];
  const previous = signals.at(-1);
  if (previous) {
    if (mode === "manual" ? context.signal !== previous : context.signal === previous) {
      throw new Error(`Unexpected ${mode} handler cancellation-scope identity.`);
    }
  }
  signals.push(context.signal);
  if (signals.length === 3) benchmarkSignalsByRequest.delete(context.requestId);
  else benchmarkSignalsByRequest.set(context.requestId, signals);
}

const benchmarkHeaderHandler: ProxyHandler = (request, _event, context) => {
  if (!isBenchmarkWorkPath(request)) return;
  assertBenchmarkSignalScope(request, context);
  return NextResponse.next({ request: { headers: benchmarkRequestHeaders(request) } });
};

const benchmarkCookieHandler: ProxyHandler = (request, _event, context) => {
  if (!isBenchmarkWorkPath(request)) return;
  assertBenchmarkRequestHeaders(request);
  assertBenchmarkSignalScope(request, context);
  const response = NextResponse.next();
  response.headers.set("x-bench-response", "composed");
  response.headers.append("set-cookie", "npc-bench=ok; Path=/; HttpOnly; SameSite=Lax");
  return response;
};

const benchmarkRewriteHandler: ProxyHandler = (request, _event, context) => {
  if (!isBenchmarkWorkPath(request)) return;
  assertBenchmarkRequestHeaders(request);
  assertBenchmarkSignalScope(request, context);
  return NextResponse.rewrite(new URL("/b/work-result", request.url));
};

const benchmarkWorkChain = chain([
  benchmarkHeaderHandler,
  benchmarkCookieHandler,
  benchmarkRewriteHandler,
]);

function createManualBenchmarkContextFactory(request: NextRequest) {
  const startedAt = Date.now();
  const invocationStartedAt = performance.now();
  const requestId = `manual-${globalThis.crypto.randomUUID()}`;
  return (signal: AbortSignal): ProxyContext => ({
    requestId,
    startedAt,
    get elapsedMs() {
      return performance.now() - invocationStartedAt;
    },
    originalUrl: request.url,
    originalPathname: request.nextUrl.pathname,
    originalHostname: request.nextUrl.hostname,
    signal,
  });
}

async function manualBenchmarkWork(
  request: NextRequest,
  event: NextFetchEvent,
  perHandlerCancellation = false,
): Promise<NextResponse> {
  const contextFor = createManualBenchmarkContextFactory(request);
  const sharedContext = perHandlerCancellation
    ? undefined
    : contextFor(new AbortController().signal);
  const invoke = (handler: ProxyHandler, activeRequest: NextRequest) => {
    if (perHandlerCancellation) {
      return runManualCancellationScope(request.signal, (signal) =>
        handler(activeRequest, event, contextFor(signal)),
      );
    }
    if (!sharedContext) throw new Error("Specialized manual context was not initialized.");
    return handler(activeRequest, event, sharedContext);
  };
  const requestOverride = await invoke(benchmarkHeaderHandler, request);

  if (!(requestOverride instanceof Response)) {
    throw new Error("Manual benchmark header handler did not produce its expected response.");
  }

  const overrideNames = requestOverride.headers.get("x-middleware-override-headers");
  if (overrideNames === null) throw new Error("Manual benchmark request override was not encoded.");
  const activeHeaders = new Headers();
  for (const name of overrideNames
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)) {
    const value = requestOverride.headers.get(`x-middleware-request-${name}`);
    if (value !== null) activeHeaders.set(name, value);
  }
  const activeRequest = new NextRequest(request, { headers: activeHeaders });
  const responseWrites = await invoke(benchmarkCookieHandler, activeRequest);
  const rewrite = await invoke(benchmarkRewriteHandler, activeRequest);
  if (!(responseWrites instanceof Response)) {
    throw new Error("Manual benchmark response handler did not produce its expected response.");
  }
  if (!(rewrite instanceof NextResponse)) {
    throw new Error("Manual benchmark rewrite handler did not produce a NextResponse.");
  }

  // The baseline materializes the same complete request override before invoking later handlers.
  rewrite.headers.set("x-middleware-override-headers", overrideNames);
  for (const name of overrideNames.split(",").filter(Boolean)) {
    const value = requestOverride.headers.get(`x-middleware-request-${name}`);
    if (value === null) rewrite.headers.delete(`x-middleware-request-${name}`);
    else rewrite.headers.set(`x-middleware-request-${name}`, value);
  }

  const responseHeader = responseWrites.headers.get("x-bench-response");
  const cookie = responseWrites.headers.get("set-cookie");
  if (responseHeader === null || cookie === null) {
    throw new Error("Manual benchmark response writes were not present.");
  }
  rewrite.headers.set("x-bench-response", responseHeader);
  rewrite.headers.append("set-cookie", cookie);
  rewrite.headers.set("x-middleware-set-cookie", cookie);
  return rewrite;
}

function manualBenchmark(request: NextRequest, event: NextFetchEvent, count: number) {
  for (let index = 0; index < count; index++) benchmarkNoop(request, event);
  return NextResponse.next();
}

const composedProxy = chain<AppContext>(
  [
    requestContext,
    nativeEventProbe,
    nativeNullResult,
    afterNativeNull,
    secondNativeEventProbe,
    waitUntilTerminal,
    browserCookieOne,
    browserCookieTwo,
    browserCookieThree,
    browserCookieRedirect,
    browserCookieRewrite,
    browserCookieTerminal,
    { name: "dashboard-guard", handle: dashboardGuard, rules: { include: "/dashboard/**" } },
    { name: "rewrite-demo", handle: rewriteDemo, rules: { include: "/rewrite" } },
    { name: "rewritten-path", handle: rewrittenPath, rules: { include: "/rewritten" } },
    { name: "legacy-redirect", handle: legacyRedirect, rules: { include: "/old" } },
    { name: "terminal-response", handle: terminalResponse, rules: { include: "/terminal" } },
    {
      name: "timeout-demo",
      handle: timeoutDemo,
      rules: { include: "/timeout" },
      timeout: 120,
      onError: (error) => new Response(`Recovered from ${String(error)}`, { status: 504 }),
    },
    {
      name: "error-demo",
      handle: errorDemo,
      rules: { include: "/error" },
      onError: (error) =>
        new Response(`Recovered from handler error: ${String(error)}`, { status: 500 }),
    },
    { name: "cancellation-demo", handle: cancellationDemo, rules: { include: "/cancel" } },
    {
      name: "globstar-include",
      rules: { include: ["/gs/**/edit", "/**/gs-root", "/gs-all/**/**"] },
      handle: () => new Response("globstar", { status: 202 }),
    },
    {
      name: "globstar-exclude",
      rules: { include: "/gsx/**", exclude: "/gsx/**/skip" },
      handle: () => new Response("globstar-scoped", { status: 203 }),
    },
    mark("end-of-chain"),
  ],
  {
    debug: "detailed",
    onTrace: (trace) => console.info("[playground] chain trace", JSON.stringify(trace)),
  },
);

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (request.nextUrl.pathname === "/b/native-work-stream") {
    return NextResponse.next({ request: { headers: new Headers(request.headers) } });
  }
  if (request.nextUrl.pathname === "/native-rewrite") {
    return NextResponse.rewrite(new URL("/rewritten", request.url));
  }
  if (benchmarkWorkPaths.has(request.nextUrl.pathname)) {
    const mode = request.nextUrl.searchParams.get("mode");
    if (mode === "native") return NextResponse.rewrite(new URL("/b/work-result", request.url));
    if (mode === "manual") return manualBenchmarkWork(request, event);
    if (mode === "manual-equivalent") return manualBenchmarkWork(request, event, true);
    if (mode === "chain") return benchmarkWorkChain(request, event);
    return new Response("Unknown benchmark mode", { status: 400 });
  }
  if (request.nextUrl.pathname === "/b/manual-workload") {
    return manualBenchmarkWork(request, event);
  }

  const benchmark = /^\/b\/(native|manual-(1|5|10)|chain-(1|5|10))$/u.exec(
    request.nextUrl.pathname,
  );
  if (benchmark) {
    if (benchmark[1] === "native") return NextResponse.next();
    if (benchmark[2]) return manualBenchmark(request, event, Number(benchmark[2]));
    const count = Number(benchmark[3]);
    if (count === 1) return benchmarkChains[1](request, event);
    if (count === 5) return benchmarkChains[5](request, event);
    return benchmarkChains[10](request, event);
  }
  if (request.nextUrl.pathname === "/waituntil-reject-native") {
    event.waitUntil(Promise.reject(new Error("native synthetic waitUntil rejection")));
    return NextResponse.next();
  }
  if (
    request.nextUrl.pathname === "/external/native" ||
    request.nextUrl.pathname === "/external/native-strip"
  ) {
    return nativeExternalReference(request);
  }
  if (request.nextUrl.pathname.startsWith("/external/")) {
    return externalChain(request, event);
  }
  return composedProxy(request, event);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
