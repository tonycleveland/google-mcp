import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "google-mcp-auth-test-"));
const tokenPath = join(tempDir, "token.json");

process.env.GOOGLE_CLIENT_ID = "test-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.TOKEN_PATH = tokenPath;

const { getAuthClient, persistToken } = await import("../src/auth.js");

test.after(() => rmSync(tempDir, { recursive: true, force: true }));

test("throws an actionable error when no token file exists yet", () => {
  assert.throws(() => getAuthClient(), /No cached token at .*Run "npm run authorize" first\./);
});

test("persistToken writes the file readable/writable only by its owner", { skip: process.platform === "win32" }, () => {
  persistToken({ access_token: "seed", refresh_token: "seed-refresh" });
  const mode = statSync(tokenPath).mode & 0o777;
  assert.equal(mode, 0o600);
});

test("loads cached credentials from disk once a token file exists", () => {
  persistToken({
    access_token: "initial-access-token",
    refresh_token: "initial-refresh-token",
    expiry_date: Date.now() + 60 * 60 * 1000,
  });

  const client = getAuthClient();
  assert.equal(client.credentials.access_token, "initial-access-token");
  assert.equal(client.credentials.refresh_token, "initial-refresh-token");
});

test("returns the same cached client on subsequent calls", () => {
  assert.equal(getAuthClient(), getAuthClient());
});

test("on refresh, persists the new access token to disk while preserving the existing refresh token", () => {
  // google-auth-library fires "tokens" with just the new access token on a
  // silent refresh; auth.ts's listener is responsible for merging that over
  // the previously cached credentials (notably the refresh token) before
  // writing token.json back out.
  const client = getAuthClient();
  client.emit("tokens", { access_token: "refreshed-access-token" });

  const onDisk = JSON.parse(readFileSync(tokenPath, "utf-8"));
  assert.equal(onDisk.access_token, "refreshed-access-token");
  assert.equal(onDisk.refresh_token, "initial-refresh-token");
});
