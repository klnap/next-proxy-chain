# Migration from v4 to v5

This major release removes the definition helper and renames the public handler and context types. Handlers are functions; configure execution in `chain()`.

## Replace `defineHandler()` with a function and an inline entry

Before:

```ts
const auth = defineHandler({
  name: "auth",
  rules: { include: "/admin/**" },
  timeout: 500,
  handle: async (request) => authenticate(request),
});

export default chain([auth]);
```

After:

```ts
const auth: ProxyHandler = async (request) => authenticate(request);

export default chain([
  { name: "auth", handle: auth, rules: { include: "/admin/**" }, timeout: 500 },
]);
```

Move `name`, `rules`, `timeout`, `debug`, and `onError` to the composition entry. Remove the `HandlerConfig` annotation or import; configuration is inferred by `chain()`.

## Rename public types

- Replace `NativeProxy` with `ProxyHandler`. The new type represents an executable function with `(request, event, context)` arguments.
- Replace `HandlerContext<T>` with `ProxyContext<T>`.
- `ChainEntry<T>` remains available for typed arrays of functions and configured entries.

The only runtime export is `chain`.
