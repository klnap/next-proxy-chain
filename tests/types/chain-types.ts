import type { NextFetchEvent, NextProxy, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import * as api from "../../src/index";
import { chain } from "../../src/index";
import type { ChainEntry, ProxyContext, ProxyHandler } from "../../src/index";

type AppContext = { user?: string; locale?: string };

// Reusable synchronous and asynchronous handlers have native request/event arguments and request context.
export const intl: ProxyHandler<AppContext> = (req, event, context) => {
  const pathname: string = req.nextUrl.pathname;
  event.waitUntil(Promise.resolve(pathname));
  context.locale = "pl";
  const requestId: string = context.requestId;
  return NextResponse.next({ headers: { "x-request-id": requestId } });
};

export const auth: ProxyHandler<AppContext> = async (req) => {
  await Promise.resolve(req.nextUrl.pathname);
  return NextResponse.next();
};

const nativeNullableProxy: NextProxy = async (_req) => null;
export const nullableHandler: ProxyHandler<AppContext> = nativeNullableProxy;

const nativeNext = (req: NextRequest, event: NextFetchEvent) => {
  event.waitUntil(Promise.resolve(req.nextUrl.pathname));
  return NextResponse.next();
};

const typedHandler: ProxyHandler<AppContext> = (_req, _event, context) => {
  const user: string | undefined = context.user;
  context.user = user ?? "anonymous";
};

export const configured = chain<AppContext>([
  nativeNext,
  intl,
  {
    name: "authentication",
    handle: auth,
    rules: {
      include: "/admin/**",
      exclude: "/admin/login",
      when: (req, event, context) => {
        const method: string = req.method;
        event.waitUntil(Promise.resolve(context.requestId));
        return method === "GET";
      },
    },
    timeout: 500,
    debug: "compact",
    onError: (error, ruleIndex, req, context) => {
      const message: string = String(error);
      const index: number = ruleIndex;
      const path: string = req.nextUrl.pathname;
      const user: string | undefined = context.user;
      return new Response(`${index}:${path}:${user}:${message}`, { status: 503 });
    },
  },
  typedHandler,
]);

const reusableEntries: ChainEntry<AppContext>[] = [intl, { name: "auth", handle: auth }];
export const reusable = chain<AppContext>(reusableEntries);

type ReservedContext = ProxyContext<AppContext>;
declare const context: ReservedContext;
// @ts-expect-error Request metadata is immutable.
context.requestId = "spoofed";

// @ts-expect-error The chain rejects incomplete configured entries.
chain([{ handle: () => undefined }]);
// @ts-expect-error The chain rejects configured entries without a handler function.
chain([{ name: "missing-handler" }]);
// @ts-expect-error Unsupported configuration properties remain rejected.
chain([{ name: "unsupported", handle: () => undefined, config: { timeout: 1 } }]);
// @ts-expect-error Invalid handler results are rejected.
chain([(_req: NextRequest) => "continue"]);
// @ts-expect-error Invalid predicate return values are rejected.
chain([{ name: "invalid-when", handle: () => undefined, rules: { when: () => "yes" } }]);
// @ts-expect-error Invalid recovery return values are rejected.
chain([{ name: "invalid-recovery", handle: () => undefined, onError: () => "recover" }]);
// @ts-expect-error Application context requirements must agree with the chain context.
chain<{ admin: boolean }>([typedHandler]);

void configured;
void reusable;
void nullableHandler;
void api;
