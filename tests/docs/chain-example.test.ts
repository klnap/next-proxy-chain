import { describe, expect, it } from "bun:test";
import { NextRequest } from "next/server";
import chainExample from "../../examples/08-chain-native";

const event = {} as never;

describe("documentation example: chain()", () => {
  it("returns a native redirect", async () => {
    const res = await chainExample(new NextRequest("http://localhost/"), event);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/welcome");
  });

  it("returns a configured terminal response", async () => {
    const res = await chainExample(new NextRequest("http://localhost/maintenance"), event);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("Maintenance");
  });

  it("continues for paths outside the terminal scope", async () => {
    const res = await chainExample(new NextRequest("http://localhost/about"), event);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-request-id")).toMatch(/^req_[0-9a-f-]{36}$/i);
  });
});
