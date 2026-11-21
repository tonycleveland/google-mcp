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
};
