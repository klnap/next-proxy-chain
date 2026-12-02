const assert = require("node:assert/strict");
const api = require("@klnap/next-proxy-chain");
const { NextRequest, NextResponse } = require("next/server");

async function main() {
  assert.deepEqual(Object.keys(api).sort(), ["chain"]);
  assert.equal("defineProxy" in api, false);
  assert.equal("proxyChain" in api, false);

  const proxy = api.chain([
    {
      name: "release-check",
      handle: (request) => {
        if (request.nextUrl.pathname !== "/release-check") {
          return new Response("unexpected route", { status: 500 });
        }
        const response = NextResponse.next();
        response.headers.set("x-package-check", "native");
        return response;
      },
    },
  ]);
  const response = await proxy(new NextRequest("https://example.com/release-check"), {
    waitUntil() {},
  });

  assert.equal(response.headers.get("x-middleware-next"), "1");
  assert.equal(response.headers.get("x-package-check"), "native");

  let requestId;
  let signal;
  const contextProxy = api.chain([
    {
      name: "request-context",
      handle: (_request, _event, context) => {
        requestId = context.requestId;
        signal = context.signal;
        const response = NextResponse.next();
        response.headers.set("x-package-request-id", context.requestId);
        response.headers.set("x-original-path", context.originalPathname);
        return response;
      },
    },
  ]);
  const contextResponse = await contextProxy(
    new NextRequest("https://example.com/context?private=1", {
      headers: { "x-request-id": "client-value" },
    }),
    { waitUntil() {} },
  );
  assert.match(requestId, /^req_[0-9a-f-]{36}$/i);

  const nullableProxy = api.chain([
    { name: "nullable", handle: () => null },
    {
      name: "after-null",
      handle: () => {
        const response = NextResponse.next();
        response.headers.set("x-null-continued", "true");
        return response;
      },
    },
  ]);
  const nullableResponse = await nullableProxy(new NextRequest("https://example.com/null"), {
    waitUntil() {},
  });
  assert.equal(nullableResponse.headers.get("x-null-continued"), "true");
  assert.equal(contextResponse.headers.get("x-package-request-id"), requestId);
  assert.equal(contextResponse.headers.get("x-original-path"), "/context");
  assert.equal(contextResponse.headers.get("x-request-id"), null);
  assert.equal(signal.aborted, false);

  const controller = new AbortController();
  const originalRequest = new NextRequest("https://example.com/reconstructed", {
    signal: controller.signal,
  });
  const reconstructedRequest = new NextRequest(originalRequest, {
    headers: new Headers(originalRequest.headers),
  });
  controller.abort();
  assert.equal(reconstructedRequest.signal.aborted, true);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
