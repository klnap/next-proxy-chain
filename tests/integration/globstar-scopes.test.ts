import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import { chain } from "../../src";

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const ev = {} as never;
const deny = () => new Response("denied", { status: 403 });

type Rules = { include?: string | RegExp; exclude?: string | RegExp };

async function status(rules: Rules, pathname: string) {
  const handler = chain([{ name: "gate", handle: deny, rules }], { logger: silent });
  return (await handler(new NextRequest(`http://x${pathname}`), ev)).status;
}

describe("globstar scopes through chain()", () => {
  it.each([
    ["/api/**/edit", "/api/edit", 403],
    ["/api/**/edit", "/api/products/edit", 403],
    ["/api/**/edit", "/api/products/edit/", 403],
    ["/api/**/edit", "/api/%65dit", 403],
    ["/api/**/edit", "/api", 200],
    ["/api/**/edit", "/api/editor", 200],
    ["/**/edit", "/edit", 403],
    ["/api/**/**", "/api", 403],
    ["/api/**/**", "/api/a/b", 403],
    ["/api/**/**", "/apix", 200],
    ["/api/*", "/api/a", 403],
    ["/api/*", "/api", 200],
  ])("include %s on %s -> %i", async (include, pathname, expected) => {
    expect(await status({ include }, pathname)).toBe(expected);
  });

  it.each([
    ["/api/**/edit", "/api/edit", 200],
    ["/api/**/edit", "/api/products/edit", 200],
    ["/api/**/edit", "/api/products", 403],
    ["/**/edit", "/edit", 200],
    ["/api/**/**", "/api", 200],
    ["/api/**/**", "/other", 403],
  ])("exclude %s on %s -> %i", async (exclude, pathname, expected) => {
    expect(await status({ exclude }, pathname)).toBe(expected);
  });

  it("lets exclude override include for an internal globstar", async () => {
    const rules = { include: "/api/**", exclude: "/api/**/edit" };
    expect(await status(rules, "/api/list")).toBe(403);
    expect(await status(rules, "/api/edit")).toBe(200);
    expect(await status(rules, "/api/a/edit")).toBe(200);
  });

  it("keeps a RegExp matcher unchanged", async () => {
    const rules = { include: /^\/api\/.*\/edit$/ };
    expect(await status(rules, "/api/a/edit")).toBe(403);
    expect(await status(rules, "/api/edit")).toBe(200);
  });
});
