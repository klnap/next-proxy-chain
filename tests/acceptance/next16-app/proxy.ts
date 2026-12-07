import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { chain } from "@klnap/next-proxy-chain";

const composedProxy = chain(
  [
    {
      name: "cookie-one",
      rules: { include: "/cookies" },
      handle: () => {
        const response = NextResponse.next();
        response.cookies.set("sid", "old", { domain: ".example.com", path: "/" });
        response.cookies.set("other", "kept", { path: "/" });
        response.headers.append(
          "set-cookie",
          "partitioned=kept; Path=/; Secure; SameSite=None; Partitioned",
        );
        return response;
      },
    },
    {
      name: "native-null-result",
      rules: { include: "/native-null" },
      handle: () => null,
    },
    {
      name: "after-native-null",
      rules: { include: "/native-null" },
      handle: () => {
        const response = NextResponse.next();
        response.headers.set("x-null-continued", "true");
        return response;
      },
    },
    {
      name: "cookie-two",
      rules: { include: "/cookies" },
      handle: () => {
        const response = NextResponse.next();
        response.cookies.set("sid", "new", { domain: "example.com", path: "/" });
        return response;
      },
    },
    {
      name: "cookie-unpartitioned",
      rules: { include: "/cookies" },
      handle: () => {
        const response = NextResponse.next();
        response.headers.append(
          "set-cookie",
          "partitioned=also-kept; Path=/; Secure; SameSite=None",
        );
        response.headers.append(
          "set-cookie",
          "dated=kept; Path=/; Expires=Wed, 21 Oct 2037 07:28:00 GMT; HttpOnly",
        );
        return response;
      },
    },
    {
      name: "cookie-default-path",
      rules: { include: "/account/settings" },
      handle: () => {
        const response = NextResponse.next();
        response.headers.append("set-cookie", "default-path=old");
        return response;
      },
    },
    {
      name: "cookie-explicit-default-path",
      rules: { include: "/account/settings" },
      handle: () => {
        const response = NextResponse.next();
        response.headers.append("set-cookie", "default-path=new; Path=/account");
        return response;
      },
    },
    {
      name: "security-headers",
      rules: { include: ["/headers", "/rewrite", "/old", "/terminal"] },
      handle: () => {
        const response = NextResponse.next();
        response.headers.set("x-frame-options", "DENY");
        return response;
      },
    },
    {
      name: "routing-cookie",
      rules: { include: ["/rewrite", "/old", "/terminal"] },
      handle: (request) => {
        const response = NextResponse.next();
        response.cookies.set("route", request.nextUrl.pathname.slice(1), { path: "/" });
        return response;
      },
    },
    {
      name: "authorization",
      rules: { include: ["/auth", "/security-failure"] },
      handle: (request) => {
        if (request.nextUrl.pathname === "/security-failure") {
          throw new Error("security handler failed");
        }
        if (request.cookies.get("session")?.value !== "valid") {
          return new Response("unauthorized", { status: 401 });
        }
        return NextResponse.next();
      },
    },
    {
      name: "later-after-security",
      rules: { include: ["/security-failure", "/auth"] },
      handle: (request) => {
        const response = NextResponse.next();
        response.headers.set("x-chain-added", request.headers.get("x-client-marker") ?? "later");
        return response;
      },
    },
    {
      name: "override-chain-one",
      rules: { include: "/headers" },
      handle: (request) => {
        const headers = new Headers(request.headers);
        headers.set("x-chain-added", "first");
        return NextResponse.next({ request: { headers } });
      },
    },
    {
      name: "request-headers",
      rules: { include: "/headers" },
      handle: (request) => {
        const headers = new Headers(request.headers);
        headers.set("x-chain-added", "forwarded");
        headers.delete("x-chain-removed");
        headers.delete("authorization");
        headers.delete("cookie");
        const response = NextResponse.next({ request: { headers } });
        response.headers.set("x-chain-response", "client-facing");
        return response;
      },
    },
    {
      name: "rewrite",
      rules: { include: "/rewrite" },
      handle: (request) => NextResponse.rewrite(new URL("/rewrite-target", request.url)),
    },
    {
      name: "non-success-rewrite",
      rules: { include: "/rewrite-status" },
      handle: (request) =>
        NextResponse.rewrite(new URL("/rewrite-target", request.url), { status: 201 }),
    },
    {
      name: "redirect",
      rules: { include: "/old" },
      handle: (request) => NextResponse.redirect(new URL("/new", request.url), 308),
    },
    {
      name: "terminal",
      rules: { include: "/terminal" },
      handle: () => new Response("terminal", { status: 202 }),
    },
    {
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
    },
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
    {
      name: "slow-gate",
      rules: { include: ["/admin", "/admin/**"] },
      timeout: 50,
      handle: () => new Promise<never>(() => {}),
      onError: (_err, _index, req) => NextResponse.rewrite(new URL("/elsewhere", req.url)),
    },
    {
      name: "timeout-response",
      rules: { include: "/timeout" },
      timeout: 50,
      handle: () => new Promise<never>(() => {}),
      onError: () => new Response("timeout", { status: 504 }),
    },
    {
      name: "deny-gate",
      rules: { include: ["/admin", "/admin/**"] },
      handle: () => new Response("denied", { status: 403 }),
    },
    {
      name: "disconnect-probe",
      rules: { include: "/slow" },
      handle: async (req) => {
        console.log("PROBE_STARTED");
        req.signal.addEventListener("abort", () => console.log("PROBE_NATIVE_ABORTED"));
        await new Promise((resolve) => setTimeout(resolve, 2000));
        console.log(`PROBE_FINISHED aborted=${req.signal.aborted}`);
        return undefined;
      },
    },
    {
      name: "after-probe",
      rules: { include: "/slow" },
      handle: () => {
        console.log("LATER_HANDLER_RAN");
        return undefined;
      },
    },
    {
      name: "concurrent-probe",
      rules: { include: "/concurrent" },
      handle: (request) => {
        const headers = new Headers(request.headers);
        headers.set("x-chain-added", request.headers.get("x-client-marker") ?? "missing");
        return NextResponse.next({ request: { headers } });
      },
    },
    {
      name: "after-security-failure-probe",
      rules: { include: "/security-failure" },
      handle: () => {
        const response = NextResponse.next();
        response.headers.set("x-later-ran", "true");
        return response;
      },
    },
  ],
  { strictOverrideCheck: true },
);

