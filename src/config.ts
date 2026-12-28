import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

// business.manage is the only scope Google offers for Business Profile - there's
// no readonly variant, even though every gbp_* tool here only ever reads. Default
// new installs to leaving it (and the gbp_* tools) out entirely, so a compromised
// token can't manage the profile for users who only wanted GSC/GA4.
const enableBusinessProfile = process.env.ENABLE_BUSINESS_PROFILE === "true";

export const config = {
  clientId: required("GOOGLE_CLIENT_ID"),
  clientSecret: required("GOOGLE_CLIENT_SECRET"),
  tokenPath: process.env.TOKEN_PATH ?? "./token.json",
  redirectUri: "http://localhost:53682/oauth2callback",
  enableBusinessProfile,
  scopes: [
    "https://www.googleapis.com/auth/webmasters.readonly",
    "https://www.googleapis.com/auth/analytics.readonly",
    ...(enableBusinessProfile ? ["https://www.googleapis.com/auth/business.manage"] : []),
  ],
  gscSiteUrl: process.env.GSC_SITE_URL,
  ga4PropertyId: process.env.GA4_PROPERTY_ID,
  gbpLocationName: process.env.GBP_LOCATION_NAME,
  // Test-only hook: when set, every googleapis client and raw API request this
  // server makes is redirected here instead of Google's real hosts, so tests can
  // verify actual request shapes against a local mock server. Gated on NODE_ENV
  // so a GOOGLEAPIS_TEST_ROOT_URL left over in a real launch environment can't
  // silently redirect authenticated requests (and their bearer token) elsewhere -
  // no real MCP client sets NODE_ENV=test. Never set either of these outside tests.
  testApiRootUrl: process.env.NODE_ENV === "test" ? process.env.GOOGLEAPIS_TEST_ROOT_URL : undefined,
};
