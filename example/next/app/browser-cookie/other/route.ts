import { cookies } from "next/headers";

export async function GET() {
  const store = await cookies();
  return Response.json({
    cookies: store.getAll().map(({ name, value }) => ({ name, value })),
    scope: store.getAll("browser-host").map(({ value }) => value),
  });
}
