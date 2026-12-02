# Upgrade to 5.0.0

When upgrading from 4.x to 5.0.0, replace handler-definition wrappers with ordinary functions and move execution settings into `chain()`. This is a breaking major release.

## Replace `defineHandler()` with a function and an inline entry

Before:

```ts
import { chain, defineHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addHeader = defineHandler({
  name: "add-header",
  rules: { include: "/admin/**" },
  timeout: 500,
  handle: () => {
    const response = NextResponse.next();
    response.headers.set("x-example", "enabled");
    return response;
  },
});

export default chain([addHeader]);
```

After:

```ts
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addHeader: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-example", "enabled");
  return response;
};

export default chain([
  { name: "add-header", handle: addHeader, rules: { include: "/admin/**" }, timeout: 500 },
]);
```

Move `name`, `rules`, `timeout`, `debug`, and `onError` to the composition entry. Remove the `HandlerConfig` annotation or import; configuration is inferred by `chain()`.

## Rename public types

- Replace `NativeProxy` with `ProxyHandler`. The new type represents an executable function with `(request, event, context)` arguments.
- Replace `HandlerContext<T>` with `ProxyContext<T>`.
- `ChainEntry<T>` remains available for typed arrays of functions and configured entries.

The only runtime export is `chain`.
