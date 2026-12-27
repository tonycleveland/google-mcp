import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAuthClient } from "../auth.js";
import { config } from "../config.js";

function clients() {
  const auth = getAuthClient();
  return {
    data: google.analyticsdata({ version: "v1beta", auth, rootUrl: config.testApiRootUrl }),
    admin: google.analyticsadmin({ version: "v1beta", auth, rootUrl: config.testApiRootUrl }),
    adminAlpha: google.analyticsadmin({ version: "v1alpha", auth, rootUrl: config.testApiRootUrl }),
    auth,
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
  // Spliced directly into a URL in ga4_run_funnel_report below, so enforce
  // the numeric shape rather than passing an arbitrary string through.
  const id = resolved.replace(/^properties\//, "");
  if (!/^\d+$/.test(id)) {
    throw new Error(`propertyId must be numeric, got "${resolved}"`);
  }
  return `properties/${id}`;
}

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const dimensionOrMetric = z.string().describe('e.g. "city", "sessionDefaultChannelGroup", "activeUsers", "sessions"');

const filterExpressionSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .describe(
    'A GA4 FilterExpression object, passed through as-is. Example: {"filter":{"fieldName":"sessionDefaultChannelGroup","stringFilter":{"value":"Organic Search"}}}. Combine with {"andGroup":{"expressions":[...]}}, {"orGroup":...} or {"notExpression":...}. Numeric: {"filter":{"fieldName":"sessions","numericFilter":{"operation":"GREATER_THAN","value":{"int64Value":"10"}}}}.',
  );

const dateRangeSchema = z.object({
  startDate: z.string().describe('YYYY-MM-DD, or a relative value like "28daysAgo", "yesterday", "today".'),
  endDate: z.string().describe('YYYY-MM-DD, or a relative value like "28daysAgo", "yesterday", "today".'),
  name: z.string().optional().describe('Label for this range in the output (e.g. "current", "previous").'),
});

const orderBySchema = z.object({
  field: z.string().describe("Dimension or metric name to sort by."),
  type: z.enum(["metric", "dimension"]).optional().default("metric"),
  desc: z.boolean().optional().default(true),
});

type OrderBy = z.infer<typeof orderBySchema>;

function buildOrderBys(orderBys?: OrderBy[]) {
  return orderBys?.map((o) =>
    o.type === "dimension"
      ? { desc: o.desc, dimension: { dimensionName: o.field } }
      : { desc: o.desc, metric: { metricName: o.field } },
  );
}

const reportShape = {
  startDate: z
    .string()
    .optional()
    .describe('YYYY-MM-DD or relative ("7daysAgo"). Ignored if dateRanges is given.'),
  endDate: z
    .string()
    .optional()
    .describe('YYYY-MM-DD or relative ("yesterday", "today"). Ignored if dateRanges is given.'),
  dateRanges: z
    .array(dateRangeSchema)
    .min(1)
    .max(4)
    .optional()
    .describe("Up to 4 date ranges, e.g. this period vs. the previous one. Adds a dateRange dimension to the output."),
  dimensions: z.array(dimensionOrMetric).optional().default([]),
  metrics: z.array(dimensionOrMetric).describe("At least one GA4 metric name."),
  dimensionFilter: filterExpressionSchema,
  metricFilter: filterExpressionSchema,
  orderBys: z.array(orderBySchema).optional().describe("Sort order, applied in sequence."),
  limit: z.number().int().min(1).max(250000).optional().default(10000),
  offset: z.number().int().min(0).optional().describe("Row offset, for paging."),
  keepEmptyRows: z.boolean().optional().describe("Include rows where every metric is 0."),
};

const reportSchema = z.object(reportShape);
type ReportInput = z.infer<typeof reportSchema>;

function buildReportRequest(r: ReportInput) {
  let dateRanges = r.dateRanges;
  if (!dateRanges) {
    if (!r.startDate || !r.endDate) throw new Error("Provide startDate and endDate, or dateRanges.");
    dateRanges = [{ startDate: r.startDate, endDate: r.endDate }];
  }
  return {
    dateRanges,
    dimensions: (r.dimensions ?? []).map((name) => ({ name })),
    metrics: r.metrics.map((name) => ({ name })),
    dimensionFilter: r.dimensionFilter,
    metricFilter: r.metricFilter,
    orderBys: buildOrderBys(r.orderBys),
    limit: String(r.limit ?? 10000),
    offset: r.offset !== undefined ? String(r.offset) : undefined,
    keepEmptyRows: r.keepEmptyRows,
  };
}

// audiences, bigQueryLinks and searchAds360Links exist only in Admin API v1alpha.
const ADMIN_BETA_RESOURCES = ["dataStreams", "keyEvents", "customDimensions", "customMetrics", "googleAdsLinks", "firebaseLinks"] as const;
const ADMIN_ALPHA_RESOURCES = ["audiences", "bigQueryLinks", "searchAds360Links"] as const;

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
        "Run a standard GA4 report with arbitrary dimensions and metrics (e.g. sessions by channel, users by city, key events by landing page). Supports filters, sorting, paging, and up to 4 date ranges for period-over-period comparison. Use ga4_get_metadata to find valid field names.",
      inputSchema: { propertyId: propertyIdSchema, ...reportShape },
    },
    async ({ propertyId, ...report }) => {
      const { data } = await clients().data.properties.runReport({
        property: resolvePropertyName(propertyId),
        requestBody: buildReportRequest(report),
      });
      return json(data);
    },
  );

  server.registerTool(
    "ga4_batch_run_reports",
    {
      title: "Run several GA4 reports at once",
      description:
        "Run up to 5 GA4 reports in a single request against the same property. Each report takes the same fields as ga4_run_report.",
      inputSchema: {
        propertyId: propertyIdSchema,
        reports: z.array(reportSchema).min(1).max(5),
      },
    },
    async ({ propertyId, reports }) => {
      const { data } = await clients().data.properties.batchRunReports({
        property: resolvePropertyName(propertyId),
        requestBody: { requests: reports.map(buildReportRequest) },
      });
      return json(data);
    },
  );

  server.registerTool(
    "ga4_run_pivot_report",
    {
      title: "Run a GA4 pivot report",
      description:
        "Run a GA4 pivot report, cross-tabulating dimensions (e.g. sessions by channel x device). Every dimension used in a pivot must also appear in dimensions.",
      inputSchema: {
        propertyId: propertyIdSchema,
        dateRanges: z.array(dateRangeSchema).min(1).max(4),
        dimensions: z.array(dimensionOrMetric).min(1),
        metrics: z.array(dimensionOrMetric).min(1),
        pivots: z
          .array(
            z.object({
              fieldNames: z.array(z.string()).min(1).describe("Dimension names forming this pivot axis."),
              limit: z.number().int().min(1).describe("Max unique combinations to return on this axis."),
              offset: z.number().int().min(0).optional(),
              orderBys: z.array(orderBySchema).optional(),
            }),
          )
          .min(1),
        dimensionFilter: filterExpressionSchema,
        metricFilter: filterExpressionSchema,
        keepEmptyRows: z.boolean().optional(),
      },
    },
    async ({ propertyId, dateRanges, dimensions, metrics, pivots, dimensionFilter, metricFilter, keepEmptyRows }) => {
      const { data } = await clients().data.properties.runPivotReport({
        property: resolvePropertyName(propertyId),
        requestBody: {
          dateRanges,
          dimensions: dimensions.map((name) => ({ name })),
          metrics: metrics.map((name) => ({ name })),
          dimensionFilter,
          metricFilter,
          keepEmptyRows,
          pivots: pivots.map((p) => ({
            fieldNames: p.fieldNames,
            limit: String(p.limit),
            offset: p.offset !== undefined ? String(p.offset) : undefined,
            orderBys: buildOrderBys(p.orderBys),
          })),
        },
      });
      return json(data);
    },
  );

  server.registerTool(
    "ga4_run_funnel_report",
    {
      title: "Run a GA4 funnel report",
      description:
        'Run a GA4 funnel report showing how many users complete each step in order (e.g. landing page -> contact page -> generate_lead). Each step\'s filterExpression is a GA4 FunnelFilterExpression, e.g. {"funnelEventFilter":{"eventName":"generate_lead"}} or {"funnelFieldFilter":{"fieldName":"pagePath","stringFilter":{"matchType":"BEGINS_WITH","value":"/contact"}}}. Uses the Data API v1alpha.',
      inputSchema: {
        propertyId: propertyIdSchema,
        dateRanges: z.array(dateRangeSchema).min(1).max(4),
        steps: z
          .array(
            z.object({
              name: z.string(),
              filterExpression: z.record(z.string(), z.unknown()),
              isDirectlyFollowedBy: z
                .boolean()
                .optional()
                .describe("Require this step to come immediately after the previous one."),
            }),
          )
          .min(1),
        isOpenFunnel: z.boolean().optional().describe("Allow users to enter at any step, not only the first."),
        breakdownDimension: z
          .string()
          .optional()
          .describe('Optional dimension to split each step by, e.g. "deviceCategory".'),
        funnelVisualizationType: z.enum(["STANDARD_FUNNEL", "TRENDED_FUNNEL"]).optional(),
      },
    },
    async ({ propertyId, dateRanges, steps, isOpenFunnel, breakdownDimension, funnelVisualizationType }) => {
      // runFunnelReport has no typed method in googleapis, so call it through the shared OAuth client.
      const { auth } = clients();
      const { data } = await auth.request({
        url: `${config.testApiRootUrl ?? "https://analyticsdata.googleapis.com"}/v1alpha/${resolvePropertyName(propertyId)}:runFunnelReport`,
        method: "POST",
        data: {
          dateRanges,
          funnel: { isOpenFunnel, steps },
          funnelBreakdown: breakdownDimension ? { breakdownDimension: { name: breakdownDimension } } : undefined,
          funnelVisualizationType,
        },
      });
      return json(data);
    },
  );

  server.registerTool(
    "ga4_get_metadata",
    {
      title: "List GA4 dimensions and metrics",
      description:
        "List every dimension and metric available on the property, including custom ones, with API names, descriptions and categories. Use this to find valid field names before running a report.",
      inputSchema: {
        propertyId: propertyIdSchema,
        search: z
          .string()
          .optional()
          .describe("Case-insensitive text matched against API name, UI name, or category, to keep the output short."),
      },
    },
    async ({ propertyId, search }) => {
      const { data } = await clients().data.properties.getMetadata({
        name: `${resolvePropertyName(propertyId)}/metadata`,
      });
      type Field = {
        apiName?: string | null;
        uiName?: string | null;
        category?: string | null;
        description?: string | null;
        customDefinition?: boolean | null;
      };
      const term = search?.toLowerCase();
      const pick = (fields: Field[] | undefined) =>
        (fields ?? [])
          .filter((f) => !term || [f.apiName, f.uiName, f.category].some((v) => v?.toLowerCase().includes(term)))
          .map((f) => ({
            apiName: f.apiName,
            uiName: f.uiName,
            category: f.category,
            description: f.description,
            ...(f.customDefinition ? { custom: true } : {}),
          }));
      return json({ dimensions: pick(data.dimensions), metrics: pick(data.metrics) });
    },
  );

  server.registerTool(
    "ga4_check_compatibility",
    {
      title: "Check GA4 dimension/metric compatibility",
      description:
        "Check whether a set of dimensions and metrics can be used together in one report, and list which fields are compatible with them.",
      inputSchema: {
        propertyId: propertyIdSchema,
        dimensions: z.array(dimensionOrMetric).optional().default([]),
        metrics: z.array(dimensionOrMetric).optional().default([]),
        compatibilityFilter: z.enum(["COMPATIBLE", "INCOMPATIBLE"]).optional(),
      },
    },
    async ({ propertyId, dimensions, metrics, compatibilityFilter }) => {
      const { data } = await clients().data.properties.checkCompatibility({
        property: resolvePropertyName(propertyId),
        requestBody: {
          dimensions: dimensions.map((name) => ({ name })),
          metrics: metrics.map((name) => ({ name })),
          compatibilityFilter,
        },
      });
      // Each entry repeats the field's full metadata; group bare API names by verdict so the output stays small.
      const group = (entries: { apiName?: string | null; compatibility?: string | null }[]) => {
        const out: Record<string, string[]> = {};
        for (const { apiName, compatibility } of entries) {
          (out[compatibility ?? "UNKNOWN"] ??= []).push(apiName ?? "?");
        }
        return out;
      };
      return json({
        dimensions: group(
          (data.dimensionCompatibilities ?? []).map((d) => ({
            apiName: d.dimensionMetadata?.apiName,
            compatibility: d.compatibility,
          })),
        ),
        metrics: group(
          (data.metricCompatibilities ?? []).map((m) => ({
            apiName: m.metricMetadata?.apiName,
            compatibility: m.compatibility,
          })),
        ),
      });
    },
  );

  server.registerTool(
    "ga4_get_property",
    {
      title: "Get GA4 property settings",
      description:
        "Get a GA4 property's settings: display name, time zone, currency, industry category, service level, and create time.",
      inputSchema: { propertyId: propertyIdSchema },
    },
    async ({ propertyId }) => {
      const { data } = await clients().admin.properties.get({ name: resolvePropertyName(propertyId) });
      return json(data);
    },
  );

  server.registerTool(
    "ga4_list_property_resources",
    {
      title: "List GA4 property configuration",
      description:
        "List one kind of configuration on a GA4 property: dataStreams (web/app streams and measurement IDs), keyEvents (events counted as conversions), customDimensions, customMetrics, audiences, googleAdsLinks, bigQueryLinks, searchAds360Links, or firebaseLinks.",
      inputSchema: {
        propertyId: propertyIdSchema,
        resource: z.enum([...ADMIN_BETA_RESOURCES, ...ADMIN_ALPHA_RESOURCES]),
        pageSize: z.number().int().min(1).max(200).optional(),
        pageToken: z.string().optional().describe("nextPageToken from a previous call."),
      },
    },
    async ({ propertyId, resource, pageSize, pageToken }) => {
      const { admin, adminAlpha } = clients();
      const params = { parent: resolvePropertyName(propertyId), pageSize, pageToken };
      const isAlpha = (ADMIN_ALPHA_RESOURCES as readonly string[]).includes(resource);
      const props = (isAlpha ? adminAlpha.properties : admin.properties) as unknown as Record<
        string,
        { list: (p: typeof params) => Promise<{ data: unknown }> }
      >;
      const { data } = await props[resource].list(params);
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
