import { NextResponse } from "next/server.js";

const NEXT_CONTINUE = "x-middleware-next";
const NEXT_REWRITE = "x-middleware-rewrite";
const NEXT_REDIRECT = "x-middleware-redirect";
const NEXT_REFRESH = "x-middleware-refresh";
const NEXT_OVERRIDE_HEADERS = "x-middleware-override-headers";
const NEXT_REQUEST_HEADER_PREFIX = "x-middleware-request-";
const NEXT_SET_COOKIE = "x-middleware-set-cookie";
const UNSUPPORTED_OVERRIDE_MSG =
  "[proxy-chain] Warning: platform NextResponse.next() does not support request header overrides.";
const VERIFY_OVERRIDE_MSG =
  "[proxy-chain] Warning: unable to verify NextResponse request override mechanism.";

type CachedOverrideProbe =
  | { kind: "supported" }
  | { kind: "unsupported" }
  | { kind: "error"; err: unknown };

let cachedOverrideProbe: CachedOverrideProbe | null = null;
let overrideProbeForTests: (() => boolean) | null = null;

/** Private adapter for the header protocol used by NextResponse routing. */
export function isNextContinuation(response: Response): boolean {
  return response instanceof NextResponse && response.headers.get(NEXT_CONTINUE) === "1";
}

export function nextRewriteDestination(response: Response): string | null {
  return response instanceof NextResponse ? response.headers.get(NEXT_REWRITE) : null;
}

export function nextRequestHeaderOverrides(headers: Headers): Headers | null {
  const names = headers.get(NEXT_OVERRIDE_HEADERS);
  if (names === null) return null;

  const overrides = new Headers();
  for (const name of names.split(",")) {
    const key = name.trim();
    if (!key) continue;
    const value = headers.get(`${NEXT_REQUEST_HEADER_PREFIX}${key}`);
    if (value !== null) overrides.set(key, value);
  }
  return overrides;
}

export function isNextInternalResponseHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === NEXT_CONTINUE ||
    lower === NEXT_REWRITE ||
    lower === NEXT_REDIRECT ||
    lower === NEXT_REFRESH ||
    lower === NEXT_OVERRIDE_HEADERS ||
    lower === NEXT_SET_COOKIE ||
    lower.startsWith(NEXT_REQUEST_HEADER_PREFIX)
  );
}

export function stripNextRoutingHeaders(response: Response): Response {
  const keys = [...response.headers.keys()].filter((name) => {
    const lower = name.toLowerCase();
    return (
      lower === NEXT_OVERRIDE_HEADERS ||
      lower.startsWith(NEXT_REQUEST_HEADER_PREFIX) ||
      lower === NEXT_CONTINUE ||
      lower === NEXT_REWRITE ||
      lower === NEXT_REDIRECT ||
      lower === NEXT_REFRESH
    );
  });
  if (keys.length === 0) return response;

  try {
    for (const key of keys) response.headers.delete(key);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    for (const key of keys) headers.delete(key);
    const init = { headers, status: response.status, statusText: response.statusText };
    return response instanceof NextResponse
      ? new NextResponse(response.body, init)
      : new Response(response.body, init);
  }
}

export function setNextMiddlewareCookies(response: Response, cookies: Iterable<string>): void {
  if (!isNextContinuation(response) && nextRewriteDestination(response) === null) return;
  const values = [...cookies];
  if (values.length > 0) {
    response.headers.set(NEXT_SET_COOKIE, values.join(","));
  } else {
    response.headers.delete(NEXT_SET_COOKIE);
  }
}

function probeNextRequestHeaderOverrides(): boolean {
  const response = NextResponse.next({
    request: { headers: new Headers({ "x-proxy-chain-probe": "1" }) },
  });
  const overridden = (response.headers.get(NEXT_OVERRIDE_HEADERS) ?? "")
    .split(",")
    .map((name) => name.trim());
  return (
    response.headers.get(NEXT_CONTINUE) === "1" &&
    overridden.includes("x-proxy-chain-probe") &&
    response.headers.get(`${NEXT_REQUEST_HEADER_PREFIX}x-proxy-chain-probe`) === "1"
  );
}

function resolveCachedProbe(probe: CachedOverrideProbe, strict: boolean): boolean {
  if (probe.kind === "supported") return true;
  if (strict) {
    if (probe.kind === "unsupported") throw new Error(UNSUPPORTED_OVERRIDE_MSG);
    throw probe.err instanceof Error ? probe.err : new Error(VERIFY_OVERRIDE_MSG);
  }
  return false;
}

export function assertNextRequestHeaderOverridesSupported(strict = false): boolean {
  if (cachedOverrideProbe !== null) return resolveCachedProbe(cachedOverrideProbe, strict);

  try {
    const supported = overrideProbeForTests?.() ?? probeNextRequestHeaderOverrides();
    cachedOverrideProbe = supported ? { kind: "supported" } : { kind: "unsupported" };
    if (!supported && strict) throw new Error(UNSUPPORTED_OVERRIDE_MSG);
    if (!supported) console.warn(UNSUPPORTED_OVERRIDE_MSG);
    return supported;
  } catch (err) {
    cachedOverrideProbe = { kind: "error", err };
    if (strict) throw err instanceof Error ? err : new Error(VERIFY_OVERRIDE_MSG);
    console.warn(VERIFY_OVERRIDE_MSG, err);
    return false;
  }
}

/** @internal Reset the cached capability probe between tests. */
export function resetNextRequestHeaderOverrideProbeForTests(): void {
  cachedOverrideProbe = null;
  overrideProbeForTests = null;
}

/** @internal Inject a deterministic capability probe for tests. */
export function setNextRequestHeaderOverrideProbeForTests(probe: (() => boolean) | null): void {
  cachedOverrideProbe = null;
  overrideProbeForTests = probe;
}
