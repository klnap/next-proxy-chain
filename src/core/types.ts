import type { NextFetchEvent, NextRequest, NextResponse } from "next/server";
import type { ProxyContext } from "./context";
import type { DebugLevel, HandlerWhen, TraceCallback } from "./diagnostics/types";

export type PathMatcher = RegExp | string;

export type HostMatcher = string | RegExp | readonly (string | RegExp)[];

/**
 * Scoping configuration for rule inclusion or exclusion.
 */
export type RouteScopeInput =
  | PathMatcher
  | {
      host: HostMatcher;
      path?: PathMatcher | PathMatcher[];
    }
  | {
      path: PathMatcher | PathMatcher[];
      host?: HostMatcher;
    };

export type RouteScopeList = RouteScopeInput | RouteScopeInput[];

/** Compiled route scope evaluated during request execution. */
export type CompiledScope = {
  /** Independent alternatives with OR semantics; each is anchored and case-insensitive. */
  host?: RegExp[];
  /** Independent alternatives with OR semantics; each keeps its own flags. */
  path?: RegExp[];
};

export interface BaseHandlerRule<TFn, TContext extends object = object> {
  run: TFn;
  include?: CompiledScope[];
  exclude?: CompiledScope[];
  name?: string;
  debug?: DebugLevel;
  timeout?: number;
  when?: HandlerWhen<TContext>;
  onError?: OnErrorHandler<TContext>;
  diagnosticRules?: {
    include?: RouteScopeList;
    exclude?: RouteScopeList;
  };
}

/**
 * A chain handler callback uses `(request, event, context)`. Native Next.js `(request, event)` handlers also work.
 */
export type ProxyHandler<TContext extends object = object> = (
  request: NextRequest,
  event: NextFetchEvent,
  /** Request context added by chain(); Next.js continues to pass its native event unchanged. */
  context: ProxyContext<TContext>,
  // biome-ignore lint/suspicious/noConfusingVoidType: Native Next.js handlers may return null or void to continue.
) => NextResponse | Response | null | void | Promise<NextResponse | Response | null | void>;

/**
 * A single proxy execution function.
 */
export type HandlerFn<TContext extends object = object> = (
  request: NextRequest,
  context: ProxyContext<TContext>,
  event: NextFetchEvent,
  // biome-ignore lint/suspicious/noConfusingVoidType: Native Next.js handlers may return null or void to continue.
) => NextResponse | Response | null | void | Promise<NextResponse | Response | null | void>;

export type HandlerRule<TContext extends object = object> = BaseHandlerRule<
  HandlerFn<TContext>,
  TContext
>;

export type MergeStrategy =
  | "last-write-wins"
  | "first-write-wins"
  | ((key: string, existing: string, incoming: string) => string | null);

export interface EntryWrite {
  ruleIndex: number;
  ruleName: string;
  items: Map<string, string>;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface ChainLogger {
  debug: (metaOrMsg: unknown, maybeMsg?: string) => void;
  info: (metaOrMsg: unknown, maybeMsg?: string) => void;
  warn: (metaOrMsg: unknown, maybeMsg?: string) => void;
  error: (metaOrMsg: unknown, maybeMsg?: string) => void;
}

/**
 * Value returned from `onError`.
 *
 * - `Response` — stop the pipeline and return it
 * - `NextResponse.next()` — continue after an ordinary rule error only
 * - no return value or `null` — fail closed (`500`)
 */
// biome-ignore lint/suspicious/noConfusingVoidType: `void` permits both sync and async callbacks with no return value.
export type OnErrorResult = NextResponse | Response | void | null;

export type OnErrorHandler<TContext extends object = object> = (
  error: unknown,
  /**
   * 0-based index of the rule that threw.
   * `-1` means the error originated in the pipeline engine.
   * Engine-level errors cannot continue; only a `Response` is honored.
   */
  ruleIndex: number,
  request: NextRequest,
  context: ProxyContext<TContext>,
) => OnErrorResult | Promise<OnErrorResult>;

export type ConfiguredHandler<TContext extends object = object> = {
  name: string;
  rules?: {
    include?: RouteScopeList;
    exclude?: RouteScopeList;
    when?: HandlerWhen<TContext>;
  };
  timeout?: number;
  debug?: DebugLevel;
  onError?: OnErrorHandler<TContext>;
  handle: ProxyHandler<TContext>;
};

export interface ChainConfig<TContext extends object = object> {
  cookieMergeStrategy: MergeStrategy;
  /**
   * How conflicting **response** headers from different rules are resolved.
   * Request header overrides always use last-write-wins and ignore this option.
   */
  headerMergeStrategy: MergeStrategy;
  onError?: OnErrorHandler<TContext>;
  debug: DebugLevel;
  logger: ChainLogger;
  onTrace?: TraceCallback;
  tracePath?: boolean;
  /** Maximum execution time per handler, including its predicate, in milliseconds. 0 disables timeout. */
  timeout: number;
  /** Throw an error on startup if the runtime platform does not support request header overrides. */
  strictOverrideCheck?: boolean;
}

export type ChainOptions<TContext extends object = object> = Partial<ChainConfig<TContext>>;
