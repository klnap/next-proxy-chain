import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const addRequestMetadata: ProxyHandler = (request) => {
  const headers = new Headers(request.headers);
  headers.set("x-request-source", "proxy");
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("cache-control", "no-store");
  return response;
};

export default chain([addRequestMetadata]);
