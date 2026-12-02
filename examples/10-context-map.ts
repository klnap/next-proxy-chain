import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

type Context = { session?: { user: string } };

async function verifySession(_token: string | undefined): Promise<Context["session"]> {
  // Replace with the application's server-side session verification.
  return undefined;
}

const readSession: ProxyHandler<Context> = async (request, _event, context) => {
  context.session = await verifySession(request.cookies.get("session")?.value);
  return NextResponse.next();
};

const requireUser: ProxyHandler<Context> = (request, _event, context) => {
  if (!context.session) return NextResponse.redirect(new URL("/login", request.url));
  return NextResponse.next();
};

export default chain<Context>([
  readSession,
  { name: "require-user", handle: requireUser, rules: { include: "/dashboard/**" } },
]);
