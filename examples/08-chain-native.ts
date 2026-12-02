// proxy.ts (Next.js 16)
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { type NextFetchEvent, type NextRequest, NextResponse } from "next/server";

const localeRedirect: ProxyHandler = (request: NextRequest) => {
  if (request.nextUrl.pathname === "/") {
    return NextResponse.redirect(new URL("/en", request.url));
  }
  return NextResponse.next();
};

const analytics = (request: NextRequest, event: NextFetchEvent) => {
  event.waitUntil(Promise.resolve(request.nextUrl.pathname));
  return NextResponse.next();
};

type Session = { user?: string };
async function verifySession(_token: string | undefined): Promise<Session | undefined> {
  // Replace with the application's server-side session verification.
  return undefined;
}

const readSession: ProxyHandler<Session> = async (request, _event, context) => {
  const session = await verifySession(request.cookies.get("session")?.value);
  context.user = session?.user;
  return NextResponse.next();
};
const requireUser: ProxyHandler<Session> = (request, _event, context) => {
  if (!context.user) return NextResponse.redirect(new URL("/login", request.url));
  return NextResponse.next();
};

export default chain<Session>([
  localeRedirect,
  analytics,
  readSession,
  { name: "require-user", handle: requireUser, rules: { include: "/dashboard/**" } },
]);
