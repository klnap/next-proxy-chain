import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const requestId: ProxyHandler = (_request, _event, context) => {
  const response = NextResponse.next();
  response.headers.set("x-request-id", context.requestId);
  return response;
};

const maintenanceResponse: ProxyHandler = () => new Response("Maintenance", { status: 503 });

export default chain([
  requestId,
  { name: "maintenance", handle: maintenanceResponse, rules: { include: "/maintenance" } },
]);
