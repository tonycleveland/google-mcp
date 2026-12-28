import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const EXPECTED_TOOLS = [
  "ga4_batch_run_reports",
  "ga4_check_compatibility",
  "ga4_get_metadata",
  "ga4_get_property",
  "ga4_list_account_summaries",
  "ga4_list_property_resources",
  "ga4_run_funnel_report",
  "ga4_run_pivot_report",
  "ga4_run_realtime_report",
  "ga4_run_report",
  "gbp_batch_get_reviews",
  "gbp_get_attributes",
  "gbp_get_location",
  "gbp_get_performance_metrics",
  "gbp_get_search_keywords",
  "gbp_list_accounts",
  "gbp_list_available_attributes",
  "gbp_list_categories",
  "gbp_list_locations",
  "gbp_list_media",
  "gbp_list_posts",
  "gbp_list_reviews",
  "gsc_get_site",
  "gsc_inspect_url",
  "gsc_list_sitemaps",
  "gsc_list_sites",
  "gsc_search_analytics_query",
];

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
let tempDir: string;
let client: Client;

before(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "google-mcp-test-"));
  // Explicit env wins over .env (dotenv never overrides), and TOKEN_PATH points at
  // a file that doesn't exist, so no test ever reaches a real Google API.
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  Object.assign(env, {
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    TOKEN_PATH: join(tempDir, "missing-token.json"),
    GSC_SITE_URL: "https://example.com/",
    GA4_PROPERTY_ID: "123",
    GBP_LOCATION_NAME: "accounts/1/locations/2",
    ENABLE_BUSINESS_PROFILE: "true",
  });

  client = new Client({ name: "google-mcp-test", version: "0.0.0" });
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

test("server starts and registers every tool", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), EXPECTED_TOOLS);
});

test("every tool has a description", async () => {
  const { tools } = await client.listTools();
  for (const t of tools) assert.ok(t.description, `${t.name} has no description`);
});

test("no tool name suggests a write/mutating operation", async () => {
  // This server's entire security model rests on every tool being read-only
  // (see README). Flag any future addition that looks like it writes data.
  const writeVerbs = /\b(create|update|delete|remove|insert|write|post|reply|send|set)\b/i;
  const { tools } = await client.listTools();
  for (const t of tools) {
    assert.ok(!writeVerbs.test(t.name), `${t.name} looks like a write operation`);
  }
});

test("gbp_* tools are left out unless ENABLE_BUSINESS_PROFILE is set", async () => {
  const unsetTempDir = mkdtempSync(join(tmpdir(), "google-mcp-test-gbp-off-"));
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  Object.assign(env, {
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    TOKEN_PATH: join(unsetTempDir, "missing-token.json"),
    GSC_SITE_URL: "https://example.com/",
    GA4_PROPERTY_ID: "123",
    GBP_LOCATION_NAME: "accounts/1/locations/2",
  });
  delete env.ENABLE_BUSINESS_PROFILE;

  const noGbpClient = new Client({ name: "google-mcp-test-gbp-off", version: "0.0.0" });
  try {
    await noGbpClient.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", join(projectRoot, "src", "index.ts")],
        cwd: projectRoot,
        env,
        stderr: "pipe",
      }),
    );
    const { tools } = await noGbpClient.listTools();
    const names = tools.map((t) => t.name);
    assert.ok(names.every((n) => !n.startsWith("gbp_")), "no gbp_* tool should be registered by default");
    assert.deepEqual(names.sort(), EXPECTED_TOOLS.filter((n) => !n.startsWith("gbp_")).sort());
  } finally {
    await noGbpClient.close();
    rmSync(unsetTempDir, { recursive: true, force: true });
  }
});

test("a tool call without a token returns an actionable error result, not a crash", async () => {
  const result = await client.callTool({ name: "gsc_list_sites", arguments: {} });
  assert.equal(result.isError, true);
  const text = (result.content as Array<{ type: string; text: string }>)[0].text;
  assert.match(text, /No cached token/);
  assert.match(text, /npm run authorize/);

  // The server is still alive after the error.
  const { tools } = await client.listTools();
  assert.equal(tools.length, EXPECTED_TOOLS.length);
});
