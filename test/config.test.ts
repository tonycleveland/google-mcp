import { test } from "node:test";
import assert from "node:assert/strict";

// config.ts computes its exported `config` object from process.env at import
// time, so each scenario below needs a fresh module evaluation. A query
// string on the specifier busts Node's module cache for that purpose;
// setting every var explicitly (empty string, not undefined) also keeps a
// real local .env file from leaking into these assertions, since dotenv
// only fills in keys that are still undefined.
let importCounter = 0;
function freshImport() {
  return import(`../src/config.js?test=${importCounter++}`);
}

test("throws when a required variable is missing", async () => {
  process.env.GOOGLE_CLIENT_ID = "";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  await assert.rejects(freshImport(), /Missing required environment variable: GOOGLE_CLIENT_ID/);
});

test("throws naming the specific missing variable", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "";
  await assert.rejects(freshImport(), /Missing required environment variable: GOOGLE_CLIENT_SECRET/);
});

test("applies defaults and leaves optional fields undefined when unset", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  delete process.env.TOKEN_PATH;
  delete process.env.GSC_SITE_URL;
  delete process.env.GA4_PROPERTY_ID;
  delete process.env.GBP_LOCATION_NAME;
  delete process.env.ENABLE_BUSINESS_PROFILE;

  const { config } = await freshImport();

  assert.equal(config.clientId, "test-client-id");
  assert.equal(config.clientSecret, "test-client-secret");
  assert.equal(config.tokenPath, "./token.json");
  assert.equal(config.redirectUri, "http://localhost:53682/oauth2callback");
  assert.equal(config.gscSiteUrl, undefined);
  assert.equal(config.ga4PropertyId, undefined);
  assert.equal(config.gbpLocationName, undefined);
  assert.equal(config.enableBusinessProfile, false);
  assert.deepEqual(config.scopes, [
    "https://www.googleapis.com/auth/webmasters.readonly",
    "https://www.googleapis.com/auth/analytics.readonly",
  ]);
});

test("honors explicit overrides for optional fields", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  process.env.TOKEN_PATH = "/tmp/custom-token.json";
  process.env.GSC_SITE_URL = "https://example.com/";
  process.env.GA4_PROPERTY_ID = "123456789";
  process.env.GBP_LOCATION_NAME = "accounts/1/locations/2";

  const { config } = await freshImport();

  assert.equal(config.tokenPath, "/tmp/custom-token.json");
  assert.equal(config.gscSiteUrl, "https://example.com/");
  assert.equal(config.ga4PropertyId, "123456789");
  assert.equal(config.gbpLocationName, "accounts/1/locations/2");
});

test("leaves out the business.manage scope unless ENABLE_BUSINESS_PROFILE=true", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  delete process.env.ENABLE_BUSINESS_PROFILE;

  const { config } = await freshImport();

  assert.equal(config.enableBusinessProfile, false);
  assert.deepEqual(config.scopes, [
    "https://www.googleapis.com/auth/webmasters.readonly",
    "https://www.googleapis.com/auth/analytics.readonly",
  ]);
});

test("includes the business.manage scope when ENABLE_BUSINESS_PROFILE=true", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  process.env.ENABLE_BUSINESS_PROFILE = "true";

  const { config } = await freshImport();

  assert.equal(config.enableBusinessProfile, true);
  assert.ok(config.scopes.includes("https://www.googleapis.com/auth/business.manage"));
});

test("only honors GOOGLEAPIS_TEST_ROOT_URL when NODE_ENV=test", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  process.env.GOOGLEAPIS_TEST_ROOT_URL = "http://127.0.0.1:9";

  process.env.NODE_ENV = "production";
  assert.equal((await freshImport()).config.testApiRootUrl, undefined);

  process.env.NODE_ENV = "test";
  assert.equal((await freshImport()).config.testApiRootUrl, "http://127.0.0.1:9");

  delete process.env.GOOGLEAPIS_TEST_ROOT_URL;
  delete process.env.NODE_ENV;
});
