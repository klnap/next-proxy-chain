import { describe, expect, it } from "bun:test";
import type { NextFetchEvent } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { runManualCancellationScope } from "../../example/next/manual-cancellation-scope";
import type { ChainTrace } from "../../src/core/diagnostics/types";
import type { ChainEntry } from "../../src/index";
import { chain } from "../../src/index";

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const event = { waitUntil() {} } as unknown as NextFetchEvent;

function observeAbortListenerCleanup(signal: AbortSignal) {
  const counts = { added: 0, removed: 0 };
  const add = signal.addEventListener;
  const remove = signal.removeEventListener;
  Object.defineProperties(signal, {
    addEventListener: {
      configurable: true,
      value: (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if (type === "abort") counts.added++;
        return Reflect.apply(add, signal, [type, listener, options]);
      },
    },
    removeEventListener: {
      configurable: true,
      value: (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | EventListenerOptions,
      ) => {
        if (type === "abort") counts.removed++;
        return Reflect.apply(remove, signal, [type, listener, options]);
      },
    },
  });
  return counts;
}

function withTestGuard<T>(promise: Promise<T>, description: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(description)), 2_000);
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

describe("request context", () => {
  it("creates one private request identity and preserves original metadata across rewrites", async () => {
    const seen: Array<{
      requestId: string;
      pathname: string;
      originalUrl: string;
      originalPathname: string;
      originalHostname: string;
    }> = [];
    let trace: ChainTrace | undefined;
    const rewrite: ChainEntry = {
      name: "rewrite",
      handle: (_request, _event, context) => {
        expect(context.requestId).toMatch(
          /^req_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        );
        return NextResponse.rewrite(new URL("/pl/about?secret=hidden", "https://example.com"));
      },
    };
    const inspect: ChainEntry = {
      name: "inspect",
      handle: (request, _event, context) => {
        seen.push({
          requestId: context.requestId,
          pathname: request.nextUrl.pathname,
          originalUrl: context.originalUrl,
          originalPathname: context.originalPathname,
          originalHostname: context.originalHostname,
        });
        return NextResponse.next();
      },
    };
    const proxy = chain([rewrite, inspect], {
      debug: false,
      tracePath: false,
      onTrace: (value) => {
        trace = value;
      },
      logger: silent,
    });
    const request = new NextRequest("https://example.com/about?token=private");
    const response = await proxy(request, event);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      pathname: "/pl/about",
      originalUrl: "https://example.com/about?token=private",
      originalPathname: "/about",
      originalHostname: "example.com",
    });
    expect(seen[0]?.requestId).toMatch(/^req_[0-9a-f-]{36}$/i);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/pl/about?secret=hidden");
    expect(response.headers.has("x-request-id")).toBe(false);
    expect(trace?.requestId).toBe(seen[0]?.requestId);
    expect(trace?.startedAt).toEqual(expect.any(Number));
    expect(trace?.durationMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(trace)).not.toContain("token=private");
    expect(JSON.stringify(trace)).not.toContain("secret=hidden");
  });

  it("shares custom state but gives each handler a stable, independent context and signal", async () => {
    type AppContext = { userId: string };
    let firstContext: object | undefined;
    let firstSignal: AbortSignal | undefined;
    let predicateContext: object | undefined;
    let predicateSignal: AbortSignal | undefined;
    const first: ChainEntry<AppContext> = {
      name: "first",
      handle: (_request, _event, context) => {
        expect(context.userId).toBeUndefined();
        context.userId = "user-123";
        firstContext = context;
        firstSignal = context.signal;
        return NextResponse.next();
      },
    };
    const second: ChainEntry<AppContext> = {
      name: "second",
      timeout: 0,
      rules: {
        when: (_request, _event, context) => {
          predicateContext = context;
          predicateSignal = context.signal;
          return context.userId === "user-123";
        },
      },
      handle: (_request, _event, context) => {
        expect(context.userId).toBe("user-123");
        expect(context === predicateContext).toBe(true);
        expect(context.signal === predicateSignal).toBe(true);
        expect(context === firstContext).toBe(false);
        expect(context.signal === firstSignal).toBe(false);
        return NextResponse.next();
      },
    };

    const response = await chain<AppContext>([first, second], { timeout: 0, logger: silent })(
      new NextRequest("https://example.com/"),
      event,
    );

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(firstSignal?.aborted).toBe(false);
    expect(predicateSignal?.aborted).toBe(false);
  });

  it("protects every reserved property while keeping application state mutable", async () => {
    let context: Record<string, unknown> | undefined;
    type Context = { applicationState?: string };
    const capture: ChainEntry<Context> = {
      name: "capture-reserved",
      handle: (_request, _event, value) => {
        context = value as unknown as Record<string, unknown>;
        value.applicationState = "mutable";
        return NextResponse.next();
      },
    };
    await chain<Context>([capture], { logger: silent })(
      new NextRequest("https://example.com/"),
      event,
    );

    const capturedContext = context;
    if (!capturedContext) throw new Error("handler context was not captured");
    expect(Object.getPrototypeOf(capturedContext)).toBeNull();
    expect(capturedContext.applicationState).toBe("mutable");
    for (const key of [
      "requestId",
      "startedAt",
      "elapsedMs",
      "originalUrl",
      "originalPathname",
      "originalHostname",
      "signal",
    ]) {
      expect(Reflect.set(capturedContext, key, "changed")).toBe(false);
      expect(Reflect.deleteProperty(capturedContext, key)).toBe(false);
      expect(Reflect.defineProperty(capturedContext, key, { value: "changed" })).toBe(false);
    }
    expect(Reflect.setPrototypeOf(capturedContext, {})).toBe(false);
    expect(() => Object.assign(capturedContext, { requestId: "spoofed" })).toThrow();
    expect(capturedContext.requestId).toMatch(/^req_[0-9a-f-]{36}$/i);
    expect(capturedContext.applicationState).toBe("mutable");
  });

  it("isolates application state between concurrent requests", async () => {
    type AppContext = { userId: string };
    const setThenRead: ChainEntry<AppContext> = {
      name: "set-then-read",
      handle: async (request, _event, context) => {
        context.userId = request.headers.get("x-user") ?? "missing";
        await new Promise((resolve) => setTimeout(resolve, 5));
        return new Response(context.userId);
      },
    };
    const proxy = chain<AppContext>([setThenRead], { logger: silent });
    const [ada, lin] = await Promise.all([
      proxy(new NextRequest("https://example.com/", { headers: { "x-user": "ada" } }), event),
      proxy(new NextRequest("https://example.com/", { headers: { "x-user": "lin" } }), event),
    ]);

    expect(await ada.text()).toBe("ada");
    expect(await lin.text()).toBe("lin");
  });

  it("preserves native cancellation on a request reconstructed after header overrides", async () => {
    const controller = new AbortController();
    let markEntered!: () => void;
    let release!: () => void;
    let reconstructedSignal: AbortSignal | undefined;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const completed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const setHeader: ChainEntry = {
      name: "set-header",
      handle: (request) => {
        const headers = new Headers(request.headers);
        headers.set("x-chain", "1");
        return NextResponse.next({ request: { headers } });
      },
    };
    const waitForAbort: ChainEntry = {
      name: "wait-for-abort",
      handle: async (request) => {
        reconstructedSignal = request.signal;
        markEntered();
        await new Promise<void>((resolve) => {
          if (request.signal.aborted) resolve();
          else request.signal.addEventListener("abort", () => resolve(), { once: true });
        });
        release();
      },
    };
    const pending = chain([setHeader, waitForAbort], { logger: silent })(
      new NextRequest("https://example.com/", { signal: controller.signal }),
      event,
    );
    await entered;
    controller.abort();
    await pending;
    expect(reconstructedSignal?.aborted).toBe(true);
    await completed;
  });

  it("matches chain abort propagation and request-signal listener cleanup in manual composition", async () => {
    const manualController = new AbortController();
    const manualRequest = new NextRequest("https://example.com/manual", {
      signal: manualController.signal,
    });
    const manualCleanup = observeAbortListenerCleanup(manualRequest.signal);
    let manualScope: AbortSignal | undefined;
    let markManualEntered!: () => void;
    const manualEntered = new Promise<void>((resolve) => {
      markManualEntered = resolve;
    });
    const manualEvents: string[] = [];
    const manualPending = runManualCancellationScope(manualRequest.signal, (signal) => {
      manualScope = signal;
      signal.addEventListener("abort", () => manualEvents.push("scope-aborted"), { once: true });
      markManualEntered();
      return new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    });
    await withTestGuard(manualEntered, "Manual cancellation handler did not start.");
    manualController.abort();
    await expect(
      withTestGuard(manualPending, "Manual cancellation scope did not settle after abort."),
    ).rejects.toThrow("Request cancelled");

    const chainController = new AbortController();
    const chainRequest = new NextRequest("https://example.com/chain", {
      signal: chainController.signal,
    });
    const chainCleanup = observeAbortListenerCleanup(chainRequest.signal);
    let chainScope: AbortSignal | undefined;
    let markChainEntered!: () => void;
    const chainEntered = new Promise<void>((resolve) => {
      markChainEntered = resolve;
    });
    const chainEvents: string[] = [];
    let laterHandlerRan = false;
    const composed = chain(
      [
        {
          name: "wait-for-cancellation",
          handle: async (_request, _event, context) => {
            chainScope = context.signal;
            context.signal.addEventListener("abort", () => chainEvents.push("scope-aborted"), {
              once: true,
            });
            markChainEntered();
            await new Promise<void>((resolve) => {
              context.signal.addEventListener("abort", () => resolve(), { once: true });
            });
          },
        },
        {
          name: "must-not-run-after-cancellation",
          handle: () => {
            laterHandlerRan = true;
          },
        },
      ],
      { logger: silent },
    );
    const chainPending = composed(chainRequest, event);
    await withTestGuard(chainEntered, "Chained cancellation handler did not start.");
    chainController.abort();
    const chainResponse = await withTestGuard(
      chainPending,
      "Chain did not settle after request abort.",
    );

    expect(manualScope?.aborted).toBe(true);
    expect(chainScope?.aborted).toBe(true);
    expect(manualEvents).toEqual(chainEvents);
    expect(manualEvents).toEqual(["scope-aborted"]);
    expect(manualCleanup.added).toBe(manualCleanup.removed);
    expect(chainCleanup.added).toBe(chainCleanup.removed);
    expect(manualCleanup.added).toBeGreaterThan(0);
    expect(chainCleanup.added).toBeGreaterThan(0);
    expect(chainResponse.headers.get("x-middleware-next")).toBe("1");
    expect(laterHandlerRan).toBe(false);
  });

  it("keeps elapsed time monotonic when the wall clock changes", async () => {
    const wallClock = Date.now;
    let startedAt = 0;
    let elapsedMs = 0;
    const capture: ChainEntry = {
      name: "capture-clock",
      handle: async (_request, _event, context) => {
        startedAt = context.startedAt;
        Date.now = () => startedAt - 60_000;
        await new Promise((resolve) => setTimeout(resolve, 10));
        elapsedMs = context.elapsedMs;
        return NextResponse.next();
      },
    };
    try {
      const response = await chain([capture], { logger: silent })(
        new NextRequest("https://example.com/"),
        event,
      );
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(startedAt).toEqual(expect.any(Number));
      expect(elapsedMs).toBeGreaterThanOrEqual(5);
    } finally {
      Date.now = wallClock;
    }
  });
});
