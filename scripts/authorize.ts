/**
 * One-time setup: run `npm run authorize`, sign in with the Google account
 * that owns/manages the GSC property, GA4 property, and GBP location, then
 * grant the requested scopes. The resulting refresh token is cached to
 * TOKEN_PATH so the MCP server itself never needs a browser.
 */
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { config } from "../src/config.js";
import { createOAuth2Client, persistToken } from "../src/auth.js";

const CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;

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

// Returns an argv to spawn directly (never a shell string), so the URL can't be
// interpreted by a shell even though it's attacker-influenced in principle.
export function openerSpec(platform: NodeJS.Platform, url: string): { command: string; args: string[] } {
  if (platform === "win32") return { command: "cmd.exe", args: ["/c", "start", "", url] };
  if (platform === "darwin") return { command: "open", args: [url] };
  return { command: "xdg-open", args: [url] };
}

async function main() {
  const client = createOAuth2Client();

  // Bound to the one server instance below and checked on the callback so a
  // request from another process/device can't complete this authorization.
  const state = randomBytes(16).toString("hex");

  // PKCE: binds the authorization code to this run, so a code intercepted in
  // transit (e.g. from local logs or browser history) can't be redeemed by
  // itself - redeeming it also requires codeVerifier, which never leaves this
  // process until the exchange below.
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();

  const authUrl = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: config.scopes,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  } as Parameters<typeof client.generateAuthUrl>[0]);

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
        clearTimeout(timeout);
        server.close();
        process.exit(1);
      }
      res.writeHead(400, { "Content-Type": "text/plain" }).end("Missing code");
      return;
    }

    try {
      const { tokens } = await client.getToken({ code: result.code, codeVerifier });
      persistToken(tokens);
      res
        .writeHead(200, { "Content-Type": "text/plain" })
        .end("Authorized. You can close this tab and return to the terminal.");
      console.log(`Saved token to ${config.tokenPath}`);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "text/plain" }).end("Token exchange failed");
      console.error(err);
    } finally {
      clearTimeout(timeout);
      server.close();
      process.exit(0);
    }
  });

  // Give up if nobody completes the flow, rather than leaving a local listener
  // (and the open browser tab/auth code) around indefinitely.
  const timeout = setTimeout(() => {
    console.error(`No authorization received within ${CALLBACK_TIMEOUT_MS / 60000} minutes; exiting.`);
    server.close();
    process.exit(1);
  }, CALLBACK_TIMEOUT_MS);

  server.listen(port, "127.0.0.1", () => {
    console.log("Opening browser for Google sign-in...");
    console.log(authUrl);
    const { command, args } = openerSpec(process.platform, authUrl);
    execFile(command, args, (err) => {
      if (err) console.error("Could not open a browser automatically; open the URL above manually.");
    });
  });
}

// Only run the interactive flow when this file is executed directly (`npm
// run authorize`), not when its pure helpers above are imported by tests.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
