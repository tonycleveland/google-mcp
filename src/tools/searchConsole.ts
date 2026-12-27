import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAuthClient } from "../auth.js";
import { config } from "../config.js";

function clients() {
  const auth = getAuthClient();
  return {
    webmasters: google.webmasters({ version: "v3", auth, rootUrl: config.testApiRootUrl }),
    searchconsole: google.searchconsole({ version: "v1", auth, rootUrl: config.testApiRootUrl }),
  };
}

const siteUrlSchema = z
  .string()
  .optional()
  .describe(
    `The verified GSC property URL, e.g. "https://example.com/". Defaults to GSC_SITE_URL from .env if omitted.`,
  );

function resolveSiteUrl(siteUrl?: string): string {
  const resolved = siteUrl ?? config.gscSiteUrl;
  if (!resolved) {
    throw new Error(
      "No siteUrl provided and GSC_SITE_URL is not set in .env",
    );
  }
  return resolved;
}

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

export function registerSearchConsoleTools(server: McpServer) {
  server.registerTool(
    "gsc_list_sites",
    {
      title: "List Search Console sites",
      description: "List all Search Console properties the authorized account can access.",
      inputSchema: {},
    },
    async () => {
      const { webmasters } = clients();
      const { data } = await webmasters.sites.list();
      return json(data);
    },
  );

  server.registerTool(
    "gsc_get_site",
    {
      title: "Get a Search Console site",
      description: "Get one Search Console property and the authorized account's permission level on it.",
      inputSchema: { siteUrl: siteUrlSchema },
    },
    async ({ siteUrl }) => {
      const { webmasters } = clients();
      const { data } = await webmasters.sites.get({ siteUrl: resolveSiteUrl(siteUrl) });
      return json(data);
    },
  );

  server.registerTool(
    "gsc_search_analytics_query",
    {
      title: "Query Search Console performance data",
      description:
        "Query clicks/impressions/CTR/position from Search Console's Search Analytics, optionally broken down by query, page, country, device, date, or search appearance, and filtered (e.g. queries containing a word, pages under a path). Page through large result sets with startRow.",
      inputSchema: {
        siteUrl: siteUrlSchema,
        startDate: z.string().describe("YYYY-MM-DD"),
        endDate: z.string().describe("YYYY-MM-DD"),
        dimensions: z
          .array(z.enum(["query", "page", "country", "device", "date", "searchAppearance"]))
          .optional()
          .describe("Fields to break the results down by."),
        filters: z
          .array(
            z.object({
              dimension: z.enum(["query", "page", "country", "device", "searchAppearance"]),
              operator: z
                .enum(["equals", "notEquals", "contains", "notContains", "includingRegex", "excludingRegex"])
                .optional()
                .default("equals"),
              expression: z
                .string()
                .describe(
                  'Value to match. country uses 3-letter ISO codes (e.g. "usa"); device is DESKTOP, MOBILE or TABLET; regex uses RE2 syntax.',
                ),
            }),
          )
          .optional()
          .describe("Filters, all of which must match (AND)."),
        rowLimit: z.number().int().min(1).max(25000).optional().default(1000),
        startRow: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Zero-based row offset, for paging past rowLimit."),
        searchType: z
          .enum(["web", "image", "video", "news", "discover", "googleNews"])
          .optional()
          .default("web"),
        dataState: z
          .enum(["final", "all"])
          .optional()
          .describe('"all" includes fresh, not-yet-finalized data from the last 1-2 days. Defaults to "final".'),
        aggregationType: z
          .enum(["auto", "byPage", "byProperty"])
          .optional()
          .describe("How to aggregate results. Defaults to auto."),
      },
    },
    async ({
      siteUrl,
      startDate,
      endDate,
      dimensions,
      filters,
      rowLimit,
      startRow,
      searchType,
      dataState,
      aggregationType,
    }) => {
      const { webmasters } = clients();
      const { data } = await webmasters.searchanalytics.query({
        siteUrl: resolveSiteUrl(siteUrl),
        requestBody: {
          startDate,
          endDate,
          dimensions,
          rowLimit,
          startRow,
          searchType,
          dataState,
          aggregationType,
          dimensionFilterGroups: filters?.length ? [{ groupType: "and", filters }] : undefined,
        },
      });
      return json(data);
    },
  );

  server.registerTool(
    "gsc_list_sitemaps",
    {
      title: "List submitted sitemaps",
      description: "List sitemaps submitted for a Search Console property, with their status.",
      inputSchema: { siteUrl: siteUrlSchema },
    },
    async ({ siteUrl }) => {
      const { searchconsole } = clients();
      const { data } = await searchconsole.sitemaps.list({
        siteUrl: resolveSiteUrl(siteUrl),
      });
      return json(data);
    },
  );

  server.registerTool(
    "gsc_inspect_url",
    {
      title: "Inspect a URL's indexing status",
      description:
        "Run the URL Inspection tool against a live URL to see its current Google index status, coverage, and mobile usability.",
      inputSchema: {
        inspectionUrl: z.string().describe("The exact URL to inspect."),
        siteUrl: siteUrlSchema,
      },
    },
    async ({ inspectionUrl, siteUrl }) => {
      const { searchconsole } = clients();
      const { data } = await searchconsole.urlInspection.index.inspect({
        requestBody: { inspectionUrl, siteUrl: resolveSiteUrl(siteUrl) },
      });
      return json(data);
    },
  );
}
