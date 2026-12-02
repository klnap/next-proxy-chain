import type { NextRequest } from "next/server";

export async function GET(request: NextRequest) {
  if (request.nextUrl.pathname === "/b/work-result") {
    const memory = process.memoryUsage();
    return Response.json({
      added: request.headers.get("x-bench-added"),
      removed: request.headers.get("x-bench-remove"),
      memory: { rss: memory.rss, heapUsed: memory.heapUsed, external: memory.external },
    });
  }

  return new Response("benchmark-ok", {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ body: "", chunks: 0 });

  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  return Response.json({ body, chunks: chunks.length, bytes: Buffer.byteLength(body) });
}
