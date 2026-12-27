import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  clientId: required("GOOGLE_CLIENT_ID"),
  clientSecret: required("GOOGLE_CLIENT_SECRET"),
  tokenPath: process.env.TOKEN_PATH ?? "./token.json",
  redirectUri: "http://localhost:53682/oauth2callback",
  scopes: [
    "https://www.googleapis.com/auth/webmasters.readonly",
    "https://www.googleapis.com/auth/analytics.readonly",
    "https://www.googleapis.com/auth/business.manage",
  ],
  gscSiteUrl: process.env.GSC_SITE_URL,
  ga4PropertyId: process.env.GA4_PROPERTY_ID,
  gbpLocationName: process.env.GBP_LOCATION_NAME,
  // Test-only hook: when set, every googleapis client and raw API request
  // this server makes is redirected here instead of Google's real hosts, so
  // tests can verify actual request shapes against a local mock server.
  // Never set this outside of tests.
  testApiRootUrl: process.env.GOOGLEAPIS_TEST_ROOT_URL,
};
