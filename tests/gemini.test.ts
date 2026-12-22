import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { STATUS } from "../src/bridge/inbox";
import { listMemories, remember } from "../src/core/memory";
import { type Extractor, MAX_ITEMS, parseFacts, processGeminiActivity } from "../src/gemini/activity";

const db = env.DB;
const URL_ = "https://memory-hub.example.workers.dev/ingest/gemini";
const TOKEN = "test-ingest-token-0123456789-0123456789";

const post = (body: unknown, token: string | null = TOKEN) =>
	SELF.fetch(URL_, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: typeof body === "string" ? body : JSON.stringify(body) });
const item = (text: string, time = "오후 8:08") => ({ date: "2026-12-19", time, text });
const prompts = async () => (await db.prepare("SELECT * FROM gemini_prompts ORDER BY rowid").all<Record<string, unknown>>()).results;
const facts = async () => (await db.prepare("SELECT content, status FROM gemini_facts ORDER BY id").all()).results;

/** Finds one fact in every message that mentions "나". */
const fake: Extractor = async (ms) =>
	JSON.stringify({ results: ms.map((m, i) => ({ i, self: "", facts: m.text.includes("나") ? [{ category: "preference", content: `사실: ${m.text}` }] : [] })) });

describe("POST /ingest/gemini", () => {
	it("requires its own token; the MCP token does not work here, nor this one at /mcp", async () => {
		expect((await post({ items: [] }, null)).status).toBe(401);
		expect((await post({ items: [] }, "test-token-0123456789")).status).toBe(401);
		expect((await SELF.fetch(URL_)).status).toBe(405);
		const mcp = await SELF.fetch("https://memory-hub.example.workers.dev/mcp", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: "{}" });
		expect(mcp.status).toBe(401);
	});

	it("stores each prompt once, however often it is sent", async () => {
		const body = { items: [item("나 기타 배워"), item("안녕", "오후 8:09")] };
		expect(await (await post(body)).json()).toEqual({ received: 2, added: 2 });
		expect(await (await post(body)).json()).toEqual({ received: 2, added: 0 });
	});

	it("does not keep text that looks sensitive", async () => {
		await post({ items: [item("내 비밀번호: hunter2 맞아?")] });
		const [row] = await prompts();
		expect(row).toMatchObject({ text: null });
		expect(row!.extracted_at).not.toBeNull();
	});

	it("keeps both ends of a very long prompt", async () => {
		await post({ items: [item(`앞부분 ${"로그 ".repeat(5000)} 참고로 나는 페도라를 써`)] });
		const text = (await prompts())[0]!.text as string;
		expect(text.length).toBeLessThan(4100);
		expect(text).toMatch(/^앞부분[\s\S]*페도라를 써$/);
	});

	it("rejects malformed bodies", async () => {
		for (const bad of ["not json", {}, { items: [{ date: "오늘", time: "", text: "x" }] }, { items: Array(MAX_ITEMS + 1).fill(item("x")) }]) {
			expect((await post(bad)).status).toBe(400);
		}
	});
});

describe("processGeminiActivity", () => {
	it("reads prompts, then saves the facts with source=gemini", async () => {
		await post({ items: [item("나 기타 배워"), item("양자역학 설명해줘", "오후 8:09")] });
		expect(await processGeminiActivity(db, fake)).toBe("read 2 prompts, found 1 facts");
		expect(await processGeminiActivity(db, fake)).toBe(`facts: ${STATUS.done}`);
		expect(await processGeminiActivity(db, fake)).toBeNull();
		expect(await listMemories(db)).toMatchObject([{ content: "사실: 나 기타 배워", category: "preference", source: "gemini" }]);
	});

	it("handles every fact even when there are more than fit in one run", async () => {
		await post({ items: Array.from({ length: 25 }, (_, i) => item(`나 ${i}번 취미가 있어`, `오후 1:${i + 10}`)) });
		for (let i = 0; i < 50 && (await processGeminiActivity(db, fake)); i++);
		expect((await facts()).every((f) => f.status === STATUS.done)).toBe(true);
		expect(await facts()).toHaveLength(25);
	});

	it("marks known facts as duplicates", async () => {
		await remember(db, { content: "사실: 나 기타 배워", category: "preference" });
		await post({ items: [item("나 기타 배워")] });
		await processGeminiActivity(db, fake);
		await processGeminiActivity(db, fake);
		expect(await facts()).toMatchObject([{ status: STATUS.duplicate }]);
	});

	it("keeps prompts after a model failure and isolates the one that causes it", async () => {
		await post({ items: [item("고장"), item("나 기타 배워", "오후 8:09")] });
		const flaky: Extractor = async (ms) => (ms.some((m) => m.text === "고장") ? "죄송합니다" : fake(ms));
		let failures = 0;
		for (let i = 0; i < 12; i++) await processGeminiActivity(db, flaky).catch(() => failures++);
		expect(failures).toBe(5); // gives up on the odd one after 5 tries
		expect(await listMemories(db)).toHaveLength(1);
	});

	it("deletes prompt text after 7 days", async () => {
		await post({ items: [item("안녕")] });
		await processGeminiActivity(db, fake, null, new Date(Date.now() + 8 * 24 * 3600 * 1000));
		expect((await prompts())[0]!.text).toBeNull();
	});
});

describe("parseFacts", () => {
	const good = { category: "project", content: "좋음" };
	const answer = (results: unknown) => `\`\`\`json\n${JSON.stringify({ results })}\n\`\`\``;

	it("drops odd facts and results that point nowhere", () => {
		const facts = [good, { category: "admin", content: "x" }, { category: "todo", content: " " }];
		expect(parseFacts(answer([{ i: 0, facts }, { i: 9, facts: [good] }]), 1)).toEqual([{ i: 0, ...good }]);
	});

	it("refuses answers that skip a message", () => {
		expect(() => parseFacts(answer([{ i: 0, facts: [] }, { i: 2, facts: [good] }]), 3)).toThrow(/message 2 of 3 was skipped/);
		expect(() => parseFacts('{"error":1}', 1)).toThrow();
	});
});
