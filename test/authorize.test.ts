import { test } from "node:test";
import assert from "node:assert/strict";

// authorize.ts imports config.js at module scope, which requires these to be
// set; parseCallback/openerCommand themselves don't touch config or env.
process.env.GOOGLE_CLIENT_ID ??= "test-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-client-secret";

const { parseCallback, openerSpec } = await import("../scripts/authorize.js");

test("accepts a callback whose state matches what we generated", () => {
  const result = parseCallback(new URL("http://127.0.0.1:53682/oauth2callback?state=abc&code=xyz"), "abc");
  assert.deepEqual(result, { ok: true, code: "xyz" });
});

test("rejects a callback with a mismatched state (CSRF guard)", () => {
  const result = parseCallback(new URL("http://127.0.0.1:53682/oauth2callback?state=wrong&code=xyz"), "abc");
  assert.deepEqual(result, { ok: false, reason: "invalid_state" });
});

test("rejects a callback with no state at all", () => {
  const result = parseCallback(new URL("http://127.0.0.1:53682/oauth2callback?code=xyz"), "abc");
  assert.deepEqual(result, { ok: false, reason: "invalid_state" });
});

test("state is checked before an oauth error is reported", () => {
  // An attacker-forged callback shouldn't be able to trigger our error-handling
  // branch (which closes the server) just by getting the state check right.
  const result = parseCallback(
    new URL("http://127.0.0.1:53682/oauth2callback?state=wrong&error=access_denied"),
    "abc",
  );
  assert.deepEqual(result, { ok: false, reason: "invalid_state" });
});

test("surfaces a genuine oauth error from Google once state matches", () => {
  const result = parseCallback(
    new URL("http://127.0.0.1:53682/oauth2callback?state=abc&error=access_denied"),
    "abc",
  );
  assert.deepEqual(result, { ok: false, reason: "oauth_error", error: "access_denied" });
});

test("rejects a matching-state callback that's missing the code", () => {
  const result = parseCallback(new URL("http://127.0.0.1:53682/oauth2callback?state=abc"), "abc");
  assert.deepEqual(result, { ok: false, reason: "missing_code" });
});

test("opener spec is platform-specific and passes the URL as its own argument, not shell text", () => {
  assert.deepEqual(openerSpec("win32", "https://accounts.google.com/x"), {
    command: "cmd.exe",
    args: ["/c", "start", "", "https://accounts.google.com/x"],
  });
  assert.deepEqual(openerSpec("darwin", "https://accounts.google.com/x"), {
    command: "open",
    args: ["https://accounts.google.com/x"],
  });
  assert.deepEqual(openerSpec("linux", "https://accounts.google.com/x"), {
    command: "xdg-open",
    args: ["https://accounts.google.com/x"],
  });
});
