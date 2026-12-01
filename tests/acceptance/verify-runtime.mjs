import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";

const cwd = resolve(process.argv[2] ?? process.cwd());
const port = await new Promise((resolvePort, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") return reject(new Error("No test port assigned."));
    server.close((error) => (error ? reject(error) : resolvePort(address.port)));
  });
});

const child = spawn(
  "./node_modules/.bin/next",
  ["dev", "--hostname", "127.0.0.1", "--port", String(port)],
  {
    cwd,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let output = "";
child.stdout.setEncoding("utf8").on("data", (value) => (output += value));
child.stderr.setEncoding("utf8").on("data", (value) => (output += value));
const baseUrl = `http://127.0.0.1:${port}`;

async function waitForServer() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`Next.js exited early (${child.exitCode}).\n${output}`);
    try {
      const response = await fetch(`${baseUrl}/`);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error(`Next.js did not become ready in 90 seconds.\n${output}`);
}

try {
  await waitForServer();

  const headersResponse = await fetch(`${baseUrl}/headers`, {
    headers: { "x-chain-removed": "caller-value" },
  });
  assert.equal(headersResponse.status, 200);
  assert.equal(headersResponse.headers.get("x-chain-response"), "client-facing");
  assert.deepEqual(await headersResponse.json(), {
    scenario: "headers",
    addedHeader: "forwarded",
    removedHeader: null,
    sid: null,
    other: null,
  });

  const nativeCookiesResponse = await fetch(`${baseUrl}/native-cookies`);
  const nativeCookieView = await nativeCookiesResponse.json();
  const cookiesResponse = await fetch(`${baseUrl}/cookies`);
  assert.deepEqual(await cookiesResponse.json(), { ...nativeCookieView, scenario: "cookies" });
  assert.deepEqual(
    cookiesResponse.headers.getSetCookie(),
    nativeCookiesResponse.headers.getSetCookie(),
  );
  const cookies = cookiesResponse.headers.getSetCookie();
  assert.equal(cookies.filter((cookie) => cookie.startsWith("sid=")).length, 1);
  assert.ok(cookies.some((cookie) => cookie.startsWith("sid=new")));
  assert.ok(cookies.some((cookie) => cookie.startsWith("other=kept")));

  const rewriteResponse = await fetch(`${baseUrl}/rewrite`);
  assert.equal(rewriteResponse.status, 200);
  assert.match(await rewriteResponse.text(), /ELSEWHERE/);

  const redirectResponse = await fetch(`${baseUrl}/old`, { redirect: "manual" });
  assert.equal(redirectResponse.status, 308);
  assert.equal(new URL(redirectResponse.headers.get("location"), baseUrl).pathname, "/new");

  const terminalResponse = await fetch(`${baseUrl}/terminal`);
  assert.equal(terminalResponse.status, 202);
  assert.equal(await terminalResponse.text(), "terminal");

  const streamResponse = await fetch(`${baseUrl}/stream`);
  assert.equal(streamResponse.status, 200);
  assert.equal(await streamResponse.text(), "stream-body");

  const timeoutResponse = await fetch(`${baseUrl}/timeout`);
  assert.equal(timeoutResponse.status, 504);
  assert.equal(await timeoutResponse.text(), "timeout");

  const rejectedRewriteRecovery = await fetch(`${baseUrl}/admin`, { redirect: "manual" });
  assert.equal(rejectedRewriteRecovery.status, 500);
  assert.doesNotMatch(await rejectedRewriteRecovery.text(), /ELSEWHERE/);
} catch (error) {
  console.error(error);
  console.error(output);
  process.exitCode = 1;
} finally {
  if (child.pid) {
    try {
      process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM");
    } catch {}
  }
  await Promise.race([new Promise((done) => child.once("exit", done)), delay(5_000)]);
}
