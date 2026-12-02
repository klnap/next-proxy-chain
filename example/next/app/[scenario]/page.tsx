import { headers } from "next/headers";
import Link from "next/link";
import { RefreshProbe } from "../refresh-probe";

export default async function ScenarioPage({ params }: { params: Promise<{ scenario: string }> }) {
  const { scenario } = await params;
  const requestHeaders = await headers();
  const requestId = requestHeaders.get("x-proxy-request-id");
  const visited = requestHeaders.get("x-proxy-handlers");
  const descriptions: Record<string, string> = {
    new: "The old URL redirected here with status 308.",
    rewritten:
      "The /rewrite request was internally rewritten here, then the rewritten-path handler matched.",
    login: "The routing demo redirected because the playground-session cookie was absent.",
    dashboard:
      "The routing demo continued because the synthetic playground-session cookie was present. This is not authentication.",
  };

  return (
    <main>
      <Link className="back" href="/">
        ← All scenarios
      </Link>
      <p className="eyebrow">Scenario route · /{scenario}</p>
      <h1>
        {scenario[0]?.toUpperCase()}
        {scenario.slice(1)}
      </h1>
      <p className="intro">
        {descriptions[scenario] ?? "This page was reached after the proxy chain continued."}
      </p>
      <section className="panel">
        <h2>Forwarded request diagnostics</h2>
        <dl>
          <dt>Request ID</dt>
          <dd>
            <code id="proxy-request-id">{requestId ?? "No proxy request ID"}</code>
          </dd>
          <dt>Handlers entered</dt>
          <dd>
            <code>{visited ?? "No handler marker"}</code>
          </dd>
          <dt>Proxy response marker</dt>
          <dd>
            <code>{requestHeaders.get("x-proxy-chain") ?? "not present"}</code>
          </dd>
          <dt>Response type</dt>
          <dd>
            <code>
              {requestHeaders.get("accept")?.includes("text/html") ? "HTML route" : "request"}
            </code>
          </dd>
        </dl>
      </section>
      <RefreshProbe />
      <nav className="links" aria-label="Try another scenario">
        <Link href="/rewrite">Rewrite</Link>
        <Link href="/old">Redirect</Link>
        <Link href="/terminal">Terminal</Link>
        <Link href="/timeout">Timeout</Link>
        <Link href="/error">Error recovery</Link>
      </nav>
    </main>
  );
}
