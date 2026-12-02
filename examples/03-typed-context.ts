import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type RequestState = { locale?: string };

export const detectLocale: ProxyHandler<RequestState> = (request, _event, context) => {
  context.locale = request.headers.get("accept-language")?.startsWith("pl") ? "pl" : "en";
  const headers = new Headers(request.headers);
  headers.set("x-request-id", context.requestId);
  return NextResponse.next({ request: { headers } });
};

export default chain<RequestState>([detectLocale]);
