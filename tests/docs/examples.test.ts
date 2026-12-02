import { describe, expect, it } from "bun:test";
import type { NextFetchEvent } from "next/server";
import { NextRequest } from "next/server";
import quickStart, { config } from "../../examples/01-quick-start";
import scoped from "../../examples/02-scoped-rules";
import typed from "../../examples/03-typed-context";
import headers from "../../examples/04-request-and-response-headers";
import redirectRewrite from "../../examples/05-redirect-and-rewrite";
import errorRecovery from "../../examples/06-error-recovery";
import composed from "../../examples/07-composing-rules";
import chainNative from "../../examples/08-chain-native";
import contextMap from "../../examples/10-context-map";

const event = {} as NextFetchEvent;
const req = (url: string, init?: { headers?: Record<string, string> }) =>
  new NextRequest(url, init);

describe("documentation examples", () => {
  it("01 quick start: composes response headers and request-scoped context", async () => {
    const response = await quickStart(req("http://localhost/dashboard"), event);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("x-request-id")).toMatch(/^req_[0-9a-f-]{36}$/i);
  });

  it("01 quick start: the matcher excludes static assets", () => {
    expect(config.matcher).toHaveLength(1);
    const matcher = config.matcher[0];
    if (matcher === undefined) throw new Error("Expected the quick start matcher.");
    const pattern = new RegExp(`^${matcher}$`);
    expect(pattern.test("/_next/static/app.js")).toBe(false);
    expect(pattern.test("/dashboard")).toBe(true);
  });

  it("02 scoped rules: API keys fail closed and scoped public paths are excluded", async () => {
    const previousApiKey = process.env.INTERNAL_API_KEY;
    try {
      delete process.env.INTERNAL_API_KEY;
      const unconfigured = await scoped(
        req("http://localhost/api/users/123", { headers: { "x-api-key": "canary" } }),
        event,
      );
      expect(unconfigured.status).toBe(401);

      process.env.INTERNAL_API_KEY = "test-api-key";
      const invalid = await scoped(
        req("http://localhost/api/users/123", { headers: { "x-api-key": "wrong-key" } }),
        event,
      );
      expect(invalid.status).toBe(401);

      const valid = await scoped(
        req("http://localhost/api/users/123", { headers: { "x-api-key": "test-api-key" } }),
        event,
      );
      expect(valid.headers.get("x-middleware-next")).toBe("1");
    } finally {
      if (previousApiKey === undefined) delete process.env.INTERNAL_API_KEY;
      else process.env.INTERNAL_API_KEY = previousApiKey;
    }

    const publicPath = await scoped(req("http://localhost/api/public/status"), event);
    expect(publicPath.headers.get("x-middleware-next")).toBe("1");
  });

  it("02 scoped rules: paths outside the matcher continue without API credentials", async () => {
    const onPage = await scoped(req("http://localhost/settings/profile"), event);
    expect(onPage.headers.get("x-middleware-next")).toBe("1");
  });

  it("03 typed context: route group is passed to the downstream request", async () => {
    const res = await typed(req("http://localhost/"), event);
    expect(res.headers.get("x-middleware-request-x-route-group")).toBe("page");
  });

  it("04 headers: request and response headers stay separate", async () => {
    const res = await headers(
      req("http://localhost/", { headers: { cookie: "session=abc" } }),
      event,
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-middleware-request-x-request-source")).toBe("proxy");
    expect(res.headers.get("x-middleware-request-cookie")).toBe("session=abc");
    expect(res.headers.get("x-request-source")).toBeNull();
  });

  it("05 redirect and rewrite: redirect stops, rewrite continues into later rules", async () => {
    const redirect = await redirectRewrite(req("http://localhost/old"), event);
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("location")).toBe("http://localhost/new");

    const rewritten = await redirectRewrite(req("http://localhost/legacy"), event);
    expect(rewritten.headers.get("x-middleware-rewrite")).toContain("/new");
    expect(rewritten.headers.get("x-route-version")).toBe("new");
  });

  describe("06 error recovery", () => {
    it("a handler failure returns the configured terminal response", async () => {
      const res = await errorRecovery(req("http://localhost/"), event);
      expect(res.status).toBe(503);
      expect(await res.text()).toBe("Service unavailable");
    });
  });

  it("07 composing rules: ordinary and configured entries run in order", async () => {
    const res = await composed(req("http://localhost/about"), event);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-request-id")).toMatch(/^req_[0-9a-f-]{36}$/i);
  });

  it("08 native composition: redirects and terminals remain native responses", async () => {
    const root = await chainNative(req("http://localhost/"), event);
    expect(root.status).toBe(307);
    expect(root.headers.get("location")).toBe("http://localhost/welcome");

    const res = await chainNative(req("http://localhost/maintenance"), event);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("Maintenance");
  });

  it("08 native composition: ordinary paths continue", async () => {
    const res = await chainNative(req("http://localhost/about"), event);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-request-id")).toMatch(/^req_[0-9a-f-]{36}$/i);
  });

  it("10 context map: request state is typed and request-scoped", async () => {
    const api = await contextMap(req("http://localhost/api/items"), event);
    const page = await contextMap(req("http://localhost/about"), event);
    expect(api.headers.get("x-route-group")).toBe("api");
    expect(page.headers.get("x-route-group")).toBe("page");
  });
});
