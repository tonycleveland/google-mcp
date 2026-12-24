/**
 * One-time setup: run `npm run authorize`, sign in with the Google account
 * that owns/manages the GSC property, GA4 property, and GBP location, then
 * grant the requested scopes. The resulting refresh token is cached to
 * TOKEN_PATH so the MCP server itself never needs a browser.
 */
import { createServer } from "node:http";
import { exec } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { config } from "../src/config.js";
import { createOAuth2Client, persistToken } from "../src/auth.js";

export type CallbackResult =
  | { ok: true; code: string }
  | { ok: false; reason: "invalid_state" }
  | { ok: false; reason: "oauth_error"; error: string }
  | { ok: false; reason: "missing_code" };

/**
 * Pulls the authorization outcome out of the callback URL, rejecting it
 * outright if `state` doesn't match what we generated for this run - that's
 * the CSRF guard that stops another process/device from completing or
 * hijacking the authorization while the local server is listening.
 */
export function parseCallback(url: URL, expectedState: string): CallbackResult {
  if (url.searchParams.get("state") !== expectedState) {
    return { ok: false, reason: "invalid_state" };
  }
  const error = url.searchParams.get("error");
  if (error) {
    return { ok: false, reason: "oauth_error", error };
  }
  const code = url.searchParams.get("code");
  if (!code) {
    return { ok: false, reason: "missing_code" };
  }
  return { ok: true, code };
}

export function openerCommand(platform: NodeJS.Platform, url: string): string {
  return platform === "win32" ? `start "" "${url}"` : platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
}

async function main() {
  const client = createOAuth2Client();

  // Bound to the one server instance below and checked on the callback so a
  // request from another process/device can't complete this authorization.
  const state = randomBytes(16).toString("hex");

  const authUrl = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: config.scopes,
    state,
  });

  const port = Number(new URL(config.redirectUri).port);

  const server = createServer(async (req, res) => {
    if (!req.url?.startsWith("/oauth2callback")) {
      res.writeHead(404).end();
      return;
    }

    const url = new URL(req.url, config.redirectUri);
    const result = parseCallback(url, state);

    if (!result.ok) {
      if (result.reason === "invalid_state") {
        res.writeHead(400, { "Content-Type": "text/plain" }).end("Invalid state");
        console.error("Ignored /oauth2callback request with a missing or incorrect state parameter.");
        return;
      }
      if (result.reason === "oauth_error") {
        res.writeHead(400, { "Content-Type": "text/plain" }).end(`Auth error: ${result.error}`);
        console.error(`Authorization failed: ${result.error}`);
        server.close();
        process.exit(1);
      }
      res.writeHead(400, { "Content-Type": "text/plain" }).end("Missing code");
      return;
    }

    try {
      const { tokens } = await client.getToken(result.code);
      persistToken(tokens);
      res
        .writeHead(200, { "Content-Type": "text/plain" })
        .end("Authorized. You can close this tab and return to the terminal.");
      console.log(`Saved token to ${config.tokenPath}`);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "text/plain" }).end("Token exchange failed");
      console.error(err);
    } finally {
      server.close();
      process.exit(0);
    }
  });

  server.listen(port, "127.0.0.1", () => {
    console.log("Opening browser for Google sign-in...");
    console.log(authUrl);
    exec(openerCommand(process.platform, authUrl));
  });
}

// Only run the interactive flow when this file is executed directly (`npm
// run authorize`), not when its pure helpers above are imported by tests.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
