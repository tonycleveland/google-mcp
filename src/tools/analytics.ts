import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAuthClient } from "../auth.js";
import { config } from "../config.js";

function clients() {
  const auth = getAuthClient();
  return {
    data: google.analyticsdata({ version: "v1beta", auth }),
    admin: google.analyticsadmin({ version: "v1beta", auth }),
  };
}

const propertyIdSchema = z
  .string()
  .optional()
  .describe("Numeric GA4 property ID. Defaults to GA4_PROPERTY_ID from .env if omitted.");

function resolvePropertyName(propertyId?: string): string {
  const resolved = propertyId ?? config.ga4PropertyId;
  if (!resolved) {
    throw new Error("No propertyId provided and GA4_PROPERTY_ID is not set in .env");
  }
  return `properties/${resolved.replace(/^properties\//, "")}`;
}

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const dimensionOrMetric = z.string().describe('e.g. "city", "sessionDefaultChannelGroup", "activeUsers", "sessions"');

export function registerAnalyticsTools(server: McpServer) {
  server.registerTool(
    "ga4_list_account_summaries",
    {
      title: "List GA4 accounts and properties",
      description: "List every Analytics account and GA4 property the authorized account can access, with their IDs.",
      inputSchema: {},
    },
    async () => {
      const { admin } = clients();
      const { data } = await admin.accountSummaries.list();
      return json(data);
    },
  );

  server.registerTool(
    "ga4_run_report",
    {
      title: "Run a GA4 report",
      description:
        "Run a standard GA4 report over a date range with arbitrary dimensions and metrics (e.g. sessions by channel, users by city, conversions by landing page).",
      inputSchema: {
        propertyId: propertyIdSchema,
        startDate: z.string().describe('YYYY-MM-DD, or a relative value like "7daysAgo", "yesterday", "today".'),
        endDate: z.string().describe('YYYY-MM-DD, or a relative value like "7daysAgo", "yesterday", "today".'),
        dimensions: z.array(dimensionOrMetric).optional().default([]),
        metrics: z.array(dimensionOrMetric).describe("At least one GA4 metric name."),
        limit: z.number().int().min(1).max(100000).optional().default(10000),
      },
    },
    async ({ propertyId, startDate, endDate, dimensions, metrics, limit }) => {
      const { data } = await clients().data.properties.runReport({
        property: resolvePropertyName(propertyId),
        requestBody: {
          dateRanges: [{ startDate, endDate }],
          dimensions: dimensions.map((name) => ({ name })),
          metrics: metrics.map((name) => ({ name })),
          limit: String(limit),
        },
      });
      return json(data);
    },
  );

  server.registerTool(
    "ga4_run_realtime_report",
    {
      title: "Run a GA4 realtime report",
      description: "Run a GA4 realtime report, showing activity from roughly the last 30 minutes.",
      inputSchema: {
        propertyId: propertyIdSchema,
        dimensions: z.array(dimensionOrMetric).optional().default([]),
        metrics: z.array(dimensionOrMetric).describe("At least one GA4 metric name."),
      },
    },
    async ({ propertyId, dimensions, metrics }) => {
      const { data } = await clients().data.properties.runRealtimeReport({
        property: resolvePropertyName(propertyId),
        requestBody: {
          dimensions: dimensions.map((name) => ({ name })),
          metrics: metrics.map((name) => ({ name })),
        },
      });
      return json(data);
    },
  );
}
