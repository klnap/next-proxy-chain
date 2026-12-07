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

async function runBuild() {
  const build = spawn("./node_modules/.bin/next", ["build"], {
    cwd,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let buildOutput = "";
  build.stdout.setEncoding("utf8").on("data", (value) => (buildOutput += value));
  build.stderr.setEncoding("utf8").on("data", (value) => (buildOutput += value));
  const exitCode = await new Promise((resolveExit, reject) => {
    build.once("error", reject);
    build.once("exit", resolveExit);
  });
  if (exitCode !== 0)
    throw new Error(`Next.js production build failed (${exitCode}).\n${buildOutput}`);
}

await runBuild();

const child = spawn(
  "./node_modules/.bin/next",
  ["start", "--hostname", "127.0.0.1", "--port", String(port)],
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
    headers: {
      "x-chain-removed": "caller-value",
      authorization: "Bearer should-be-removed",
      cookie: "sid=should-be-removed",
      "x-middleware-next": "1",
      "x-middleware-rewrite": `${baseUrl}/admin`,
    },
  });
  assert.equal(headersResponse.status, 200);
  assert.equal(headersResponse.headers.get("x-chain-response"), "client-facing");
  assert.deepEqual(await headersResponse.json(), {
    scenario: "headers",
    addedHeader: "forwarded",
    removedHeader: null,
    authorization: null,
    sid: null,
    other: null,
    route: null,
  });
  assert.equal(headersResponse.headers.get("x-chain-added"), null);
  assert.equal(headersResponse.headers.get("authorization"), null);
  assert.equal(headersResponse.headers.get("x-frame-options"), "DENY");

  const body = JSON.stringify({ message: "body remains native" });
  const nativeBodyResponse = await fetch(`${baseUrl}/native-body`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  const composedBodyResponse = await fetch(`${baseUrl}/headers`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-chain-removed": "caller-value",
      authorization: "Bearer should-be-removed",
      cookie: "sid=should-be-removed",
    },
    body,
  });
  assert.equal((await nativeBodyResponse.json()).requestBody, body);
  const composedBodyResult = await composedBodyResponse.json();
  assert.equal(composedBodyResult.requestBody, body);
  assert.equal(composedBodyResult.addedHeader, "forwarded");
  assert.equal(composedBodyResult.authorization, null);
  assert.equal(composedBodyResult.sid, null);

  const nullableResponse = await fetch(`${baseUrl}/native-null`);
  assert.equal(nullableResponse.status, 200);
  assert.equal(nullableResponse.headers.get("x-null-continued"), "true");
  assert.equal((await nullableResponse.json()).scenario, "native-null");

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
  assert.ok(cookies.some((cookie) => cookie.includes("Partitioned")));
  assert.ok(cookies.some((cookie) => cookie.startsWith("partitioned=also-kept")));
  assert.ok(cookies.some((cookie) => cookie.includes("Expires=Wed, 21 Oct 2037 07:28:00 GMT")));

  const nativeDefaultPathResponse = await fetch(`${baseUrl}/native-default-path`);
  const defaultPathResponse = await fetch(`${baseUrl}/account/settings`);
  const nativeDefaultPathCookies = nativeDefaultPathResponse.headers.getSetCookie();
  const defaultPathCookies = defaultPathResponse.headers.getSetCookie();
  const expectedDefaultPathCookie = "default-path=new; Path=/account";
  assert.equal(nativeDefaultPathCookies.at(-1), expectedDefaultPathCookie);
  assert.equal(defaultPathCookies.at(-1), expectedDefaultPathCookie);

  const nativeRewriteResponse = await fetch(`${baseUrl}/native-rewrite`);
  assert.equal(nativeRewriteResponse.status, 200);
  const nativeRewriteBody = await nativeRewriteResponse.json();
  assert.ok(
    nativeRewriteResponse.headers
      .getSetCookie()
      .some((cookie) => cookie.startsWith("route=native-rewrite")),
  );

  const rewriteResponse = await fetch(`${baseUrl}/rewrite`);
  assert.equal(rewriteResponse.status, 200);
  assert.equal(rewriteResponse.headers.get("x-frame-options"), "DENY");
  const rewrittenBody = await rewriteResponse.json();
  assert.equal(rewrittenBody.scenario, "rewrite-target");
  assert.equal(rewrittenBody.route, nativeRewriteBody.route);
  assert.ok(
    rewriteResponse.headers.getSetCookie().some((cookie) => cookie.startsWith("route=rewrite")),
  );

  const nativeNonSuccessRewrite = await fetch(`${baseUrl}/native-rewrite-status`);
  assert.equal(nativeNonSuccessRewrite.status, 200);
  assert.equal((await nativeNonSuccessRewrite.json()).scenario, "rewrite-target");
  const composedNonSuccessRewrite = await fetch(`${baseUrl}/rewrite-status`);
  assert.equal(composedNonSuccessRewrite.status, 201);
  assert.equal(await composedNonSuccessRewrite.text(), "");

  const redirectResponse = await fetch(`${baseUrl}/old`, { redirect: "manual" });
  assert.equal(redirectResponse.status, 308);
  assert.equal(new URL(redirectResponse.headers.get("location"), baseUrl).pathname, "/new");
  assert.equal(redirectResponse.headers.get("x-frame-options"), "DENY");
  assert.ok(
    redirectResponse.headers.getSetCookie().some((cookie) => cookie.startsWith("route=old")),
  );

  const terminalResponse = await fetch(`${baseUrl}/terminal`);
  assert.equal(terminalResponse.status, 202);
  assert.equal(await terminalResponse.text(), "terminal");
  assert.equal(terminalResponse.headers.get("x-frame-options"), "DENY");
  assert.ok(
    terminalResponse.headers.getSetCookie().some((cookie) => cookie.startsWith("route=terminal")),
  );

  for (const matched of [
    "/gs/edit",
    "/gs/a/b/edit",
    "/gs-root",
    "/x/y/gs-root",
    "/gs-all",
    "/gs-all/a/b",
  ]) {
    const response = await fetch(`${baseUrl}${matched}`);
    assert.equal(response.status, 202, `include globstar matches ${matched}`);
    assert.equal(await response.text(), "globstar");
  }
  for (const [missed, status] of [
    ["/gs", 200],
    ["/gs/editor", 404],
    ["/gs/edit/more", 404],
  ]) {
    const response = await fetch(`${baseUrl}${missed}`);
    assert.equal(response.status, status, `include globstar skips ${missed}`);
    assert.notEqual(await response.text(), "globstar");
  }
  for (const included of ["/gsx", "/gsx/a", "/gsx/a/b"]) {
    const response = await fetch(`${baseUrl}${included}`);
    assert.equal(response.status, 203, `scope includes ${included}`);
    assert.equal(await response.text(), "globstar-scoped");
  }
  for (const excluded of ["/gsx/skip", "/gsx/a/skip"]) {
    const response = await fetch(`${baseUrl}${excluded}`);
    assert.equal(response.status, 404, `exclude globstar skips ${excluded}`);
    assert.notEqual(await response.text(), "globstar-scoped");
  }

  const authRejected = await fetch(`${baseUrl}/auth`, { headers: { cookie: "session=invalid" } });
  assert.equal(authRejected.status, 401);
  assert.equal(await authRejected.text(), "unauthorized");

  const authAccepted = await fetch(`${baseUrl}/auth`, { headers: { cookie: "session=valid" } });
  assert.equal(authAccepted.status, 200);
  assert.equal((await authAccepted.json()).scenario, "auth");

  const securityFailure = await fetch(`${baseUrl}/security-failure`);
  assert.equal(securityFailure.status, 500);
  assert.equal(securityFailure.headers.get("x-later-ran"), null);

  const concurrentResults = await Promise.all(
    Array.from({ length: 16 }, async (_, index) => {
      const marker = `request-${index}`;
      const response = await fetch(`${baseUrl}/concurrent`, {
        headers: { "x-client-marker": marker },
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.addedHeader, marker);
      assert.equal(body.authorization, null);
      return body.addedHeader;
    }),
  );
  assert.equal(new Set(concurrentResults).size, concurrentResults.length);

  const streamResponse = await fetch(`${baseUrl}/stream`);
  assert.equal(streamResponse.status, 200);
  assert.equal(await streamResponse.text(), "stream-body");

  const cancelledRequest = new AbortController();
  const pendingRequest = fetch(`${baseUrl}/slow`, { signal: cancelledRequest.signal }).catch(
    (error) => error,
  );
  await delay(100);
  cancelledRequest.abort();
  assert.equal((await pendingRequest).name, "AbortError");
  await delay(2_100);
  assert.match(output, /PROBE_NATIVE_ABORTED/u);
  assert.match(output, /PROBE_FINISHED aborted=true/u);
  assert.doesNotMatch(output, /LATER_HANDLER_RAN/u);
  assert.doesNotMatch(output, /SLOW_PAGE_RENDERED/u);

  const timeoutResponse = await fetch(`${baseUrl}/timeout`);
  assert.equal(timeoutResponse.status, 504);
  assert.equal(await timeoutResponse.text(), "timeout");

  const rejectedRewriteRecovery = await fetch(`${baseUrl}/admin`, { redirect: "manual" });
  assert.equal(rejectedRewriteRecovery.status, 500);
  assert.doesNotMatch(await rejectedRewriteRecovery.text(), /rewrite-target/);

  for (const path of ["/admin/", "/admin/%0Asecret", "/admin/%2Fsecret"]) {
    const guardedPath = await fetch(`${baseUrl}${path}`);
    assert.equal(guardedPath.status, 500, `${path} must not skip the include-scoped gate`);
    assert.doesNotMatch(await guardedPath.text(), /ADMIN-SECRET/u);
  }
  console.log("Next.js production runtime acceptance passed.");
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
