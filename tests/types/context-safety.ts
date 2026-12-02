import { NextResponse } from "next/server";
import type { ProxyContext } from "../../src/index";
import { chain as composeChain } from "../../src/index";

const defaultChain = composeChain([
  {
    name: "default-context",
    handle: (_req, _event, ctx) => {
      const requestId: string = ctx.requestId;
      const signal: AbortSignal = ctx.signal;
      return NextResponse.next({
        headers: { "x-request-id": requestId, "x-aborted": String(signal.aborted) },
      });
    },
  },
]);
void defaultChain;

type UserCtx = { user: string };
const typedChain = composeChain<UserCtx>([
  {
    name: "user-context",
    handle: (_req, _event, ctx) => {
      const _user: string | undefined = ctx.user;
      ctx.user = "ada";
      // @ts-expect-error requestId is immutable metadata
      ctx.requestId = "spoofed";
      return NextResponse.next();
    },
  },
]);
void typedChain;

type InvalidContext = ProxyContext<{ requestId: string }>;
void (null as unknown as InvalidContext);

type IndexSignatureContext = ProxyContext<Record<string, string>>;
type IsNever<T> = [T] extends [never] ? true : false;
const indexSignatureContextRejected: IsNever<IndexSignatureContext> = true;
void indexSignatureContextRejected;
