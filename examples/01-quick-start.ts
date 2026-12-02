// proxy.ts (Next.js 16)
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

export const securityHeaders: ProxyHandler = () => {
  const response = NextResponse.next();
  response.headers.set("x-frame-options", "DENY");
  return response;
};

async function verifySession(_token: string | undefined): Promise<boolean> {
  // Replace with the application's server-side session verification. Fail closed until then.
  return false;
}

export const requireSession: ProxyHandler = async (request) => {
  const isAuthenticated = await verifySession(request.cookies.get("session")?.value);
  if (!isAuthenticated) return NextResponse.redirect(new URL("/login", request.url));
  return NextResponse.next();
};

export default chain([
  securityHeaders,
  { name: "require-session", handle: requireSession, rules: { include: "/dashboard/**" } },
]);

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
