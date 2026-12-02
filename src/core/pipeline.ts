import { NextResponse } from "next/server.js";
import {
  applyMergedToResponse,
  cookieItemsFromHeaders,
  mergeWrites,
  responseHeaderItems,
} from "./headers";
import {
  isNextContinuation,
  nextRequestHeaderOverrides,
  nextRewriteDestination,
} from "./next-protocol";
import type { ChainLogger, EntryWrite, MergeStrategy } from "./types";

export function safeInternalError(): NextResponse {
  return new NextResponse("Internal Server Error", {
    status: 500,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export type ResolvedOutcome =
  | {
      kind: "continue";
      request?: Headers;
      requestMode?: "replace";
      responseHeaders: Map<string, string>;
      cookies: Map<string, string>;
      rewriteUrl?: string;
    }
  | { kind: "stop"; response: NextResponse | Response };

export function resolveRuleResult(
  // biome-ignore lint/suspicious/noConfusingVoidType: Native handler callbacks may return void or null to continue.
  res: NextResponse | Response | null | void,
  requestPath?: string,
): ResolvedOutcome {
  if (res === undefined || res === null) {
    return { kind: "continue", responseHeaders: new Map(), cookies: new Map() };
  }

  // Reject values the chain cannot act on, so the error is attributed to the rule that returned them.
  if (!(res instanceof Response)) {
    throw new TypeError(
      `[proxy-chain] rule must return a Response, null, or undefined. Got ${typeof res}.`,
    );
  }

  // Only NextResponse may request continuation. A relayed plain Response must not rewrite or continue the chain.
  if (isNextContinuation(res)) {
    const request = nextRequestHeaderOverrides(res.headers);

    return {
      kind: "continue",
      ...(request !== null ? { request, requestMode: "replace" as const } : {}),
      responseHeaders: responseHeaderItems(res.headers),
      cookies: cookieItemsFromHeaders(res.headers, requestPath),
    };
  }

  const rewriteHeader = nextRewriteDestination(res);
  if (rewriteHeader && (res.status === 200 || !res.status)) {
    const request = nextRequestHeaderOverrides(res.headers);

    return {
      kind: "continue",
      ...(request !== null ? { request, requestMode: "replace" as const } : {}),
      responseHeaders: responseHeaderItems(res.headers),
      cookies: cookieItemsFromHeaders(res.headers, requestPath),
      rewriteUrl: rewriteHeader,
    };
  }

  return { kind: "stop", response: res };
}

export function finalizeResponse(
  res: NextResponse | Response,
  headerWrites: EntryWrite[],
  cookieWrites: EntryWrite[],
  headerStrategy: MergeStrategy,
  cookieStrategy: MergeStrategy,
  logger: ChainLogger,
  debug: boolean,
): NextResponse | Response {
  const headers = mergeWrites(headerWrites, headerStrategy, (key, winner, loser) => {
    if (debug) logger.debug({ header: key, winner, loser }, "header conflict resolved");
  });
  const cookies = mergeWrites(cookieWrites, cookieStrategy, (key, winner, loser) => {
    if (debug) logger.debug({ cookie: key, winner, loser }, "cookie conflict resolved");
  });

  const seenHeaders = new Set<string>();
  for (const write of headerWrites) {
    for (const key of write.items.keys()) seenHeaders.add(key);
  }
  const dropHeaders: string[] = [];
  for (const key of seenHeaders) {
    if (!headers.has(key)) dropHeaders.push(key);
  }

  try {
    applyMergedToResponse(res, headers, cookies, dropHeaders);
    return res;
  } catch (err) {
    // Node's Response.redirect() and fetch() responses have immutable headers. Copy them and retry.
    if (!(err instanceof TypeError)) throw err;
    const copy = new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: new Headers(res.headers),
    });
    applyMergedToResponse(copy, headers, cookies, dropHeaders);
    return copy;
  }
}
