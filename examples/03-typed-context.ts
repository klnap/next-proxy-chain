import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type RequestState = { routeGroup?: "api" | "page" };

export const classifyRequest: ProxyHandler<RequestState> = (request, _event, context) => {
  context.routeGroup = request.nextUrl.pathname.startsWith("/api/") ? "api" : "page";
  const headers = new Headers(request.headers);
  headers.set("x-route-group", context.routeGroup);
  return NextResponse.next({ request: { headers } });
};

export default chain<RequestState>([classifyRequest]);
