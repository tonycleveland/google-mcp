import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const REAUTHORIZE =
  'Run "npm run authorize" in the google-mcp directory to mint a new token. ' +
  "If this keeps happening about a week after each authorize, the OAuth consent screen " +
  "is still in Testing mode, which expires refresh tokens after 7 days (see README section 4).";

interface GoogleErrorShape {
  message?: string;
  code?: number | string;
  status?: number;
  response?: {
    status?: number;
    data?: unknown;
  };
}

interface GoogleApiErrorBody {
  error?:
    | string
    | {
        code?: number;
        message?: string;
        status?: string;
        details?: Array<{ reason?: string; metadata?: Record<string, string> }>;
      };
  error_description?: string;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

/** Turns a thrown error (usually a GaxiosError from googleapis) into an actionable message. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error) && !asObject(err)) return String(err);

  const e = err as GoogleErrorShape;
  const message = e.message ?? String(err);
  const body = asObject(e.response?.data) as GoogleApiErrorBody | undefined;
  const status =
    e.response?.status ?? e.status ?? (typeof e.code === "number" ? e.code : undefined);

  // OAuth token endpoint failures: { error: "invalid_grant", error_description: "..." }
  const oauthError = typeof body?.error === "string" ? body.error : undefined;
  if (oauthError === "invalid_grant" || /invalid_grant/.test(message)) {
    return `Google rejected the cached refresh token (invalid_grant: it expired or was revoked). ${REAUTHORIZE}`;
  }
  if (oauthError === "invalid_client" || /invalid_client/.test(message)) {
    return "Google rejected the OAuth client ID/secret (invalid_client). Check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env match the Desktop app client in Cloud Console.";
  }
  if (/No cached token at/.test(message)) {
    return message;
  }

  const apiError = asObject(body?.error) as Exclude<GoogleApiErrorBody["error"], string>;
  const apiMessage = apiError?.message ?? message;
  const reason = apiError?.details?.find((d) => d.reason)?.reason;
  const prefix = status ? `Google API error ${status}${apiError?.status ? ` ${apiError.status}` : ""}: ` : "";

  if (reason === "SERVICE_DISABLED" || /has not been used in project|is disabled/.test(apiMessage)) {
    return `${prefix}${apiMessage}\nEnable this API in the Google Cloud project (APIs & Services → Library), wait a few minutes, then retry.`;
  }
  if (status === 401) {
    return `${prefix}${apiMessage}\nThe access token was not accepted. ${REAUTHORIZE}`;
  }
  if (status === 403 && /insufficient.*scope/i.test(apiMessage)) {
    return `${prefix}${apiMessage}\nThe cached token is missing a required scope. ${REAUTHORIZE}`;
  }
  if (status === 403) {
    return `${prefix}${apiMessage}\nThe authorized Google account doesn't have access to this resource, or (for gbp_* tools) Business Profile API access hasn't been approved for the Cloud project.`;
  }
  if (status === 404) {
    return `${prefix}${apiMessage}\nCheck the ID/URL passed (or the default in .env). For gbp_list_reviews/posts/media, a 404 may mean Google has sunset that legacy v4 endpoint.`;
  }
  if (status === 429) {
    return `${prefix}${apiMessage}\nQuota or rate limit hit. Wait and retry, or request more quota in Cloud Console.`;
  }
  return `${prefix}${apiMessage}`;
}

export function errorResult(err: unknown) {
  return {
    content: [{ type: "text" as const, text: describeError(err) }],
    isError: true,
  };
}

/**
 * Wraps every tool registered on `server` afterwards so a thrown error becomes an
 * MCP error result with an actionable message, instead of a raw Gaxios dump.
 */
export function installErrorHandling(server: McpServer): void {
  const original = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  (server as any).registerTool = (name: string, toolConfig: unknown, cb: (...a: unknown[]) => unknown) =>
    original(name, toolConfig, async (...args: unknown[]) => {
      try {
        return await cb(...args);
      } catch (err) {
        console.error(`[google-mcp] ${name} failed:`, err);
        return errorResult(err);
      }
    });
}
