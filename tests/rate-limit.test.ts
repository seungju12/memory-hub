import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handleIngest } from "../src/gemini/activity";
import worker from "../src/index";

const BASE = "https://memory-hub.example.workers.dev";
const MCP_TOKEN = "test-token-0123456789";
const INGEST_TOKEN = "test-ingest-token-0123456789-0123456789";

/** Allows `max` calls per key, like the real binding within one period. */
function fakeLimiter(max: number) {
	const counts = new Map<string, number>();
	const limiter: RateLimit = {
		async limit({ key }) {
			const n = (counts.get(key) ?? 0) + 1;
			counts.set(key, n);
			return { success: n <= max };
		},
	};
	return { limiter, counts };
}

const listTools = (token: string) =>
	new Request<unknown, IncomingRequestCfProperties>(`${BASE}/mcp`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": "2025-06-18",
			Host: new URL(BASE).host,
			Authorization: `Bearer ${token}`,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
	});
const mcp = (limiter: RateLimit, token = MCP_TOKEN) => worker.fetch(listTools(token), { ...env, RATE_LIMITER: limiter } as unknown as Env, createExecutionContext());

describe("rate limit", () => {
	it("answers 429 with Retry-After once a token is over the limit", async () => {
		const { limiter, counts } = fakeLimiter(2);
		expect((await mcp(limiter)).status).toBe(200);
		expect((await mcp(limiter)).status).toBe(200);
		const res = await mcp(limiter);
		expect(res.status).toBe(429);
		expect(res.headers.get("Retry-After")).toBe("60");
		expect([...counts.keys()].join()).not.toContain(MCP_TOKEN);
	});

	it("does not count requests with a wrong token", async () => {
		const { limiter, counts } = fakeLimiter(2);
		expect((await mcp(limiter, "wrong-token-0123456789")).status).toBe(401);
		expect(counts.size).toBe(0);
	});

	it("covers /ingest/gemini with its own counter", async () => {
		const { limiter } = fakeLimiter(1);
		const post = () =>
			handleIngest(
				new Request(`${BASE}/ingest/gemini`, { method: "POST", headers: { Authorization: `Bearer ${INGEST_TOKEN}` }, body: '{"items":[]}' }),
				{ ...env, RATE_LIMITER: limiter },
			);
		expect((await mcp(limiter)).status).toBe(200);
		expect((await post()).status).toBe(200);
		expect((await post()).status).toBe(429);
	});

	it("lets requests through when the limiter itself fails", async () => {
		const broken: RateLimit = { limit: () => Promise.reject(new Error("down")) };
		expect((await mcp(broken)).status).toBe(200);
	});
});
