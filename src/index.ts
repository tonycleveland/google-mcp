import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { config } from "./config.js";
import { installErrorHandling } from "./errors.js";
import { registerSearchConsoleTools } from "./tools/searchConsole.js";
import { registerAnalyticsTools } from "./tools/analytics.js";
import { registerBusinessProfileTools } from "./tools/businessProfile.js";

const server = new McpServer({ name: "google-mcp", version: "0.1.0" });

installErrorHandling(server);
registerSearchConsoleTools(server);
registerAnalyticsTools(server);
// Opt-in: see the enableBusinessProfile comment in config.ts.
if (config.enableBusinessProfile) registerBusinessProfileTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
