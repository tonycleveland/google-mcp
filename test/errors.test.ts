import { test } from "node:test";
import assert from "node:assert/strict";

// errors.ts doesn't import config, so no env is needed here.
const { describeError, errorResult } = await import("../src/errors.js");

function gaxios(status: number, data: unknown, message = `Request failed with status code ${status}`) {
  return Object.assign(new Error(message), { status, response: { status, data } });
}

test("invalid_grant points at npm run authorize and Testing-mode expiry", () => {
  const msg = describeError(
    gaxios(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }, "invalid_grant"),
  );
  assert.match(msg, /invalid_grant/);
  assert.match(msg, /npm run authorize/);
  assert.match(msg, /Testing mode/);
});

test("invalid_client points at .env client credentials", () => {
  assert.match(describeError(gaxios(401, { error: "invalid_client" })), /GOOGLE_CLIENT_ID/);
});

test("missing token file message passes through", () => {
  const msg = describeError(new Error('No cached token at ./token.json. Run "npm run authorize" first.'));
  assert.match(msg, /No cached token/);
});

test("disabled API says to enable it", () => {
  const msg = describeError(
    gaxios(403, {
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message: "Google Analytics Admin API has not been used in project 123 before or it is disabled.",
        details: [{ reason: "SERVICE_DISABLED" }],
      },
    }),
  );
  assert.match(msg, /^Google API error 403 PERMISSION_DENIED:/);
  assert.match(msg, /Enable this API/);
});

test("insufficient scope says to reauthorize", () => {
  const msg = describeError(
    gaxios(403, { error: { code: 403, status: "PERMISSION_DENIED", message: "Request had insufficient authentication scopes." } }),
  );
  assert.match(msg, /missing a required scope/);
});

test("plain 403 mentions access / GBP approval", () => {
  const msg = describeError(gaxios(403, { error: { code: 403, message: "The caller does not have permission" } }));
  assert.match(msg, /Business Profile API access/);
});

test("401, 404 and 429 get specific hints", () => {
  assert.match(describeError(gaxios(401, { error: { code: 401, message: "Invalid Credentials" } })), /npm run authorize/);
  assert.match(describeError(gaxios(404, { error: { code: 404, message: "Not found" } })), /legacy v4/);
  assert.match(describeError(gaxios(429, { error: { code: 429, message: "Quota exceeded" } })), /Quota or rate limit/);
});

test("other errors keep their message", () => {
  assert.equal(describeError(new Error("Provide startDate and endDate, or dateRanges.")), "Provide startDate and endDate, or dateRanges.");
  assert.equal(describeError("boom"), "boom");
});

test("errorResult is an MCP error result", () => {
  const result = errorResult(new Error("x"));
  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "x" }]);
});
