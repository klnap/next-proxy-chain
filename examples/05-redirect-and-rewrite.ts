import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const legacyRewrite: ProxyHandler = (request) => {
  if (request.nextUrl.pathname !== "/legacy") return;
  return NextResponse.rewrite(new URL("/new", request.url));
};

const newRouteHeader: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-route-version", "new");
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
  legacyRewrite,
  { name: "new-route-header", handle: newRouteHeader, rules: { include: "/new" } },
]);

export const config = {
  matcher: ["/((?!_next/static|_next/image|api|favicon.ico).*)"],
};
