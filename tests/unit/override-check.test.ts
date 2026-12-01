import { afterEach, describe, expect, it } from "bun:test";
import type { NextFetchEvent } from "next/server";
import { NextRequest } from "next/server";
import {
  assertNextRequestHeaderOverridesSupported,
  resetNextRequestHeaderOverrideProbeForTests,
  setNextRequestHeaderOverrideProbeForTests,
} from "../../src/core/next-protocol";
import { chain as composeChain } from "../../src/index";

afterEach(() => {
  resetNextRequestHeaderOverrideProbeForTests();
});

describe("Next.js request override capability probe", () => {
  it("throws on strict=true after strict=false warmed an unsupported cache", () => {
    setNextRequestHeaderOverrideProbeForTests(() => false);

    expect(assertNextRequestHeaderOverridesSupported(false)).toBe(false);
    expect(() => assertNextRequestHeaderOverridesSupported(true)).toThrow(
      /does not support request header overrides/,
    );
  });

  it("does not throw on strict=false after strict=true cached unsupported capability", () => {
    setNextRequestHeaderOverrideProbeForTests(() => false);

    expect(() => assertNextRequestHeaderOverridesSupported(true)).toThrow(
      /does not support request header overrides/,
    );
    expect(assertNextRequestHeaderOverridesSupported(false)).toBe(false);
  });

  it("runs the probe only once while applying strict on each call", () => {
    let probeCalls = 0;
    setNextRequestHeaderOverrideProbeForTests(() => {
      probeCalls++;
      return false;
    });

    expect(assertNextRequestHeaderOverridesSupported(false)).toBe(false);
    expect(() => assertNextRequestHeaderOverridesSupported(true)).toThrow();
    expect(assertNextRequestHeaderOverridesSupported(false)).toBe(false);
    expect(probeCalls).toBe(1);
  });
});

describe("chain strictOverrideCheck cache", () => {
  const fakeEvent = {} as NextFetchEvent;

  it("throws when strictOverrideCheck=true follows a warmed unsupported cache", () => {
    setNextRequestHeaderOverrideProbeForTests(() => false);

    expect(() => composeChain([], { strictOverrideCheck: false })).not.toThrow();
    expect(() => composeChain([], { strictOverrideCheck: true })).toThrow(
      /does not support request header overrides/,
    );
  });

  it("does not throw when strictOverrideCheck=false reuses cached unsupported capability", () => {
    setNextRequestHeaderOverrideProbeForTests(() => false);

    expect(() => composeChain([], { strictOverrideCheck: true })).toThrow();
    expect(() => composeChain([], { strictOverrideCheck: false })).not.toThrow();

    const chain = composeChain([], { strictOverrideCheck: false });
    return chain(new NextRequest("http://localhost:3000/"), fakeEvent).then((res) => {
      expect(res.status).toBe(200);
    });
  });
});
