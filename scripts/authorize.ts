/**
 * One-time setup: run `npm run authorize`, sign in with the Google account
 * that owns/manages the GSC property, GA4 property, and GBP location, then
 * grant the requested scopes. The resulting refresh token is cached to
 * TOKEN_PATH so the MCP server itself never needs a browser.
 */
import { createServer } from "node:http";
import { exec } from "node:child_process";
import { randomBytes } from "node:crypto";
import { config } from "../src/config.js";
import { createOAuth2Client, persistToken } from "../src/auth.js";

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
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");

  if (url.searchParams.get("state") !== state) {
    res.writeHead(400, { "Content-Type": "text/plain" }).end("Invalid state");
    console.error("Ignored /oauth2callback request with a missing or incorrect state parameter.");
    return;
  }

  if (error) {
    res.writeHead(400, { "Content-Type": "text/plain" }).end(`Auth error: ${error}`);
    console.error(`Authorization failed: ${error}`);
    server.close();
    process.exit(1);
  }

  if (!code) {
    res.writeHead(400, { "Content-Type": "text/plain" }).end("Missing code");
    return;
  }

  try {
    const { tokens } = await client.getToken(code);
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
  const opener =
    process.platform === "win32"
      ? `start "" "${authUrl}"`
      : process.platform === "darwin"
        ? `open "${authUrl}"`
        : `xdg-open "${authUrl}"`;
  exec(opener);
});
