import { chain, defineHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type ProxyContext = { visited: string[] };

const history = (context: { visited?: string[] }) => (context.visited ??= []);
const continueWithHistory = (request: { headers: Headers }, context: { visited?: string[] }) => {
  const headers = new Headers(request.headers);
  headers.set("x-proxy-handlers", history(context).join(" > "));
  return NextResponse.next({ request: { headers } });
};

const mark = (name: string) =>
  defineHandler<ProxyContext>({
    name,
    handle: (request, _event, context) => {
      history(context).push(name);
      return continueWithHistory(request, context);
    },
  });

export default chain<ProxyContext>(
  [
    defineHandler<ProxyContext>({
      name: "request-context",
      handle: (request, _event, context) => {
        history(context).push("request-context");
        const headers = new Headers(request.headers);
        headers.set("x-proxy-request-id", context.requestId);
        headers.set("x-proxy-handlers", history(context).join(" > "));
        const response = NextResponse.next({ request: { headers } });
        response.headers.set("x-proxy-chain", "active");
        return response;
      },
    }),
    defineHandler<ProxyContext>({
      name: "dashboard-guard",
      rules: { include: "/dashboard/**" },
      handle: (request, _event, context) => {
        history(context).push("dashboard-guard");
        if (!request.cookies.has("playground-session"))
          return NextResponse.redirect(new URL("/login", request.url), 307);
        return continueWithHistory(request, context);
      },
    }),
    defineHandler<ProxyContext>({
      name: "rewrite-demo",
      rules: { include: "/rewrite" },
      handle: (request, _event, context) => {
        history(context).push("rewrite-demo");
        const headers = new Headers(request.headers);
        headers.set("x-proxy-handlers", history(context).join(" > "));
        return NextResponse.rewrite(new URL("/rewritten", request.url), { request: { headers } });
      },
    }),
    defineHandler<ProxyContext>({
      name: "rewritten-path",
      rules: { include: "/rewritten" },
      handle: (request, _event, context) => {
        history(context).push("rewritten-path");
        return continueWithHistory(request, context);
      },
    }),
    defineHandler<ProxyContext>({
      name: "legacy-redirect",
      rules: { include: "/old" },
      handle: (request, _event, context) => {
        history(context).push("legacy-redirect");
        return NextResponse.redirect(new URL("/new", request.url), 308);
      },
    }),
    defineHandler<ProxyContext>({
      name: "terminal-response",
      rules: { include: "/terminal" },
      handle: (_request, _event, context) => {
        history(context).push("terminal-response");
        return new Response(`Terminal response after: ${history(context).join(" > ")}`, {
          status: 202,
        });
      },
    }),
    defineHandler<ProxyContext>({
      name: "timeout-demo",
      rules: { include: "/timeout" },
      timeout: 120,
      handle: async () => new Promise<void>((resolve) => setTimeout(resolve, 1_500)),
      onError: (error) => new Response(`Recovered from ${String(error)}`, { status: 504 }),
    }),
    defineHandler<ProxyContext>({
      name: "error-demo",
      rules: { include: "/error" },
      handle: () => {
        throw new Error("intentional playground error");
      },
      onError: (error) =>
        new Response(`Recovered from handler error: ${String(error)}`, { status: 500 }),
    }),
    defineHandler<ProxyContext>({
      name: "cancellation-demo",
      rules: { include: "/cancel" },
      handle: async (_request, _event, context) => {
        context.signal.addEventListener(
          "abort",
          () => console.info("[playground] handler signal aborted", context.requestId),
          { once: true },
        );
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      },
    }),
    mark("end-of-chain"),
  ],
  {
    debug: "detailed",
    onTrace: (trace) => console.info("[playground] chain trace", JSON.stringify(trace)),
  },
);

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
