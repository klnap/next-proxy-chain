import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const localeRewrite: ProxyHandler = (request) => {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/pl/")) return undefined;
  return NextResponse.rewrite(new URL(`/pl${pathname}`, request.url));
};

const plOnly: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("content-language", "pl");
  return response;
};

const legacyRedirect: ProxyHandler = (request) => {
  if (request.nextUrl.pathname === "/old") {
    return NextResponse.redirect(new URL("/new", request.url), 308);
  }
  return NextResponse.next();
};

export default chain([
  legacyRedirect,
  localeRewrite,
  { name: "polish-content", handle: plOnly, rules: { include: "/pl/**" } },
]);

export const config = {
  matcher: ["/((?!_next/static|_next/image|api|favicon.ico).*)"],
};
