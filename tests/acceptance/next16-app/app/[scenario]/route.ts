import { cookies, headers } from "next/headers";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ scenario: string }> },
) {
  const { scenario } = await params;
  const [requestHeaders, requestCookies] = await Promise.all([headers(), cookies()]);

  return Response.json({
    scenario,
    addedHeader: requestHeaders.get("x-chain-added"),
    removedHeader: requestHeaders.get("x-chain-removed"),
    authorization: requestHeaders.get("authorization"),
    sid: requestCookies.get("sid")?.value ?? null,
    other: requestCookies.get("other")?.value ?? null,
    route: requestCookies.get("route")?.value ?? null,
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ scenario: string }> },
) {
  const { scenario } = await params;
  const [requestHeaders, requestCookies, requestBody] = await Promise.all([
    headers(),
    cookies(),
    request.text(),
  ]);

  return Response.json({
    scenario,
    requestBody,
    addedHeader: requestHeaders.get("x-chain-added"),
    removedHeader: requestHeaders.get("x-chain-removed"),
    authorization: requestHeaders.get("authorization"),
    sid: requestCookies.get("sid")?.value ?? null,
    other: requestCookies.get("other")?.value ?? null,
    route: requestCookies.get("route")?.value ?? null,
  });
}
