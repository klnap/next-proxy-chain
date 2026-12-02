import { headers } from "next/headers";

export async function GET() {
  const requestHeaders = await headers();
  return Response.json({ continued: requestHeaders.get("x-native-null-continued") });
}
