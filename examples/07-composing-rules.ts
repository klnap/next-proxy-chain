import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type Context = { locale?: string };

export const requestId: ProxyHandler<Context> = (request, _event, context) => {
  const headers = new Headers(request.headers);
  headers.set("x-request-id", context.requestId);
  return NextResponse.next({ request: { headers } });
};

export function createLocaleHandler(locales: readonly string[], fallback: string): ProxyHandler {
  return (request) => {
    const first = request.nextUrl.pathname.split("/")[1] ?? "";
    if (locales.includes(first)) return NextResponse.next();
    const response = NextResponse.next();
    response.headers.set("content-language", fallback);
    return response;
  };
}

export function createMaintenanceHandler(enabled: boolean): ProxyHandler {
  return () => (enabled ? new Response("Maintenance", { status: 503 }) : NextResponse.next());
}

const locale = createLocaleHandler(["en", "pl"], "en");
const maintenance = createMaintenanceHandler(false);

export default chain<Context>([
  requestId,
  maintenance,
  { name: "locale", handle: locale, rules: { include: "/**" } },
]);
