import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { google } from "googleapis";
import { config } from "./config.js";

// Typed off googleapis' own `google.auth.OAuth2` rather than importing the
// google-auth-library package directly: googleapis bundles its own nested
// copy of that package, and a separately installed copy is a structurally
// different (and TS-incompatible) class even at the same version.
export type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;
type Credentials = Parameters<OAuth2Client["setCredentials"]>[0];

let cachedClient: OAuth2Client | undefined;

// Constructed via googleapis' own `google.auth.OAuth2` (rather than importing
// the google-auth-library package directly) so the resulting client's type
// matches exactly what every googleapis service client expects as `auth`.
export function createOAuth2Client(): OAuth2Client {
  return new google.auth.OAuth2(
    config.clientId,
    config.clientSecret,
    config.redirectUri,
  );
}

function loadTokenFromDisk(): Credentials {
  if (!existsSync(config.tokenPath)) {
    throw new Error(
      `No cached token at ${config.tokenPath}. Run "npm run authorize" first.`,
    );
  }
  return JSON.parse(readFileSync(config.tokenPath, "utf-8"));
}

// mode only applies when the file is newly created, so chmod explicitly too
// in case an existing token.json was left with looser permissions.
function persistToken(tokens: Credentials): void {
  writeFileSync(config.tokenPath, JSON.stringify(tokens, null, 2), { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(config.tokenPath, 0o600);
  } catch {
    // Best effort - e.g. not supported on this filesystem.
  }
}

/** Returns a single shared, auto-refreshing OAuth2 client for all Google API calls. */
export function getAuthClient(): OAuth2Client {
  if (cachedClient) return cachedClient;

  const client = createOAuth2Client();
  client.setCredentials(loadTokenFromDisk());

  // google-auth-library calls this whenever it silently refreshes the access token.
  client.on("tokens", (tokens) => {
    const merged = { ...client.credentials, ...tokens };
    persistToken(merged);
  });

  cachedClient = client;
  return client;
}

export { persistToken };
