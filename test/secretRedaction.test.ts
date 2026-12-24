import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { google } from "googleapis";
import { installErrorHandling, errorResult } from "../src/errors.js";

// Every raw request in this codebase (v4Get/v4Post in businessProfile.ts,
// the funnel report in analytics.ts) goes through OAuth2Client#request,
// exactly as built here - so a failure from it is representative of what
// installErrorHandling actually has to redact in production, not a
// hand-rolled error shape.
const FAKE_ACCESS_TOKEN = "ya29.FAKE_SECRET_ACCESS_TOKEN_abc123";
const FAKE_CLIENT_SECRET = "FAKE_CLIENT_SECRET_xyz789";

test("an authenticated request failure never leaks the access token or client secret when logged or returned to the client", async () => {
  let receivedAuthHeader: string | undefined;
  const localServer = createServer((req, res) => {
    receivedAuthHeader = req.headers["authorization"];
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { code: 401, message: "Invalid Credentials" } }));
  });
  await new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve));

  let thrown: unknown;
  try {
    const { port } = localServer.address() as AddressInfo;
    const client = new google.auth.OAuth2("test-client-id", FAKE_CLIENT_SECRET, "http://localhost/cb");
    client.setCredentials({ access_token: FAKE_ACCESS_TOKEN });

    try {
      await client.request({ url: `http://127.0.0.1:${port}/` });
      assert.fail("request should have failed with a 401");
    } catch (err) {
      thrown = err;
    }
  } finally {
    localServer.close();
  }

  // Sanity check: the request really did carry the secret, so what's being
  // verified below is that it gets redacted, not that it was never sent.
  assert.match(receivedAuthHeader ?? "", new RegExp(FAKE_ACCESS_TOKEN));

  // What installErrorHandling's catch block actually writes to stderr (which
  // ends up in the MCP client's logs - see README's Error handling section).
  const loggedArgs: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedArgs.push(args);
  };
  let wrappedResult: unknown;
  try {
    const registered: Record<string, (...a: unknown[]) => unknown> = {};
    const fakeServer = {
      registerTool: (name: string, _config: unknown, cb: (...a: unknown[]) => unknown) => {
        registered[name] = cb;
        return cb;
      },
    };
    installErrorHandling(fakeServer as unknown as Parameters<typeof installErrorHandling>[0]);
    fakeServer.registerTool(
      "fake_tool",
      {},
      async () => {
        throw thrown;
      },
    );
    wrappedResult = await registered["fake_tool"]();
  } finally {
    console.error = originalConsoleError;
  }

  const loggedText = JSON.stringify(loggedArgs, (_key, value) =>
    value instanceof Error ? { ...value, message: value.message } : value,
  );
  assert.ok(loggedText.length > 0, "the failure should have been logged");
  assert.doesNotMatch(loggedText, new RegExp(FAKE_ACCESS_TOKEN));
  assert.doesNotMatch(loggedText, new RegExp(FAKE_CLIENT_SECRET));

  // What the MCP client sees as the tool's error result - both via the
  // installErrorHandling wrapper above and errorResult() directly.
  for (const result of [wrappedResult, errorResult(thrown)]) {
    const resultText = JSON.stringify(result);
    assert.doesNotMatch(resultText, new RegExp(FAKE_ACCESS_TOKEN));
    assert.doesNotMatch(resultText, new RegExp(FAKE_CLIENT_SECRET));
  }
});
