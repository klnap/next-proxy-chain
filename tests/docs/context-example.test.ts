import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import contextExample from "../../examples/09-context";

describe("typed context example", () => {
  it("classifies a request using request-scoped state", async () => {
    const res = await contextExample(new NextRequest("http://localhost/api/items"), {} as never);
    expect(res.headers.get("x-route-group")).toBe("api");
  });

  it("classifies a separate request independently", async () => {
    const a = await contextExample(new NextRequest("http://localhost/a"), {} as never);
    expect(a.headers.get("x-route-group")).toBe("page");
  });
});
