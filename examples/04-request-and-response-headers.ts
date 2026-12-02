import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const tagUser: ProxyHandler = (request) => {
  const headers = new Headers(request.headers);
  headers.set("x-user-tier", "free");
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("cache-control", "no-store");
  return response;
};

export default chain([tagUser]);
