import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// These tools build request URLs by splicing in an identifier
// (locationName/accountName/propertyId) rather than passing it through a
// typed client parameter. The handlers validate that shape before using it,
// so a malformed value is rejected during argument evaluation - before any
// network call is made. That lets this suite use a token that's
// well-formed enough to load locally without ever reaching a real Google API.
const projectRoot = fileURLToPath(new URL("..", import.meta.url));
let tempDir: string;
let client: Client;

before(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "google-mcp-validation-test-"));
  const tokenPath = join(tempDir, "token.json");
  writeFileSync(
    tokenPath,
    JSON.stringify({
      access_token: "fake-access-token",
      refresh_token: "fake-refresh-token",
      token_type: "Bearer",
      expiry_date: Date.now() + 60 * 60 * 1000,
    }),
  );

  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  Object.assign(env, {
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    TOKEN_PATH: tokenPath,
    GSC_SITE_URL: "https://example.com/",
    GA4_PROPERTY_ID: "123",
    GBP_LOCATION_NAME: "accounts/1/locations/2",
    ENABLE_BUSINESS_PROFILE: "true",
  });

  client = new Client({ name: "google-mcp-validation-test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", join(projectRoot, "src", "index.ts")],
      cwd: projectRoot,
      env,
      stderr: "pipe",
    }),
  );
});

after(async () => {
  await client?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  return (result.content as Array<{ type: string; text: string }>)[0].text;
}

test("gbp_get_location rejects a locationName with an injected query string", async () => {
  const result = await client.callTool({
    name: "gbp_get_location",
    arguments: { locationName: "accounts/1/locations/2?evil=1" },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /locationName must look like/);
});

test("gbp_get_location rejects a locationName with an injected fragment", async () => {
  const result = await client.callTool({
    name: "gbp_get_location",
    arguments: { locationName: "accounts/1/locations/2#frag" },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /locationName must look like/);
});

test("gbp_list_locations rejects a malformed accountName", async () => {
  const result = await client.callTool({
    name: "gbp_list_locations",
    arguments: { accountName: "accounts/1?evil=1" },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /accountName must look like/);
});

test("gbp_batch_get_reviews rejects a malformed locationNames entry used to derive the account path", async () => {
  const result = await client.callTool({
    name: "gbp_batch_get_reviews",
    arguments: { locationNames: ["not-a-valid-resource-name"] },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /Could not derive account name/);
});

test("ga4_run_report rejects a non-numeric propertyId", async () => {
  const result = await client.callTool({
    name: "ga4_run_report",
    arguments: { propertyId: "123/../other", startDate: "7daysAgo", endDate: "today", metrics: ["sessions"] },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /propertyId must be numeric/);
});

test("ga4_run_funnel_report rejects a non-numeric propertyId", async () => {
  const result = await client.callTool({
    name: "ga4_run_funnel_report",
    arguments: {
      propertyId: "123#frag",
      dateRanges: [{ startDate: "7daysAgo", endDate: "today" }],
      steps: [{ name: "step1", filterExpression: { funnelEventFilter: { eventName: "x" } } }],
    },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /propertyId must be numeric/);
});

// The tools above share resolveLocationName/resolvePropertyName with every
// other gbp_*/ga4_* tool that takes a locationName or propertyId. These
// cases make sure each of the remaining ones actually calls that validation
// too, rather than relying on it by inference.
const BAD_LOCATION = "not-a-valid-resource-name";
const BAD_PROPERTY = "123/../other";

const locationValidationCases: Array<{ tool: string; args: Record<string, unknown> }> = [
  { tool: "gbp_get_performance_metrics", args: { locationName: BAD_LOCATION, startDate: "2024-01-01", endDate: "2024-01-02" } },
  { tool: "gbp_get_search_keywords", args: { locationName: BAD_LOCATION, startMonth: "2024-01", endMonth: "2024-02" } },
  { tool: "gbp_get_attributes", args: { locationName: BAD_LOCATION } },
  { tool: "gbp_list_available_attributes", args: { locationName: BAD_LOCATION } },
  { tool: "gbp_list_reviews", args: { locationName: BAD_LOCATION } },
  { tool: "gbp_list_posts", args: { locationName: BAD_LOCATION } },
  { tool: "gbp_list_media", args: { locationName: BAD_LOCATION } },
];

for (const { tool, args } of locationValidationCases) {
  test(`${tool} rejects a malformed locationName before making a request`, async () => {
    const result = await client.callTool({ name: tool, arguments: args });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /locationName must look like/);
  });
}

const propertyValidationCases: Array<{ tool: string; args: Record<string, unknown> }> = [
  { tool: "ga4_batch_run_reports", args: { propertyId: BAD_PROPERTY, reports: [{ metrics: [] }] } },
  {
    tool: "ga4_run_pivot_report",
    args: {
      propertyId: BAD_PROPERTY,
      dateRanges: [{ startDate: "7daysAgo", endDate: "today" }],
      dimensions: ["x"],
      metrics: ["y"],
      pivots: [{ fieldNames: ["x"], limit: 1 }],
    },
  },
  { tool: "ga4_check_compatibility", args: { propertyId: BAD_PROPERTY } },
  { tool: "ga4_get_property", args: { propertyId: BAD_PROPERTY } },
  { tool: "ga4_list_property_resources", args: { propertyId: BAD_PROPERTY, resource: "dataStreams" } },
  { tool: "ga4_run_realtime_report", args: { propertyId: BAD_PROPERTY, metrics: [] } },
];

for (const { tool, args } of propertyValidationCases) {
  test(`${tool} rejects a non-numeric propertyId before making a request`, async () => {
    const result = await client.callTool({ name: tool, arguments: args });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /propertyId must be numeric/);
  });
}
