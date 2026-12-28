# google-mcp

A single, self-hosted [MCP](https://modelcontextprotocol.io) server that gives an MCP client (e.g. Claude Desktop or Claude Code) read-only access to **Google Search Console**, **Google Analytics (GA4)**, and **Google Business Profile** for one business — instead of running three separate MCP servers.

Runs locally as a stdio MCP server (Node.js), launched directly by the MCP client. "Self-hosted" means it runs on your own machine; there's no public endpoint and no third party ever sees your Google credentials or data.

All tools are **read-only** — nothing in this server can modify your Search Console, GA4, or Business Profile data.

## Tools exposed

**Search Console**
- `gsc_list_sites`
- `gsc_get_site` — permission level on a property
- `gsc_search_analytics_query` — clicks/impressions/CTR/position by query, page, country, device, date, search appearance; supports filters (e.g. queries containing a word, pages under a path), paging with `startRow`, and fresh data with `dataState: "all"`
- `gsc_list_sitemaps`
- `gsc_inspect_url` — live indexing status for a URL

**Google Analytics (GA4)**
- `ga4_list_account_summaries`
- `ga4_get_property` — time zone, currency, industry, service level
- `ga4_list_property_resources` — data streams, key events (conversions), custom dimensions/metrics, audiences, Google Ads / BigQuery / SA360 / Firebase links
- `ga4_get_metadata` — every valid dimension and metric (including custom ones), with optional text search
- `ga4_check_compatibility` — which dimensions and metrics can be combined
- `ga4_run_report` — arbitrary dimensions/metrics with filters, sorting, paging, and up to 4 date ranges for period-over-period comparison
- `ga4_batch_run_reports` — up to 5 reports in one call
- `ga4_run_pivot_report` — cross-tab dimensions (e.g. channel x device)
- `ga4_run_funnel_report` — step-by-step completion and drop-off (Data API v1alpha)
- `ga4_run_realtime_report`

**Google Business Profile** (opt-in, disabled by default — see note below)
- `gbp_list_accounts`
- `gbp_list_locations`
- `gbp_get_location` — address, phone, hours, categories
- `gbp_get_performance_metrics` — views, searches, calls, website clicks, direction requests; several metrics per call (all by default)
- `gbp_get_search_keywords` — the search terms that surfaced the listing, with monthly impressions
- `gbp_get_attributes` — attributes currently set on the listing
- `gbp_list_available_attributes` — every attribute the listing's category allows, to spot gaps
- `gbp_list_categories` — search the category list for primary/additional category ideas
- `gbp_list_reviews` — rating, comment, reply (see caveat below)
- `gbp_batch_get_reviews` — reviews across several locations in one account (see caveat below)
- `gbp_list_posts` — updates, offers, events: summary, call-to-action, state (LIVE/REJECTED), media (see caveat below)
- `gbp_list_media` — owner photos/videos with category and view count, or customer-uploaded media with `source: "customer"` (see caveat below)

`GSC_SITE_URL`, `GA4_PROPERTY_ID`, and `GBP_LOCATION_NAME` in `.env` are used as defaults so you don't have to pass an ID on every call, but every tool also accepts an explicit override.

Google has no readonly OAuth scope for Business Profile — `business.manage` is the only option, even though the `gbp_*` tools above only ever read. To keep that broad a grant out of the token unless you actually need it, the `gbp_*` tools and the `business.manage` scope are both left out unless you set `ENABLE_BUSINESS_PROFILE=true` in `.env` **before** running `npm run authorize` (so the scope you request matches the tools you get).

## Table of contents

1. [Google Cloud Console setup](#1-google-cloud-console-setup-do-this-first--its-the-slow-part)
2. [Local setup](#2-local-setup)
3. [Build and connect to an MCP client](#3-build-and-connect-to-an-mcp-client)
4. [Development](#4-development)
5. [Running in production](#5-running-in-production)
6. [Testing](#6-testing)
7. [Error handling](#7-error-handling)
8. [Security](#8-security)
9. [Known caveats](#9-known-caveats)
10. [Cross-platform compatibility](#10-cross-platform-compatibility)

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
   - Keep it in **Testing** mode for development (avoids Google's verification review, which is only required for public apps) and add your own Google account under **Test users**. See [Running in production](#5-running-in-production) for why you'll eventually want to publish this.
5. **Create an OAuth client ID** (APIs & Services → Credentials → Create Credentials → OAuth client ID):
   - Application type: **Desktop app**
   - Copy the generated Client ID and Client Secret.

## 2. Local setup

```bash
git clone https://github.com/tonycleveland/google-mcp.git
cd google-mcp
npm install
cp .env.example .env   # Windows PowerShell: copy .env.example .env
```

Edit `.env`:
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — from step 1.5 above
- `GSC_SITE_URL` — your verified Search Console property, e.g. `https://example.com/`
- `GA4_PROPERTY_ID` — numeric GA4 property ID (find it in GA4 Admin → Property details, or run `ga4_list_account_summaries` once authorized)
- `GBP_LOCATION_NAME` — leave blank for now; run `gbp_list_accounts` then `gbp_list_locations` after authorizing to find it, then fill in the `accounts/{id}/locations/{id}` value
- `ENABLE_BUSINESS_PROFILE` — leave `false` unless you need the `gbp_*` tools; set to `true` now, before authorizing, if you do (see the note under [Tools exposed](#tools-exposed))

Then run the one-time authorization flow:

```bash
npm run authorize
```

This opens your browser, has you sign in with the Google account that manages the GSC property / GA4 property / GBP location, and caches a refresh token to `token.json`. The MCP server itself never opens a browser — only this script does. It needs a graphical browser on the same machine; see [Running in production](#5-running-in-production) if you plan to run the server somewhere headless.

## 3. Build and connect to an MCP client

```bash
npm run build
```

This compiles to `dist/index.js`. Point your MCP client at that file, not `src/index.ts` — running the compiled output avoids requiring `tsx`/TypeScript at runtime and starts faster.

**Claude Desktop** — add to the config file for your OS:

| OS | Config path |
|---|---|
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

```json
{
  "mcpServers": {
    "google": {
      "command": "node",
      "args": ["/absolute/path/to/google-mcp/dist/index.js"],
      "env": {
        "GOOGLE_CLIENT_ID": "...",
        "GOOGLE_CLIENT_SECRET": "...",
        "TOKEN_PATH": "/absolute/path/to/google-mcp/token.json",
        "GSC_SITE_URL": "https://example.com/",
        "GA4_PROPERTY_ID": "123456789",
        "GBP_LOCATION_NAME": "accounts/.../locations/..."
      }
    }
  }
}
```

(Env vars here are belt-and-suspenders since `.env` is also loaded via `dotenv` — useful if you ever run `dist/index.js` outside this project directory.)

**Claude Code** — run from the project directory:

```bash
claude mcp add google -- node /absolute/path/to/google-mcp/dist/index.js
```

Restart the client. The `gsc_*` and `ga4_*` tools should appear (plus `gbp_*` if you set `ENABLE_BUSINESS_PROFILE=true`).

## 4. Development

```bash
npm run dev         # run src/index.ts directly via tsx, no build step
npm run typecheck   # tsc --noEmit
npm test            # see Testing below
```

GitHub Actions (`.github/workflows/ci.yml`) runs typecheck, build and tests on Windows, macOS, and Ubuntu (plus a dependency audit, once per run) on every push to `main` and on every pull request, with read-only, non-persisted checkout credentials and actions pinned to reviewed commit SHAs. Dependabot (`.github/dependabot.yml`) checks weekly for npm and GitHub Actions updates.

## 5. Running in production

This is a single-tenant, stdio-only server — "production" doesn't mean standing up a public endpoint, it means making the local setup durable enough that it doesn't silently break weeks later. There's no remote environment to deploy to; you harden the machine setup above and keep a stable, known-good copy for your MCP client to launch.

### Keep a separate dev and production checkout

If you actively develop against this server, don't point your MCP client at the checkout you edit day to day — an in-progress change (or a `git pull` mid-edit) shouldn't be able to break the server your client depends on. Keep two checkouts instead:

| Copy | Example path | Purpose |
|---|---|---|
| Dev | `~/src/google-mcp` | Where you edit and run `npm run dev` / `npm test`. Has its own `.env` and `token.json`. |
| Prod | `/opt/google-mcp` (or `C:\Apps\google-mcp` on Windows) | What your MCP client's config launches (`dist/index.js`). Changes only by pulling tested commits. |

To release a change, commit and push from dev, then in the production checkout run:

```bash
git pull
npm ci
npm test
npm run build
```

Then restart your MCP client so it respawns the server. Production only ever runs committed code, so `git log -1` in the production checkout shows exactly what's live.

### Secrets

- **Never commit OAuth credentials.** `.env` and `token.json` are gitignored, but the downloaded `client_secret_*.json` from Cloud Console is not — delete it from the project directory after copying its client ID/secret into `.env` (or move it outside the repo entirely). Only `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` in `.env` are actually read by the code.
- If a `client_secret_*.json` or any real token has ever been committed, treat it as compromised: rotate it in Cloud Console (Credentials → reset client secret) even if the repo is private, then purge it from git history (not just a new commit deleting it).
- Keep `token.json` readable only by your own OS account — it's a long-lived refresh token with read access to your Search Console, GA4, and GBP data.

### OAuth consent screen: move out of Testing

While the consent screen is in **Testing** status, Google expires refresh tokens after **7 days**, regardless of activity. That's fine for development but will silently break a long-running setup — `gsc_*`/`ga4_*`/`gbp_*` calls will start failing with `invalid_grant` and you'll have to re-run `npm run authorize` interactively.

For a durable deployment:
1. Go to **APIs & Services → OAuth consent screen** and publish the app (move from Testing to **In production**).
2. Because this app requests a sensitive scope (`business.manage` for GBP), Google may require a verification review before allowing production status with real users. For a single-user/internal tool this is usually low-friction, but budget time for it — don't assume it's instant.
3. Once published, refresh tokens issued by `npm run authorize` stop expiring after 7 days (they can still be revoked manually or go stale after ~6 months of total inactivity).
4. Re-run `npm run authorize` after publishing to mint a fresh, non-expiring refresh token — tokens issued while still in Testing don't retroactively become long-lived.

### Stable builds

- Run `npm run build` and point your MCP client's config at the compiled `dist/index.js` (as shown above), not `tsx src/index.ts`.
- `"engines"` in `package.json` pins Node to 24.x, the version this was tested on. Before moving to a new Node major, run `npm test` on it in dev, then widen the range.
- `dist/` is gitignored, so always run `npm run build` in the production checkout after pulling. Until you rebuild, production keeps running the old code.

### Resilience

- Claude Desktop/Code spawns this process per-session over stdio — there's no long-running daemon to keep alive or restart. The main failure modes in practice are: expired/revoked token (see above), GBP quota limits, and Cloud Console API access being revoked.
- Back up `token.json` and `.env` somewhere other than the repo (password manager, encrypted volume) — if you lose the machine or the file, you must redo the interactive `npm run authorize` flow (needs a browser and the original Google account).
- If you ever move this to run somewhere headless (a server with no browser), you can't run `npm run authorize` there directly — authorize on a machine with a browser first, then copy the resulting `token.json` over.

## 6. Testing

```bash
npm test
```

The tests use Node's built-in test runner (via `tsx`). None of them call a real Google API.
- `test/apiRequestShape.test.ts` points the server at a local mock server (via the test-only `GOOGLEAPIS_TEST_ROOT_URL`/`config.testApiRootUrl` hook, which only takes effect with `NODE_ENV=test` set) and checks the actual method/path/query/body a few representative `gsc_*`/`ga4_*`/`gbp_*` tools send - e.g. that a GSC `siteUrl` containing `://` lands as one path segment, not extra path structure.
- `test/config.test.ts` checks required/optional env var handling in `src/config.ts`, including that the `business.manage` scope and `GOOGLEAPIS_TEST_ROOT_URL` are only honored under their respective opt-in conditions (`ENABLE_BUSINESS_PROFILE=true`, `NODE_ENV=test`).
- `test/auth.test.ts` checks token loading, caching, refresh persistence, and that `token.json` is written owner-only (POSIX).
- `test/authorize.test.ts` checks the one-time OAuth setup script's callback validation, including the CSRF `state` check.
- `test/errors.test.ts` checks how Google API failures are turned into tool error messages.
- `test/secretRedaction.test.ts` drives a real authenticated request (via `google-auth-library`) to a local server that returns a 401, then checks that neither the access token nor the client secret appear anywhere in what `installErrorHandling` logs or in what the MCP client gets back as the tool result.
- `test/server.test.ts` starts the real server over stdio with dummy credentials and no token. It checks that all 27 tools register when `ENABLE_BUSINESS_PROFILE=true`, that the 12 `gbp_*` tools are left out when it's unset, that no tool name looks like a write/mutating operation, and that a tool call without a token returns an error result rather than crashing.
- `test/toolValidation.test.ts` checks that every `gbp_*`/`ga4_*` tool taking a location/account/property identifier rejects a malformed one (e.g. one with an injected `?`/`#`) before any request is built, using a locally-loadable but fake token so no test ever reaches a real Google API.

**Known limits of this approach**, left as accepted gaps rather than worked around: the real OAuth token-exchange/refresh HTTP round trip with Google (would require either live calls or faking the token endpoint too); `scripts/authorize.ts`'s full `createServer`/`listen`/`process.exit` lifecycle (the script opens a real browser and calls `client.getToken()` against real Google on its success path, and its port is hardcoded rather than test-configurable — only its pure callback-parsing logic is unit tested, in `test/authorize.test.ts`); and verifying `token.json`'s restricted permissions on Windows (NTFS has no POSIX mode bits, so that check is skipped there, not emulated).

## 7. Error handling

Every tool is wrapped by `src/errors.ts`, so when a call fails the client gets an MCP error result that says what to do next, not a raw stack trace:
- **Expired or revoked refresh token (`invalid_grant`):** says to re-run `npm run authorize` and mentions that Testing mode expires tokens after 7 days.
- **Disabled API:** says to enable it in Cloud Console.
- **401, 403, 404 and 429:** each gets its own hint.

The full error is still written to stderr, so it appears in your MCP client's logs.

## 8. Security

- This server is read-only by design — see the scope list in [Known caveats](#9-known-caveats).
- It never listens on a public port; the OAuth redirect (`http://localhost:53682/oauth2callback`) is only opened during the one-time `npm run authorize` flow, which uses [PKCE](https://developers.google.com/identity/protocols/oauth2/native-app) (in addition to the CSRF `state` check) so an intercepted authorization code can't be redeemed on its own, times out and exits after 5 minutes if nobody completes it, and closes itself immediately after.
- `GOOGLEAPIS_TEST_ROOT_URL`, used by the test suite to redirect requests to a local mock server, only has any effect when `NODE_ENV=test` — a value left in a real launch environment can't redirect authenticated requests elsewhere.
- Business Profile access (`gbp_*` tools, the `business.manage` scope) is opt-in via `ENABLE_BUSINESS_PROFILE` — see the note under [Tools exposed](#tools-exposed). Off by default so a compromised token can't manage your profile if you only need GSC/GA4.
- `.env`, `token.json`, and `client_secret_*.json` are all gitignored (see [Secrets](#secrets)). If you fork or redistribute this project, double-check none of those ever get committed.
- Found a security issue? Please open a GitHub issue or contact the maintainer directly rather than filing a public report with exploit details.

## 9. Known caveats

- **Token refresh** is automatic — `google-auth-library` silently refreshes the access token using the cached refresh token and `auth.ts` persists the new one back to `token.json`. You should only need to run `npm run authorize` again if you revoke access or the refresh token is invalidated.
- **`gbp_list_reviews`, `gbp_list_posts` and `gbp_list_media`** use the legacy My Business API v4 (`mybusiness.googleapis.com/v4/.../reviews`, `/localPosts`, `/media`) via a raw authorized request, because reviews, posts and media were never ported into the newer typed Business Profile APIs bundled in the `googleapis` npm package. Google has been deprecating parts of v4 over time — if this 404s/403s after you get GBP access approved, that endpoint may have been fully sunset by the time you read this; everything else in `gbp_*` uses the current, supported APIs.
- **Scopes**: GSC and GA4 use `.readonly` scopes. GBP has no readonly scope — `business.manage` is the only option Google offers, even though we only ever call read methods here. That's why it's opt-in (see [Tools exposed](#tools-exposed)); if you've enabled it and want to narrow things later, Google Cloud's IAM-level restrictions don't apply to end-user OAuth scopes, so the only way to drop `business.manage` is to set `ENABLE_BUSINESS_PROFILE=false` and re-run `npm run authorize`.
- **Already-authorized tokens don't shrink or grow their own scopes.** Flipping `ENABLE_BUSINESS_PROFILE` only changes what the *next* `npm run authorize` requests — a cached `token.json` keeps whatever scopes it was issued with until you re-authorize.

## 10. Cross-platform compatibility

This project preserves support for Windows, macOS, and Linux across installation, OAuth authorization, credential storage, and MCP server operation:

- Use portable Node.js APIs for paths and process handling. Keep npm scripts shell-independent and provide a supported alternative for any OS-specific dependency.
- Follow each platform's conventions for credential storage and permissions. Preserve environment variable overrides and support authorization without a local graphical browser.
- Document platform-specific setup and migration steps. Test platform-sensitive changes on all three operating systems in CI.

## License

[MIT](LICENSE)
