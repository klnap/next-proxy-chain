import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import contextMapExample from "../../examples/10-context-map";

describe("README context example", () => {
  it("redirects a visitor without a session cookie", async () => {
    const res = await contextMapExample(
      new NextRequest("http://localhost/dashboard/home"),
      {} as never,
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login");
  });

  it("does not treat an unverified user cookie as a session", async () => {
    const req = new NextRequest("http://localhost/dashboard/home", {
      headers: { cookie: "user=ada" },
    });
    const res = await contextMapExample(req, {} as never);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login");
  });
});
