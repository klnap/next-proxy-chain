import { cookies } from "next/headers";

export async function GET() {
  const store = await cookies();
  return Response.json({
    receivedBeforeResponseCookies: store.getAll().map(({ name, value }) => ({ name, value })),
  });
}
