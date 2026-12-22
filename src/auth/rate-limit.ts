// P4: app-level limit per token. The zone's edge rule limits by IP, which cannot cover /mcp:
// claude.ai calls come from shared Anthropic addresses.
import { sha256Hex } from "../bridge/renderer";

/** Must match `simple.period` in wrangler.jsonc. */
const PERIOD_SECONDS = 60;

/**
 * Returns a 429 response when this request's token is over the limit, otherwise null.
 * Call it after the token was verified. A missing or failing limiter lets requests through:
 * it guards against runaway clients, it is not the access control.
 */
export async function rateLimited(request: Request, limiter: RateLimit | undefined): Promise<Response | null> {
	if (!limiter) return null;
	try {
		// Hashed, so the token itself is never handed to another service.
		const { success } = await limiter.limit({ key: await sha256Hex(request.headers.get("Authorization") ?? "") });
		if (success) return null;
	} catch (e) {
		console.warn(`[rate-limit] skipped: ${e instanceof Error ? e.message : String(e)}`);
		return null;
	}
	console.warn(`[rate-limit] 429 ${new URL(request.url).pathname}`);
	return Response.json({ error: "rate limit exceeded" }, { status: 429, headers: { "Retry-After": String(PERIOD_SECONDS) } });
}
