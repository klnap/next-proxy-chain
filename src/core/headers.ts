import type { EntryWrite, MergeStrategy } from "./types";
import { isNextInternalResponseHeader, setNextMiddlewareCookies } from "./next-protocol";

/**
 * Converts HeadersInit or undefined to a standard Web Headers instance.
 */
export function headersInitToHeaders(init?: HeadersInit): Headers {
  return new Headers(init);
}

/**
 * Compares two Headers instances to determine if overrides contain differences.
 */
export function headersDiffer(base: Headers, overrides: Headers): boolean {
  for (const [key, value] of overrides.entries()) {
    if (base.get(key) !== value) return true;
  }
  return false;
}

/**
 * Extracts cookie name from a raw Set-Cookie directive.
 */
export function parseCookieName(setCookie: string): string {
  const eq = setCookie.indexOf("=");
  return (eq === -1 ? setCookie : setCookie.slice(0, eq)).trim();
}

/**
 * Extracts all Set-Cookie directives using standard getSetCookie() when available.
 * Fallback treats the combined header as a single cookie so `Expires=Wed, 21 Oct ...` is not split.
 */
export function listSetCookie(headers: Headers): string[] {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

function cookieAttribute(setCookie: string, name: string): string | undefined {
  const parts = setCookie.split(";");
  for (let i = 1; i < parts.length; i++) {
    const piece = parts[i];
    if (!piece) continue;
    const eq = piece.indexOf("=");
    const key = (eq === -1 ? piece : piece.slice(0, eq)).trim().toLowerCase();
    if (key !== name) continue;
    return (eq === -1 ? "" : piece.slice(eq + 1)).trim();
  }
  return undefined;
}

function hasCookieAttribute(setCookie: string, name: string): boolean {
  return setCookie
    .split(";")
    .slice(1)
    .some((piece) => piece.trim().split("=", 1)[0]?.toLowerCase() === name);
}

/** Identity key so the same cookie name with a different Path or Domain is not collapsed. */
function defaultCookiePath(requestPath: string): string {
  if (!requestPath.startsWith("/")) return "/";
  const rightmostSlash = requestPath.lastIndexOf("/");
  return rightmostSlash <= 0 ? "/" : requestPath.slice(0, rightmostSlash);
}

export function cookieIdentityKey(setCookie: string, requestPath?: string): string {
  const name = parseCookieName(setCookie);
  const declaredPath = cookieAttribute(setCookie, "path");
  // RFC 6265bis ignores an empty or non-absolute Path and derives the default
  // from the response URL. Without request context, keep the identity unresolved.
  const path = declaredPath?.startsWith("/")
    ? declaredPath
    : requestPath === undefined
      ? ""
      : defaultCookiePath(requestPath);
  // RFC cookie domain matching ignores one leading dot and ASCII case.
  const domain = (cookieAttribute(setCookie, "domain") ?? "").replace(/^\./u, "").toLowerCase();
  // Partitioned and unpartitioned cookies use different storage partitions.
  const partitioned = hasCookieAttribute(setCookie, "partitioned");
  return `${name};domain=${domain};path=${path};partitioned=${partitioned}`;
}

/**
 * Maps Set-Cookie directives by name + domain + path.
 */
export function cookieItemsFromHeaders(
  headers: Headers,
  requestPath?: string,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const value of listSetCookie(headers)) {
    map.set(cookieIdentityKey(value, requestPath), value);
  }
  return map;
}

/**
 * Filters cookie and Next.js transport headers from ordinary response-header merging.
 */
export function responseHeaderItems(headers: Headers): Map<string, string> {
  const map = new Map<string, string>();
  headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie" || isNextInternalResponseHeader(key)) return;
    map.set(key, value);
  });
  return map;
}

/**
 * Deterministically merges writes across rules based on configured strategy.
 */
export function mergeWrites(
  writes: EntryWrite[],
  strategy: MergeStrategy,
  onConflict?: (key: string, winner: string, loser: string) => void,
): Map<string, string> {
  const resolved = new Map<string, string>();
  const setBy = new Map<string, string>();

  for (const write of writes) {
    for (const [key, value] of write.items) {
      const existing = resolved.get(key);
      if (existing === undefined) {
        resolved.set(key, value);
        setBy.set(key, write.ruleName);
        continue;
      }

      const previousRule = setBy.get(key);
      if (previousRule === undefined) {
        throw new Error("Header write source is missing for a resolved value.");
      }

      if (typeof strategy === "function") {
        const result = strategy(key, existing, value);
        if (result === null || result === undefined) resolved.delete(key);
        else resolved.set(key, result);
        setBy.set(key, write.ruleName);
        continue;
      }

      if (strategy === "first-write-wins") {
        onConflict?.(key, previousRule, write.ruleName);
        continue;
      }

      onConflict?.(key, write.ruleName, previousRule);
      resolved.set(key, value);
      setBy.set(key, write.ruleName);
    }
  }

  return resolved;
}

/**
 * Applies merged headers and deduplicated cookies onto an outgoing response.
 */
export function applyMergedToResponse(
  res: Response,
  headers: Map<string, string>,
  cookies: Map<string, string>,
  dropHeaders?: Iterable<string>,
): void {
  if (dropHeaders) {
    for (const key of dropHeaders) {
      if (!headers.has(key)) res.headers.delete(key);
    }
  }
  for (const [key, value] of headers) {
    res.headers.set(key, value);
  }

  res.headers.delete("set-cookie");
  for (const cookie of cookies.values()) {
    res.headers.append("set-cookie", cookie);
  }
  setNextMiddlewareCookies(res, cookies.values());
}
