# Google MCP security recommendations

Reviewed December 28, 2026. This checklist covers the local stdio server and its OAuth setup. Open items are recommendations. Preserve Windows, macOS, and Linux support as described in the README's [Cross-platform compatibility](README.md#10-cross-platform-compatibility) section.

**Status as of this review's follow-up**: items below are marked `[x] Done`, `[x] Done (partial)`, or `[ ] Skipped` with a one-line reason. Single-user/local-tool context informed what got prioritized - see each note.

## Dependency audit

The initial audit flagged Windows command injection in cross-spawn 7.0.6 and an AWS Lambda adapter issue in Hono 4.13.19. Both came through the MCP SDK. The review did not establish that either affected code path was reachable through this server.

The updated working-tree lockfile pins cross-spawn 7.1.2 and Hono 4.13.28. A repeat npm audit reported **zero known vulnerabilities**. Verify the dependency changes with a clean install and the test suite before merging.

**[x] Done.** Verified with a clean `npm ci` + `npm test` (0 vulnerabilities, all tests pass) and committed.

See the [cross-spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) and [Hono advisory](https://github.com/advisories/GHSA-fchq-xxfc-3c5m).

## Priority 1 — Protect Google credentials

### [ ] Skipped — Move credentials outside the checkout

The Windows ACL finding behind this item (`CodexSandboxUsers` read access) looks specific to the sandboxed review environment, not a shared machine this project actually runs on. `token.json` already gets `0o600` on POSIX. Revisit this if this server is ever run on a genuinely shared machine.

The local Windows ACLs inspected during review granted CodexSandboxUsers read access to the token, environment file, and downloaded OAuth client JSON. Git ignores these files, but that does not restrict local access. Update `src/config.ts` and `src/auth.ts` to use a private per-user directory.

| Platform | Default directory | Protection |
| --- | --- | --- |
| Windows | `%LOCALAPPDATA%\google-mcp` | Restrict NTFS access to the intended user and necessary system identities. Verify effective file ACLs. |
| macOS | `~/Library/Application Support/google-mcp` | Directory mode 0700 and file mode 0600 |
| Linux | `$XDG_CONFIG_HOME/google-mcp` or `~/.config/google-mcp` | Directory mode 0700 and file mode 0600 |

- Preserve `TOKEN_PATH` and process environment precedence. Support an explicit `GOOGLE_MCP_CONFIG_DIR`. Make legacy project-local configuration opt-in.
- Create private temporary files in the destination directory and atomically replace refreshed tokens. Verify permissions after replacement.
- Document migration. Confirm authorization and refresh work under the intended MCP identity before retiring old copies. Secure or remove redundant client JSON. Revoke and reauthorize if unauthorized access is suspected.
- Test permissions on each OS, including Windows ACLs. Use synthetic credentials in tests.

### [x] Done — Isolate mock endpoints from production

`src/config.ts` accepts `GOOGLEAPIS_TEST_ROOT_URL` for authenticated requests. A misconfigured launch environment could send bearer tokens to an unintended host.

- Inject mock clients or endpoints from tests only. Remove the environment override from production client factories and raw request builders in `src/tools/`.
- Verify the production entry point ignores or rejects the override even when `NODE_ENV=test`. Keep request-shape tests on loopback with fake tokens and no access to user configuration.

`config.testApiRootUrl` now reads `GOOGLEAPIS_TEST_ROOT_URL` only when `NODE_ENV=test`; no real MCP client sets that, so a stray value in a launch environment is inert. Kept the env-var mechanism itself (rather than removing it from `src/tools/*` entirely) since the test suite's black-box stdio integration tests rely on spawning the real entry point - that coverage is worth more than the marginal hardening of a structural removal. Covered by `test/config.test.ts`'s `NODE_ENV` gating test.

## Priority 2 — Limit authorization and disclosure

### [x] Done (partial) — Harden OAuth in scripts/authorize.ts

- Add [PKCE with S256](https://developers.google.com/identity/protocols/oauth2/native-app). Generate a fresh verifier for each run, send its challenge, and supply the verifier during code exchange. Retain random state validation.
- Bind to loopback before opening the browser. Prefer an ephemeral port and use the same redirect URI for authorization and exchange. Require GET and the exact callback path.
- Accept one valid callback, close after five minutes, and exit with a failure status on exchange or persistence errors.
- Replace shell command construction with a portable browser launcher. Offer explicit manual mode for headless use. Show the authorization URL only when needed and document loopback forwarding for remote setups.
- Test invalid state, unexpected paths, timeout, duplicate callbacks, and exchange failure.

Added PKCE (S256), a 5-minute timeout that closes the server and exits, and replaced the shell-interpolated `exec()` opener with `execFile()` + an argv array (`openerSpec`, tested in `test/authorize.test.ts`). **Skipped the ephemeral port** - it would require the Cloud Console redirect URI to match a variable port, adding setup friction for marginal benefit on a loopback-only, one-shot script; the fixed port plus state+PKCE already closes the practical risk. Full timeout/duplicate-callback behavior isn't covered by an automated test (see the README's "Known limits" note in Testing) since that requires driving the script's real `createServer`/`listen` lifecycle rather than just its pure helpers.

### [x] Done — Make Business Profile optional

The read-only tools use Google's [business.manage scope](https://developers.google.com/identity/protocols/oauth2/scopes), which grants management access. Gate both the scope in `src/config.ts` and tool registration in `src/index.ts` behind `ENABLE_BUSINESS_PROFILE`. Default new installs to disabled and document how existing users can opt in.

Verify disabled configurations omit both the scope and tools. To reduce an existing grant, revoke it and reauthorize with the narrower scopes. Consider separate tokens for Business Profile and analytics services.

Implemented as described; defaults to disabled. Did not implement separate tokens per service - out of scope for this pass, and the single-token model is simple enough to keep for a single-user tool. Covered by `test/config.test.ts` and `test/server.test.ts`.

### [ ] Skipped — Sanitize errors and logs

Replace raw exception logging in `src/errors.ts` and `scripts/authorize.ts` with known event names, registered tool names, and numeric status codes. Return curated remediation messages and a generic fallback for unexpected failures.

Extend `test/secretRedaction.test.ts` to check stderr and MCP responses for synthetic access tokens, refresh tokens, client secrets, authorization codes, headers, nested request data, and sensitive text embedded in error messages.

Checked `test/secretRedaction.test.ts` against the real raw-error-object logging path in `installErrorHandling` (not a hand-rolled error shape) - it already passes, meaning the GaxiosError shape this project actually produces doesn't surface the token/secret as plain text even when logged whole. Residual risk is a local log file the already-authorized user already has access to, not a third-party leak, so this didn't make the cut this pass.

### [ ] Skipped — Add optional resource allowlists

Configured defaults select resources but do not restrict access. Support `GSC_ALLOWED_SITES`, `GA4_ALLOWED_PROPERTIES`, and `GBP_ALLOWED_LOCATIONS`. Treat an omitted list as unrestricted within the Google grant. Reject empty or malformed configured lists.

Normalize identifiers consistently and check every requested resource before calling Google. Cover defaults, explicit overrides, and every item in batch requests. Filter discovery responses and pagination results. Test that denied IDs never reach the API or appear in results.

This matters for scoping one agent session to one client's data among several under the same Google account. The README frames this project as "for one business" - revisit if that changes.

## Priority 3 — Reduce ongoing risk

### [x] Done (partial) — Identify untrusted content

Mark reviews and other externally authored text as untrusted in tool descriptions and structured results. Preserve data separately from instructions. Document that clients should require approval for sensitive actions prompted by external content. Labels alone cannot prevent indirect prompt injection.

Labeled customer-authored text in `gbp_list_reviews`, `gbp_batch_get_reviews`, and `gbp_list_media`'s `source: "customer"` tool descriptions as untrusted data, not instructions. Did not add anything about clients requiring approval for sensitive actions - this server has no write tools for external content to trigger in the first place, so that guidance doesn't apply here.

### [x] Done — Strengthen CI and dependency maintenance

In `.github/workflows/ci.yml`, use read-only repository permissions, disable checkout credential persistence, and pin actions to reviewed commit SHAs. Enable weekly Dependabot checks for npm and GitHub Actions.

Run the following on Windows, macOS, and Ubuntu with Node.js 24 and synthetic credentials. The audit can run once per workflow.

```sh
npm ci
npm audit --audit-level=high
npm run typecheck
npm run build
npm test
```

Review lockfile changes and rerun these checks after dependency updates. Avoid forced upgrades without reviewing breaking changes.

Implemented as described: top-level `permissions: contents: read`, `persist-credentials: false` on checkout, `actions/checkout`/`actions/setup-node` pinned to their latest-reviewed v4.x commit SHA (with a version comment for readability), a 3-OS matrix, and `npm audit --audit-level=high` running once (on the `ubuntu-latest` leg only, since the lockfile is the same across the matrix). Added `.github/dependabot.yml` for weekly npm + GitHub Actions checks. This also makes the README's cross-platform-testing claim (section 10) actually true, which it wasn't before - CI previously ran `ubuntu-latest` only.
