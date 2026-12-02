import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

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

export default chain([
  {
    name: "api-key",
    handle: apiKeyCheck,
    rules: { include: "/api/**", exclude: "/api/public/**" },
  },
]);
