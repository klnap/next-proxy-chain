import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type Context = { localePreference?: "en" | "pl" };

const readLocalePreference: ProxyHandler<Context> = (request, _event, context) => {
  context.localePreference = request.cookies.get("locale")?.value === "pl" ? "pl" : "en";
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};

export default chain<Context>([readLocalePreference]);
