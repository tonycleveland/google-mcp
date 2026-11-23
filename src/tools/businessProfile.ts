import { google } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAuthClient } from "../auth.js";
import { config } from "../config.js";

function clients() {
  const auth = getAuthClient();
  return {
    accountMgmt: google.mybusinessaccountmanagement({ version: "v1", auth }),
    businessInfo: google.mybusinessbusinessinformation({ version: "v1", auth }),
    performance: google.businessprofileperformance({ version: "v1", auth }),
    auth,
  };
}

const locationNameSchema = z
  .string()
  .optional()
  .describe(
    'Resource name "accounts/{accountId}/locations/{locationId}". Defaults to GBP_LOCATION_NAME from .env if omitted.',
  );

function resolveLocationName(locationName?: string): string {
  const resolved = locationName ?? config.gbpLocationName;
  if (!resolved) {
    throw new Error("No locationName provided and GBP_LOCATION_NAME is not set in .env");
  }
  return resolved;
}

// The v1 Business Information and Performance APIs address a location as
// "locations/{id}"; only the legacy v4 API (reviews) and the account-scoped
// list endpoint use "accounts/{accountId}/locations/{id}".
function bareLocationName(locationName: string): string {
  return locationName.replace(/^accounts\/[^/]+\//, "");
}

function accountNameFromLocation(locationName: string): string {
  const match = locationName.match(/^accounts\/[^/]+/);
  if (!match) {
    throw new Error(`Could not derive account name from "${locationName}"`);
  }
  return match[0];
}

// Reviews, posts and media exist only in the legacy My Business API v4, which
// has no typed client in googleapis, so call it through the shared OAuth client.
async function v4Get(path: string, params: Record<string, unknown>) {
  const { auth } = clients();
  const defined = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));
  const { data } = await auth.request({
    url: `https://mybusiness.googleapis.com/v4/${path}`,
    params: Object.keys(defined).length ? defined : undefined,
  });
  return data;
}

const pageTokenSchema = z
  .string()
  .optional()
  .describe("nextPageToken from a previous call, to fetch the next page.");

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

export function registerBusinessProfileTools(server: McpServer) {
  server.registerTool(
    "gbp_list_accounts",
    {
      title: "List Business Profile accounts",
      description: "List the Business Profile accounts the authorized Google account can access.",
      inputSchema: {},
    },
    async () => {
      const { accountMgmt } = clients();
      const { data } = await accountMgmt.accounts.list();
      return json(data);
    },
  );

  server.registerTool(
    "gbp_list_locations",
    {
      title: "List locations in a Business Profile account",
      description: "List every business location under a Business Profile account.",
      inputSchema: {
        accountName: z
          .string()
          .optional()
          .describe(
            'Resource name "accounts/{accountId}". Defaults to the account derived from GBP_LOCATION_NAME if omitted.',
          ),
      },
    },
    async ({ accountName }) => {
      const { businessInfo } = clients();
      const parent = accountName ?? accountNameFromLocation(resolveLocationName());
      const { data } = await businessInfo.accounts.locations.list({
        parent,
        readMask: "name,title,storefrontAddress,phoneNumbers,websiteUri,metadata",
      });
      return json(data);
    },
  );

  server.registerTool(
    "gbp_get_location",
    {
      title: "Get Business Profile location details",
      description: "Get full details (name, address, phone, hours, categories, etc.) for one business location.",
      inputSchema: { locationName: locationNameSchema },
    },
    async ({ locationName }) => {
      const { businessInfo } = clients();
      const { data } = await businessInfo.locations.get({
        name: bareLocationName(resolveLocationName(locationName)),
        readMask:
          "name,title,storefrontAddress,phoneNumbers,websiteUri,regularHours,specialHours,categories,profile,metadata,openInfo,serviceArea,serviceItems",
      });
      return json(data);
    },
  );

  server.registerTool(
    "gbp_get_performance_metrics",
    {
      title: "Get Business Profile performance metrics",
      description:
        "Get daily performance metrics (e.g. views, search impressions, calls, website clicks, direction requests) for a location over a date range.",
      inputSchema: {
        locationName: locationNameSchema,
        dailyMetric: z
          .enum([
            "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
            "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
            "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
            "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
            "BUSINESS_CONVERSATIONS",
            "BUSINESS_DIRECTION_REQUESTS",
            "CALL_CLICKS",
            "WEBSITE_CLICKS",
            "BUSINESS_BOOKINGS",
            "BUSINESS_FOOD_ORDERS",
            "BUSINESS_FOOD_MENU_CLICKS",
          ])
          .describe("Which metric to fetch."),
        startDate: z.string().describe("YYYY-MM-DD"),
        endDate: z.string().describe("YYYY-MM-DD"),
      },
    },
    async ({ locationName, dailyMetric, startDate, endDate }) => {
      const { performance } = clients();
      const [sy, sm, sd] = startDate.split("-").map(Number);
      const [ey, em, ed] = endDate.split("-").map(Number);
      const name = bareLocationName(resolveLocationName(locationName));
      const { data } = await performance.locations.getDailyMetricsTimeSeries({
        name,
        dailyMetric,
        "dailyRange.startDate.year": sy,
        "dailyRange.startDate.month": sm,
        "dailyRange.startDate.day": sd,
        "dailyRange.endDate.year": ey,
        "dailyRange.endDate.month": em,
        "dailyRange.endDate.day": ed,
      });
      return json(data);
    },
  );

  server.registerTool(
    "gbp_list_reviews",
    {
      title: "List reviews for a location",
      description:
        "List customer reviews (rating, comment, reviewer, reply) for a business location. Uses the legacy My Business API v4 review endpoint via a raw authorized request, since it isn't in newer typed Business Profile APIs.",
      inputSchema: {
        locationName: locationNameSchema,
        pageSize: z.number().int().min(1).max(50).optional(),
        pageToken: pageTokenSchema,
      },
    },
    async ({ locationName, pageSize, pageToken }) =>
      json(await v4Get(`${resolveLocationName(locationName)}/reviews`, { pageSize, pageToken })),
  );

  server.registerTool(
    "gbp_list_posts",
    {
      title: "List posts for a location",
      description:
        "List the location's Google Business Profile posts (updates, offers, events): summary, call-to-action, media, state, create/update times and search URL. Uses the legacy My Business API v4.",
      inputSchema: {
        locationName: locationNameSchema,
        pageSize: z.number().int().min(1).max(100).optional(),
        pageToken: pageTokenSchema,
      },
    },
    async ({ locationName, pageSize, pageToken }) =>
      json(await v4Get(`${resolveLocationName(locationName)}/localPosts`, { pageSize, pageToken })),
  );

  server.registerTool(
    "gbp_list_media",
    {
      title: "List photos and videos for a location",
      description:
        "List photos and videos on the location. source \"owner\" (default) returns media the business uploaded, with category (COVER, PROFILE, EXTERIOR, AT_WORK, TEAMS, ...), dimensions, create time, view count and URLs. source \"customer\" returns media uploaded by customers. Uses the legacy My Business API v4.",
      inputSchema: {
        locationName: locationNameSchema,
        source: z.enum(["owner", "customer"]).optional().describe('Whose media to list. Defaults to "owner".'),
        pageSize: z.number().int().min(1).max(2500).optional(),
        pageToken: pageTokenSchema,
      },
    },
    async ({ locationName, source, pageSize, pageToken }) => {
      const suffix = source === "customer" ? "media/customers" : "media";
      return json(await v4Get(`${resolveLocationName(locationName)}/${suffix}`, { pageSize, pageToken }));
    },
  );
}
