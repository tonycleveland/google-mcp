import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// GOOGLEAPIS_TEST_ROOT_URL (src/config.ts's testApiRootUrl) redirects every
// googleapis client and raw API request this server makes to this local
// mock server instead of Google's real hosts. That lets these tests assert
// on the actual request a tool sends - method, path, query, body - rather
// than inferring it from reading the handler code, while still never
// reaching a real Google API.
type CapturedRequest = { method?: string; url?: string; body: unknown };

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
let tempDir: string;
let client: Client;
let mockServer: ReturnType<typeof createServer>;
let captured: CapturedRequest[] = [];
let nextResponse: { status: number; body: unknown } = { status: 200, body: {} };

before(async () => {
  mockServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8");
      let body: unknown;
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
      }
      captured.push({ method: req.method, url: req.url, body });
      res.writeHead(nextResponse.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(nextResponse.body));
    });
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const { port } = mockServer.address() as AddressInfo;

  tempDir = mkdtempSync(join(tmpdir(), "google-mcp-shape-test-"));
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
    // config.ts only honors GOOGLEAPIS_TEST_ROOT_URL when NODE_ENV=test, so a
    // stray value in a real launch environment can't redirect authenticated
    // requests elsewhere - this is what opts this subprocess into that.
    NODE_ENV: "test",
    GOOGLEAPIS_TEST_ROOT_URL: `http://127.0.0.1:${port}`,
  });

  client = new Client({ name: "google-mcp-shape-test", version: "0.0.0" });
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
  mockServer?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(() => {
  captured = [];
  nextResponse = { status: 200, body: {} };
});

function pathSegments(url: string | undefined): string[] {
  return (url ?? "").split("?")[0].split("/").map(decodeURIComponent);
}

test("gsc_get_site encodes a domain-property siteUrl as a single path segment", async () => {
  nextResponse = { status: 200, body: { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" } };
  const result = await client.callTool({ name: "gsc_get_site", arguments: { siteUrl: "sc-domain:example.com" } });

  assert.equal(result.isError, undefined);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, "GET");
  assert.deepEqual(pathSegments(captured[0].url), ["", "webmasters", "v3", "sites", "sc-domain:example.com"]);
});

test("gsc_search_analytics_query encodes a URL-prefix siteUrl as a single path segment and sends the documented body", async () => {
  nextResponse = { status: 200, body: { rows: [] } };
  const result = await client.callTool({
    name: "gsc_search_analytics_query",
    arguments: {
      startDate: "2024-01-01",
      endDate: "2024-01-31",
      dimensions: ["query"],
      filters: [{ dimension: "page", operator: "contains", expression: "/blog/" }],
      rowLimit: 50,
      startRow: 100,
    },
  });

  assert.equal(result.isError, undefined);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, "POST");
  // The default siteUrl (https://example.com/, from GSC_SITE_URL) must land
  // as exactly one path segment - its embedded "://" and trailing "/" must
  // not be mistaken for additional path structure.
  assert.deepEqual(pathSegments(captured[0].url), [
    "",
    "webmasters",
    "v3",
    "sites",
    "https://example.com/",
    "searchAnalytics",
    "query",
  ]);
  assert.deepEqual(captured[0].body, {
    startDate: "2024-01-01",
    endDate: "2024-01-31",
    dimensions: ["query"],
    rowLimit: 50,
    startRow: 100,
    searchType: "web",
    dimensionFilterGroups: [
      { groupType: "and", filters: [{ dimension: "page", operator: "contains", expression: "/blog/" }] },
    ],
  });
});

test("ga4_run_report sends the numeric property as a path segment and dimensions/metrics as named objects", async () => {
  nextResponse = { status: 200, body: { dimensionHeaders: [], metricHeaders: [], rows: [] } };
  const result = await client.callTool({
    name: "ga4_run_report",
    arguments: {
      propertyId: "999888777",
      startDate: "7daysAgo",
      endDate: "today",
      dimensions: ["city"],
      metrics: ["sessions"],
    },
  });

  assert.equal(result.isError, undefined);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, "POST");
  assert.equal(captured[0].url, "/v1beta/properties/999888777:runReport");
  assert.deepEqual(captured[0].body, {
    dateRanges: [{ startDate: "7daysAgo", endDate: "today" }],
    dimensions: [{ name: "city" }],
    metrics: [{ name: "sessions" }],
    limit: "10000",
  });
});

test("gbp_get_location requests the bare locations/{id} path with the documented read mask", async () => {
  nextResponse = { status: 200, body: { name: "locations/2", title: "Test Biz" } };
  const result = await client.callTool({
    name: "gbp_get_location",
    arguments: { locationName: "accounts/1/locations/2" },
  });

  assert.equal(result.isError, undefined);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, "GET");
  const [path, query] = (captured[0].url ?? "").split("?");
  assert.equal(path, "/v1/locations/2");
  assert.equal(
    new URLSearchParams(query).get("readMask"),
    "name,title,storefrontAddress,phoneNumbers,websiteUri,regularHours,specialHours,categories,profile,metadata,openInfo,serviceArea,serviceItems",
  );
});

test("gbp_list_reviews hits the legacy v4 path for the full accounts/{id}/locations/{id} resource", async () => {
  nextResponse = { status: 200, body: { reviews: [] } };
  const result = await client.callTool({
    name: "gbp_list_reviews",
    arguments: { locationName: "accounts/1/locations/2" },
  });

  assert.equal(result.isError, undefined);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, "GET");
  assert.equal(captured[0].url, "/v4/accounts/1/locations/2/reviews");
});
