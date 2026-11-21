import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAuthClient } from "../auth.js";
import { config } from "../config.js";

function clients() {
  const auth = getAuthClient();
  return {
    webmasters: google.webmasters({ version: "v3", auth }),
    searchconsole: google.searchconsole({ version: "v1", auth }),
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
    "gsc_search_analytics_query",
    {
      title: "Query Search Console performance data",
      description:
        "Query clicks/impressions/CTR/position from Search Console's Search Analytics, optionally broken down by query, page, country, device, or date.",
      inputSchema: {
        siteUrl: siteUrlSchema,
        startDate: z.string().describe("YYYY-MM-DD"),
        endDate: z.string().describe("YYYY-MM-DD"),
        dimensions: z
          .array(z.enum(["query", "page", "country", "device", "date", "searchAppearance"]))
          .optional()
          .describe("Fields to break the results down by."),
        rowLimit: z.number().int().min(1).max(25000).optional().default(1000),
        searchType: z
          .enum(["web", "image", "video", "news", "discover", "googleNews"])
          .optional()
          .default("web"),
      },
    },
    async ({ siteUrl, startDate, endDate, dimensions, rowLimit, searchType }) => {
      const { webmasters } = clients();
      const { data } = await webmasters.searchanalytics.query({
        siteUrl: resolveSiteUrl(siteUrl),
        requestBody: { startDate, endDate, dimensions, rowLimit, searchType },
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
