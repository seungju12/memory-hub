// Secrets are not in wrangler.jsonc, so `wrangler types` only sees them when
// .dev.vars exists. Declare them here so typecheck also works in CI.
interface Env {
	/** Static Bearer token for CLI clients (optional fallback next to OAuth). */
	MCP_TOKEN: string;
	/** GitHub OAuth App credentials (P1). */
	GITHUB_CLIENT_ID: string;
	GITHUB_CLIENT_SECRET: string;
	/** Numeric GitHub user id of the only person allowed to sign in. */
	ALLOWED_GITHUB_USER_ID: string;
	/** Public origin, e.g. https://memory-hub.<account>.workers.dev (no trailing slash). */
	PUBLIC_BASE_URL?: string;
	/** P3.5 Bridge → Notion (Pickle). Unset = Notion sync/inbox disabled. */
	NOTION_TOKEN?: string;
	/** Page that receives the About Me snapshot (shared with the integration). */
	NOTION_ABOUT_PAGE_ID?: string;
	/** Data source of the Memory Inbox database (Notion: database ⋯ → Manage data sources → Copy data source ID). */
	NOTION_INBOX_DATA_SOURCE_ID?: string;
	/** P3.5 Bridge → Google Docs (Gemini skill). OAuth Desktop client + refresh token (scope drive.file). */
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	GOOGLE_REFRESH_TOKEN?: string;
	/** Google Doc created by scripts/google-setup.mjs (drive.file only sees app-created files). */
	GOOGLE_ABOUT_DOC_ID?: string;
	/** P3.5: write-only token of the browser extension that sends Gemini prompts (min 32 chars). Unset = disabled. */
	INGEST_TOKEN?: string;
	/** P4: requests per token and minute. Absent in tests and older configs = no limit. */
	RATE_LIMITER?: RateLimit;
	/** P4: id and tag of the deployed version, shown by /health. */
	CF_VERSION_METADATA?: WorkerVersionMetadata;
	/** OAuth grants, tokens and registered clients (workers-oauth-provider). */
	OAUTH_KV: KVNamespace;
	/** Injected by OAuthProvider into the default handler's env (not a real binding). */
	OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers;
}
