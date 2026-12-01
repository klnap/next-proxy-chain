import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { chain, defineHandler } from "@klnap/next-proxy-chain";

const composedProxy = chain([
  defineHandler({
    name: "cookie-one",
    rules: { include: "/cookies" },
    handle: () => {
      const response = NextResponse.next();
      response.cookies.set("sid", "old", { domain: ".example.com", path: "/" });
      response.cookies.set("other", "kept", { path: "/" });
      return response;
    },
  }),
  defineHandler({
    name: "cookie-two",
    rules: { include: "/cookies" },
    handle: () => {
      const response = NextResponse.next();
      response.cookies.set("sid", "new", { domain: "example.com", path: "/" });
      return response;
    },
  }),
  defineHandler({
    name: "request-headers",
    rules: { include: "/headers" },
    handle: (request) => {
      const headers = new Headers(request.headers);
      headers.set("x-chain-added", "forwarded");
      headers.delete("x-chain-removed");
      const response = NextResponse.next({ request: { headers } });
      response.headers.set("x-chain-response", "client-facing");
      return response;
    },
  }),
  defineHandler({
    name: "rewrite",
    rules: { include: "/rewrite" },
    handle: (request) => NextResponse.rewrite(new URL("/elsewhere", request.url)),
  }),
  defineHandler({
    name: "redirect",
    rules: { include: "/old" },
    handle: (request) => NextResponse.redirect(new URL("/new", request.url), 308),
  }),
  defineHandler({
    name: "terminal",
    rules: { include: "/terminal" },
    handle: () => new Response("terminal", { status: 202 }),
  }),
  defineHandler({
    name: "stream",
    rules: { include: "/stream" },
    handle: () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("stream-"));
            controller.enqueue(new TextEncoder().encode("body"));
            controller.close();
          },
        }),
      ),
  }),
  defineHandler({
    name: "slow-gate",
    rules: { include: "/admin" },
    timeout: 50,
    handle: () => new Promise<never>(() => {}),
    onError: (_err, _index, req) => NextResponse.rewrite(new URL("/elsewhere", req.url)),
  }),
  defineHandler({
    name: "timeout-response",
    rules: { include: "/timeout" },
    timeout: 50,
    handle: () => new Promise<never>(() => {}),
    onError: () => new Response("timeout", { status: 504 }),
  }),
  defineHandler({
    name: "deny-gate",
    rules: { include: "/admin" },
    handle: () => new Response("denied", { status: 403 }),
  }),
  defineHandler({
    name: "disconnect-probe",
    rules: { include: "/slow" },
    handle: async (req) => {
      console.log("PROBE_STARTED");
      req.signal.addEventListener("abort", () => console.log("PROBE_NATIVE_ABORTED"));
      await new Promise((resolve) => setTimeout(resolve, 2000));
      console.log(`PROBE_FINISHED aborted=${req.signal.aborted}`);
      return undefined;
    },
  }),
  defineHandler({
    name: "after-probe",
    rules: { include: "/slow" },
    handle: () => {
      console.log("LATER_HANDLER_RAN");
      return undefined;
    },
  }),
]);

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (request.nextUrl.pathname === "/native-cookies") {
    const response = NextResponse.next();
    response.cookies.set("sid", "new", { domain: "example.com", path: "/" });
    response.cookies.set("other", "kept", { path: "/" });
    return response;
  }
  return composedProxy(request, event);
}
