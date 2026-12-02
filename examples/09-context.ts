import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type Context = { routeGroup?: "api" | "page" };

const classifyRequest: ProxyHandler<Context> = (request, _event, context) => {
  context.routeGroup = request.nextUrl.pathname.startsWith("/api/") ? "api" : "page";
  const response = NextResponse.next();
  response.headers.set("x-route-group", context.routeGroup);
  return response;
};

export default chain<Context>([classifyRequest]);
