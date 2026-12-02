import { cookies, headers } from "next/headers";

export default async function ActionResultPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string; proxy?: string; upload?: string }>;
}) {
  const [{ result, proxy, upload }, requestHeaders, cookieStore] = await Promise.all([
    searchParams,
    headers(),
    cookies(),
  ]);

  return (
    <main>
      <h1>Server Action result</h1>
      <output id="action-result">{result ?? "missing"}</output>
      <output id="proxy-observed">{proxy ?? "missing"}</output>
      <output id="upload-name">{upload ?? "none"}</output>
      <output id="action-header">{requestHeaders.get("x-proxy-action") ?? "missing"}</output>
      <output id="action-cookie">{cookieStore.get("browser-action")?.value ?? "missing"}</output>
    </main>
  );
}
