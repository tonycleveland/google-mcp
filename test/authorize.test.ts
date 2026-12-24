import { test } from "node:test";
import assert from "node:assert/strict";

// authorize.ts imports config.js at module scope, which requires these to be
// set; parseCallback/openerCommand themselves don't touch config or env.
process.env.GOOGLE_CLIENT_ID ??= "test-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-client-secret";

const { parseCallback, openerCommand } = await import("../scripts/authorize.js");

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

test("opener command is platform-specific and quotes the URL", () => {
  assert.equal(openerCommand("win32", "https://accounts.google.com/x"), 'start "" "https://accounts.google.com/x"');
  assert.equal(openerCommand("darwin", "https://accounts.google.com/x"), 'open "https://accounts.google.com/x"');
  assert.equal(openerCommand("linux", "https://accounts.google.com/x"), 'xdg-open "https://accounts.google.com/x"');
});
