import Link from "next/link";

const scenarios = [
  ["Rewrite", "/rewritten", "Prefetch the rewrite target, then display /rewrite"],
  ["Native rewrite", "/rewritten", "Compare Next.js native rewrite prefetch behavior"],
  ["Redirect", "/old", "Terminal redirect with HTTP 308"],
  ["Dashboard routing demo", "/dashboard", "Synthetic cookie-presence branch; not authentication"],
  ["Terminal response", "/terminal", "Return a native Response and stop the chain"],
  ["Timeout recovery", "/timeout", "Timeout a handler and recover with HTTP 504"],
  ["Error recovery", "/error", "Recover from an ordinary handler error"],
  ["Cancellation", "/cancel", "Start cancellable work, then navigate away"],
  ["Server Action", "/action", "Submit a native App Router Server Action"],
  ["Browser cookies", "/browser-cookie/set", "Store composed cookies in the browser"],
  ["waitUntil", "/waituntil?id=browser-probe", "Register native background work"],
  [
    "waitUntil rejection",
    "/waituntil-reject-native",
    "Compare native and chain rejected background work",
  ],
];

export default function Home() {
  return (
    <main>
      <p className="eyebrow">Local integration playground · Next.js 16</p>
      <h1>Next Proxy Chain</h1>
      <p className="intro">
        Each request passes through the local package’s real <code>ProxyHandler</code> and{" "}
        <code>chain()</code> APIs. Choose a route, inspect the page markers, request headers, and
        terminal HTTP responses.
      </p>
      <section className="grid" aria-label="Proxy scenarios">
        {scenarios.map(([title, href, description]) => (
          <Link
            className="card"
            href={href}
            as={
              title === "Rewrite"
                ? "/rewrite"
                : title === "Native rewrite"
                  ? "/native-rewrite"
                  : undefined
            }
            prefetch={href === "/rewritten"}
            key={title}
          >
            <strong>{title}</strong>
            <span>{description}</span>
            <code>{href === "/rewritten" ? "/rewrite" : href}</code>
          </Link>
        ))}
      </section>
      <p className="note">
        Detailed structured traces appear in the <code>bun run dev</code> terminal.{" "}
        <code>curl -i http://localhost:3300/old</code> shows raw redirect headers. The dashboard
        route uses a synthetic cookie-presence check only to demonstrate routing; it provides no
        authentication or authorization.
      </p>
    </main>
  );
}
