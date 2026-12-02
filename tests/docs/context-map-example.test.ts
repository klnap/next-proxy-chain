import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import contextMapExample from "../../examples/10-context-map";

describe("request context map example", () => {
  it("maps an API request to its request-local group", async () => {
    const res = await contextMapExample(new NextRequest("http://localhost/api/items"), {} as never);
    expect(res.headers.get("x-route-group")).toBe("api");
  });

  it("uses independent state for a page request", async () => {
    const res = await contextMapExample(new NextRequest("http://localhost/about"), {} as never);
    expect(res.headers.get("x-route-group")).toBe("page");
  });
});
