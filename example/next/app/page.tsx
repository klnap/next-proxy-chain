import Link from "next/link";

const scenarios = [
  ["Rewrite", "/rewrite", "Rewrite, then match the rewritten path"],
  ["Redirect", "/old", "Terminal redirect with HTTP 308"],
  ["Dashboard guard", "/dashboard", "Cookie check and login redirect"],
  ["Terminal response", "/terminal", "Return a native Response and stop the chain"],
  ["Timeout recovery", "/timeout", "Timeout a handler and recover with HTTP 504"],
  ["Error recovery", "/error", "Recover from an ordinary handler error"],
  ["Cancellation", "/cancel", "Start cancellable work, then navigate away"],
];

export default function Home() {
  return (
    <main>
      <p className="eyebrow">Local integration playground · Next.js 16</p>
      <h1>Next Proxy Chain</h1>
      <p className="intro">
        Each request passes through the local package’s real <code>chain()</code> and{" "}
        <code>defineHandler()</code> API. Choose a route, inspect the page markers, request headers,
        and terminal HTTP responses.
      </p>
      <section className="grid" aria-label="Proxy scenarios">
        {scenarios.map(([title, href, description]) => (
          <Link className="card" href={href} key={href}>
            <strong>{title}</strong>
            <span>{description}</span>
            <code>{href}</code>
          </Link>
        ))}
      </section>
      <p className="note">
        Detailed structured traces appear in the <code>bun run dev</code> terminal.{" "}
        <code>curl -i http://localhost:3300/old</code> shows raw redirect headers. To pass the
        dashboard guard, add a cookie named <code>playground-session</code>.
      </p>
    </main>
  );
}
