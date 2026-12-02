import api = require("@klnap/next-proxy-chain");
import { NextResponse } from "next/server";
import type {
  ChainEntry,
  ChainLogger,
  ChainOptions,
  ChainOutcome,
  ChainTrace,
  DebugLevel,
  HandlerDiagnosticDetails,
  HandlerTrace,
  HandlerWhen,
  HostMatcher,
  MergeStrategy,
  OnErrorHandler,
  OnErrorResult,
  PathMatcher,
  ProxyContext,
  ProxyHandler,
  RequestMetadata,
  SkipReason,
  TraceCallback,
} from "@klnap/next-proxy-chain";
import type { NextFetchEvent, NextProxy, NextRequest } from "next/server";

type AppContext = { requestIdSeen?: string; user?: string };

const intl: ProxyHandler<AppContext> = (request, event, context) => {
  const pathname: string = request.nextUrl.pathname;
  event.waitUntil(Promise.resolve(pathname));
  context.requestIdSeen = context.requestId;
  return NextResponse.next();
};

const auth: ProxyHandler<AppContext> = async (request) => {
  await Promise.resolve(request.nextUrl.pathname);
  return NextResponse.next();
};

const nativeProxy = (request: NextRequest, event: NextFetchEvent) => {
  event.waitUntil(Promise.resolve(request.nextUrl.pathname));
  return NextResponse.next();
};
const nullableNativeProxy: NextProxy = async () => null;
const nullableHandler: ProxyHandler<AppContext> = nullableNativeProxy;

const entries: ChainEntry<AppContext>[] = [
  nativeProxy,
  intl,
  {
    name: "authentication",
    handle: auth,
    rules: {
      include: "/admin/**",
      when: (request, event, context) => {
        event.waitUntil(Promise.resolve(context.requestId));
        return request.method === "GET";
      },
    },
    timeout: 250,
    debug: "compact",
    onError: (error, ruleIndex, request, context) =>
      new Response(`${String(error)}:${ruleIndex}:${request.url}:${context.requestIdSeen}`, {
        status: 503,
      }),
  },
];

const proxy = api.chain<AppContext>(entries, { timeout: 500, debug: false });
const contextShape: ProxyContext<AppContext> | undefined = undefined;
void contextShape;
void proxy;
void nullableHandler;

// @ts-expect-error Invalid return values are rejected.
api.chain([(_request: NextRequest) => "continue"]);
// @ts-expect-error Unsupported configured properties are rejected.
api.chain([{ name: "unknown", handle: () => undefined, unsupported: true }]);

type PublicTypes = [
  ChainEntry,
  ChainLogger,
  ChainOptions,
  ChainOutcome,
  ChainTrace,
  DebugLevel,
  HandlerDiagnosticDetails,
  HandlerTrace,
  HandlerWhen,
  HostMatcher,
  MergeStrategy,
  OnErrorHandler,
  OnErrorResult,
  PathMatcher,
  ProxyContext,
  ProxyHandler,
  RequestMetadata,
  SkipReason,
  TraceCallback,
];
void (0 as unknown as PublicTypes);
