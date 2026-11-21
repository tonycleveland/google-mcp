# google-mcp

A single, self-hosted MCP server that gives Claude read-only access to **Google Search Console**, **Google Analytics (GA4)**, and **Google Business Profile** for one business — instead of running three separate MCP servers.

Runs locally as a stdio MCP server (Node.js), launched directly by Claude Desktop/Code. "Self-hosted" means it lives on your machine; there's no public endpoint.

## Tools exposed

**Search Console**
- `gsc_list_sites`
- `gsc_search_analytics_query` — clicks/impressions/CTR/position by query, page, country, device, date
- `gsc_list_sitemaps`
- `gsc_inspect_url` — live indexing status for a URL

**Google Analytics (GA4)**
- `ga4_list_account_summaries`
- `ga4_run_report` — arbitrary dimensions/metrics over a date range
- `ga4_run_realtime_report`

**Google Business Profile**
- `gbp_list_accounts`
- `gbp_list_locations`
- `gbp_get_location` — address, phone, hours, categories
- `gbp_get_performance_metrics` — views, searches, calls, website clicks, direction requests
- `gbp_list_reviews` — rating, comment, reply (see caveat below)

All tools are read-only. `GSC_SITE_URL`, `GA4_PROPERTY_ID`, and `GBP_LOCATION_NAME` in `.env` are used as defaults so you don't have to pass an ID on every call, but every tool also accepts an explicit override.

## 1. Google Cloud Console setup (do this first — it's the slow part)

1. **Create a project**: https://console.cloud.google.com/projectcreate
2. **Enable APIs** (APIs & Services → Library) — enable all of these on that project:
   - Google Search Console API
   - Google Analytics Data API
   - Google Analytics Admin API
   - My Business Account Management API
   - My Business Business Information API
   - Business Profile Performance API
3. **Request Business Profile API access**: unlike the other APIs, GBP access isn't instant — Google gates it behind an approval form. Submit it at https://developers.google.com/my-business/content/prereqs#request-access and expect it to take anywhere from a day to a couple of weeks. GSC and GA4 tools will work immediately without this; GBP tools will 403 until it's approved.
4. **Configure the OAuth consent screen** (APIs & Services → OAuth consent screen):
   - User type: **External**
   - Keep it in **Testing** mode (avoids Google's verification review, which is only required for public apps) and add your own Google account under **Test users**.
5. **Create an OAuth client ID** (APIs & Services → Credentials → Create Credentials → OAuth client ID):
   - Application type: **Desktop app**
   - Copy the generated Client ID and Client Secret.

## 2. Local setup

```powershell
npm install
copy .env.example .env
```

Edit `.env`:
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — from step 1.5 above
- `GSC_SITE_URL` — your verified Search Console property, e.g. `https://example.com/`
- `GA4_PROPERTY_ID` — numeric GA4 property ID (find it in GA4 Admin → Property details, or run `ga4_list_account_summaries` once authorized)
- `GBP_LOCATION_NAME` — leave blank for now; run `gbp_list_accounts` then `gbp_list_locations` after authorizing to find it, then fill in the `accounts/{id}/locations/{id}` value

Then run the one-time authorization flow:

```powershell
npm run authorize
```

This opens your browser, has you sign in with the Google account that manages the GSC property / GA4 property / GBP location, and caches a refresh token to `token.json`. The MCP server itself never opens a browser — only this script does.

## 3. Build and wire into Claude

```powershell
npm run build
```

Add to your Claude Desktop config (`%APPDATA%\Claude\claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "google": {
      "command": "node",
      "args": ["C:\\Users\\tonyc\\Source\\google-mcp\\dist\\index.js"],
      "env": {
        "GOOGLE_CLIENT_ID": "...",
        "GOOGLE_CLIENT_SECRET": "...",
        "TOKEN_PATH": "C:\\Users\\tonyc\\Source\\google-mcp\\token.json",
        "GSC_SITE_URL": "https://example.com/",
        "GA4_PROPERTY_ID": "123456789",
        "GBP_LOCATION_NAME": "accounts/.../locations/..."
      }
    }
  }
}
```

(Env vars here are belt-and-suspenders since `.env` is also loaded via `dotenv` — useful if you ever run `dist/index.js` outside this project directory.)

Restart Claude Desktop. The `gsc_*`, `ga4_*`, and `gbp_*` tools should appear.

## Notes / known caveats

- **Token refresh** is automatic — `google-auth-library` silently refreshes the access token using the cached refresh token and `auth.ts` persists the new one back to `token.json`. You should only need to run `npm run authorize` again if you revoke access or the refresh token is invalidated.
- **`gbp_list_reviews`** uses the legacy My Business API v4 (`mybusiness.googleapis.com/v4/.../reviews`) via a raw authorized request, because review read/reply was never ported into the newer typed Business Profile APIs bundled in the `googleapis` npm package. Google has been deprecating parts of v4 over time — if this 404s/403s after you get GBP access approved, that endpoint may have been fully sunset by the time you read this; everything else in `gbp_*` uses the current, supported APIs.
- **Scopes**: GSC and GA4 use `.readonly` scopes. GBP has no readonly scope — `business.manage` is the only option Google offers, even though we only ever call read methods here. If you want to restrict this further later, Google Cloud's IAM-level restrictions don't apply to end-user OAuth scopes, so the only way to narrow it is to not add `business.manage` at all (and drop the `gbp_*` tools).
