import type { NextFetchEvent, NextRequest } from "next/server";
import type { ProxyContext } from "./context";
import { compileScopes } from "./matching";
import { assertValidTimeout } from "./timeout";
import type { ConfiguredHandler, HandlerRule } from "./types";

function assertConfiguredHandler<TContext extends object>(
  options: ConfiguredHandler<TContext>,
): void {
  if (
    !options ||
    typeof options !== "object" ||
    typeof options.name !== "string" ||
    options.name.trim() === "" ||
    typeof options.handle !== "function"
  ) {
    throw new TypeError("[proxy-chain] configured handlers require a non-empty name and handle");
  }
  if ("handler" in options) {
    throw new TypeError(
      "[proxy-chain] configured handler property 'handler' is unsupported; use 'handle'",
    );
  }
  if ("config" in options || "options" in options) {
    throw new TypeError("[proxy-chain] handler configuration must use top-level options");
  }
  assertValidTimeout(options.timeout);
}

export function toHandlerRule<TContext extends object>(
  options: ConfiguredHandler<TContext>,
): HandlerRule<TContext> {
  assertConfiguredHandler(options);
  const { handle } = options;
  const include = compileScopes(options.rules?.include);
  const exclude = compileScopes(options.rules?.exclude);
  return {
    run: (request: NextRequest, context: ProxyContext<TContext>, event: NextFetchEvent) =>
      handle(request, event, context),
    name: options.name,
    include,
    exclude,
    debug: options.debug,
    timeout: options.timeout,
    when: options.rules?.when,
    onError: options.onError,
    diagnosticRules: {
      include: options.rules?.include,
      exclude: options.rules?.exclude,
    },
  };
}
