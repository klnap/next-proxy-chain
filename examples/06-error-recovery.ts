import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";
import { NextResponse } from "next/server";

const lookupFeatureFlags: ProxyHandler = async () => {
  const response = await fetch("https://flags.example.com/config");
  if (!response.ok) throw new Error(`flags returned ${response.status}`);
  return NextResponse.next();
};

export default chain(
  [
    {
      name: "feature-flags",
      handle: lookupFeatureFlags,
      timeout: 500,
      onError: () => new Response("Service unavailable", { status: 503 }),
    },
  ],
  {
    timeout: 500,
    onError: () => new Response("Service unavailable", { status: 503 }),
  },
);