const benchmarkChains = new Map(
  [1, 5, 10, 20].map((count) => [
    String(count),
    chain(
      Array.from({ length: count }, (_, index) => ({
        name: `benchmark-${count}-${index}`,
        handle: () => undefined,
      })),
    ),
  ]),
);

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  const benchmarkScenario = /^\/bench-chain-(1|5|10|20)$/u.exec(request.nextUrl.pathname);
  if (request.nextUrl.pathname === "/bench-native") return NextResponse.next();
  if (benchmarkScenario) {
    const benchmarkChain = benchmarkChains.get(benchmarkScenario[1] ?? "");
    if (benchmarkChain) return benchmarkChain(request, event);
  }

  if (request.nextUrl.pathname === "/native-cookies") {
    const response = NextResponse.next();
    response.cookies.set("sid", "new", { domain: "example.com", path: "/" });
    response.cookies.set("other", "kept", { path: "/" });
    response.headers.append(
      "set-cookie",
      "partitioned=kept; Path=/; Secure; SameSite=None; Partitioned",
    );
    response.headers.append("set-cookie", "partitioned=also-kept; Path=/; Secure; SameSite=None");
    response.headers.append(
      "set-cookie",
      "dated=kept; Path=/; Expires=Wed, 21 Oct 2037 07:28:00 GMT; HttpOnly",
    );
    return response;
  }
  if (request.nextUrl.pathname === "/native-body") {
    return NextResponse.next({ request: { headers: new Headers(request.headers) } });
  }
  if (request.nextUrl.pathname === "/native-default-path") {
    const response = NextResponse.next();
    response.headers.append("set-cookie", "default-path=old");
    response.headers.append("set-cookie", "default-path=new; Path=/account");
    return response;
  }
  if (request.nextUrl.pathname === "/native-rewrite") {
    const response = NextResponse.rewrite(new URL("/rewrite-target", request.url));
    response.cookies.set("route", "native-rewrite", { path: "/" });
    return response;
  }
  if (request.nextUrl.pathname === "/native-rewrite-status") {
    return NextResponse.rewrite(new URL("/rewrite-target", request.url), { status: 201 });
  }
  return composedProxy(request, event);
}
