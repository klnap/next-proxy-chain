import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { type NextRequest, NextResponse } from "next/server";

const apiKeyCheck: ProxyHandler = (request) => {
  const expectedKey = process.env.INTERNAL_API_KEY;
  const suppliedKey = request.headers.get("x-api-key");
  if (!expectedKey || !suppliedKey) return new Response("Unauthorized", { status: 401 });

  const expected = Buffer.from(expectedKey);
  const supplied = Buffer.from(suppliedKey);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return new Response("Unauthorized", { status: 401 });
  }

  return NextResponse.next();
};

// Placeholder. Replace with a server-side session check. A cookie that is merely present proves nothing.
function isAdminSession(_request: NextRequest): boolean {
  return false;
}

const adminOnly: ProxyHandler = (request) => {
  if (!isAdminSession(request)) return NextResponse.redirect(new URL("/login", request.url));
  return NextResponse.next();
};

export default chain([
  {
    name: "api-key",
    handle: apiKeyCheck,
    rules: { include: "/api/**", exclude: "/api/public/**" },
  },
  { name: "admin-only", handle: adminOnly, rules: { include: "/settings/**" } },
]);
