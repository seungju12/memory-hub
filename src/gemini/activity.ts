// Gemini → Memory Hub (P3.5). Gemini cannot list its own chats completely, so a browser extension
// reads the user's prompts from Google My Activity and posts them here; a cron job then has a model
// pick out the facts and saves them like any other inbox entry.
import { tokenMatches } from "../auth/bearer";
import { rateLimited } from "../auth/rate-limit";
import { INBOX_BATCH, STATUS, saveInboxEntry } from "../bridge/inbox";
import { sha256Hex } from "../bridge/renderer";
import { CATEGORIES } from "../core/memory";
import { findSensitive } from "../core/sensitive";
import type { SemanticIndex } from "../search/semantic";
import { EXTRACT_MODEL, extractInput } from "./prompt";

export const INGEST_ROUTE = "/ingest/gemini";
export const MAX_ITEMS = 50;
const MAX_BODY = 1_000_000;
const MAX_TEXT = 4000;
const EXTRACT_BATCH = 10;
const MAX_ATTEMPTS = 5;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Long pastes keep both ends: what the user says about themselves is rarely in the middle of a log. */
const clip = (s: string) => (s.length <= MAX_TEXT ? s : `${s.slice(0, MAX_TEXT / 2)}\n…\n${s.slice(-MAX_TEXT / 2)}`);

interface Item {
	date: string;
	time: string;
	text: string;
}

function parseItems(body: unknown): Item[] | null {
	const items = (body as { items?: unknown } | null)?.items;
	if (!Array.isArray(items) || items.length > MAX_ITEMS) return null;
	for (const i of items as Partial<Item>[]) {
		if (typeof i?.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(i.date) || typeof i.time !== "string" || typeof i.text !== "string") return null;
	}
	return items as Item[];
}

/** POST with its own write-only token: a leaked extension token cannot read any memory. */
export async function handleIngest(request: Request, env: Pick<Env, "DB" | "INGEST_TOKEN" | "RATE_LIMITER">, now = new Date()): Promise<Response> {
	if (request.method !== "POST") return Response.json({ error: "method not allowed" }, { status: 405 });
	const token = /^Bearer (.+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
	if (!env.INGEST_TOKEN || env.INGEST_TOKEN.length < 32 || !token || !(await tokenMatches(token, env.INGEST_TOKEN))) {
		return Response.json({ error: "unauthorized" }, { status: 401 });
	}
	const limited = await rateLimited(request, env.RATE_LIMITER);
	if (limited) return limited;
	const raw = await request.text();
	if (raw.length > MAX_BODY) return Response.json({ error: "too large" }, { status: 413 });
	let items: Item[] | null = null;
	try {
		items = parseItems(JSON.parse(raw));
	} catch {
		// handled below
	}
	if (!items) return Response.json({ error: "bad request" }, { status: 400 });

	const at = now.toISOString();
	const rows = await Promise.all(
		items
			.filter((i) => i.text.trim())
			.map(async (i) => {
				const sensitive = findSensitive(i.text) !== null;
				return env.DB.prepare("INSERT OR IGNORE INTO gemini_prompts (id, said_on, text, received_at, extracted_at) VALUES (?, ?, ?, ?, ?)").bind(
					await sha256Hex(`${i.date}\n${i.time}\n${i.text}`),
					i.date,
					sensitive ? null : clip(i.text),
					at,
					sensitive ? at : null, // nothing to extract: the text is not kept
				);
			}),
	);
	const results = rows.length ? await env.DB.batch(rows) : [];
	return Response.json({ received: items.length, added: results.reduce((n, r) => n + r.meta.changes, 0) });
}

export type Extractor = (messages: { date: string; text: string }[]) => Promise<string>;

export function workersAiExtractor(env: Pick<Env, "AI">): Extractor | null {
	if (!env.AI) return null;
	return async (messages) => {
		const run = env.AI.run as unknown as (model: string, input: unknown) => Promise<{
			response?: unknown;
			choices?: { finish_reason?: string; message?: { content?: string } }[];
		}>;
		const out = await run.call(env.AI, EXTRACT_MODEL, extractInput(messages));
		const choice = out.choices?.[0];
		if (choice?.finish_reason === "length") throw new Error("extraction: answer was cut off");
		const answer = out.response ?? choice?.message?.content;
		return typeof answer === "string" ? answer : JSON.stringify(answer ?? null);
	};
}

export interface Fact {
	i: number;
	category: string;
	content: string;
}

/**
 * Throws when the answer is not the agreed JSON or skips a message, so nothing is marked as read
 * without having been judged. Single odd facts are dropped.
 */
export function parseFacts(answer: string, count: number): Fact[] {
	const parsed = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as { results?: unknown };
	if (!Array.isArray(parsed.results)) throw new Error("extraction: no results array");
	const results = parsed.results as { i?: unknown; facts?: unknown }[];
	const judged = new Set(results.map((r) => r?.i));
	for (let i = 0; i < count; i++) if (!judged.has(i)) throw new Error(`extraction: message ${i + 1} of ${count} was skipped`);
	return results.flatMap((r) =>
		Number.isInteger(r.i) && (r.i as number) >= 0 && (r.i as number) < count && Array.isArray(r.facts)
			? (r.facts as Partial<Fact>[])
					.filter((f) => typeof f?.content === "string" && f.content.trim() !== "" && (CATEGORIES as readonly string[]).includes(f.category ?? ""))
					.map((f) => ({ i: r.i as number, category: f.category!, content: f.content! }))
			: [],
	);
}

/**
 * One step per cron run, to stay inside 50 subrequests: save a few waiting facts if there are any,
 * otherwise read the next prompts. Prompts are only marked as read together with their facts.
 */
export async function processGeminiActivity(db: D1Database, extract: Extractor, sem?: SemanticIndex | null, now = new Date()): Promise<string | null> {
	const at = now.toISOString();
	await db
		.prepare("UPDATE gemini_prompts SET text = NULL WHERE text IS NOT NULL AND received_at < ?")
		.bind(new Date(now.getTime() - RETENTION_MS).toISOString())
		.run();

	const waiting = await db
		.prepare("SELECT id, category, content FROM gemini_facts WHERE status = ? ORDER BY id LIMIT ?")
		.bind(STATUS.pending, INBOX_BATCH)
		.all<{ id: number; category: string; content: string }>();
	if (waiting.results.length) {
		const statuses: string[] = [];
		for (const f of waiting.results) {
			const o = await saveInboxEntry(db, { content: f.content, category: f.category, source: "gemini" }, sem);
			await db.prepare("UPDATE gemini_facts SET status = ?, note = ?, at = ? WHERE id = ?").bind(o.status, o.note, at, f.id).run();
			statuses.push(o.status);
		}
		return `facts: ${statuses.join(", ")}`;
	}

	const { results } = await db
		.prepare("SELECT id, said_on, text, attempts FROM gemini_prompts WHERE extracted_at IS NULL AND text IS NOT NULL AND attempts < ? ORDER BY attempts, received_at, rowid LIMIT ?")
		.bind(MAX_ATTEMPTS, EXTRACT_BATCH)
		.all<{ id: string; said_on: string; text: string; attempts: number }>();
	if (results.length === 0) return null;
	// After a failure go one by one, so a single odd prompt cannot hold back the others.
	const batch = results[0]!.attempts > 0 ? results.slice(0, 1) : results.filter((r) => r.attempts === 0);
	let facts: Fact[];
	try {
		facts = parseFacts(await extract(batch.map((r) => ({ date: r.said_on, text: r.text }))), batch.length);
	} catch (e) {
		await db.batch(batch.map((r) => db.prepare("UPDATE gemini_prompts SET attempts = attempts + 1 WHERE id = ?").bind(r.id)));
		throw e;
	}
	await db.batch([
		...facts.map((f) =>
			db.prepare("INSERT INTO gemini_facts (prompt_id, category, content, at) VALUES (?, ?, ?, ?)").bind(batch[f.i]!.id, f.category, f.content.trim(), at),
		),
		...batch.map((r) => db.prepare("UPDATE gemini_prompts SET extracted_at = ? WHERE id = ?").bind(at, r.id)),
	]);
	return `read ${batch.length} prompts, found ${facts.length} facts`;
}

/** Errors land in bridge_state (sink = gemini-activity), like the snapshot sinks. */
export async function runGeminiActivity(env: Env, sem: SemanticIndex | null) {
	const extract = workersAiExtractor(env);
	if (!env.INGEST_TOKEN || !extract) return;
	let error: string | null = null;
	try {
		const done = await processGeminiActivity(env.DB, extract, sem);
		if (done) console.log(`[gemini] ${done}`);
	} catch (e) {
		error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
		console.error(`[gemini] failed: ${error}`);
	}
	const at = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO bridge_state (sink, synced_at, checked_at, last_error) VALUES ('gemini-activity', ?1, ?2, ?3)
		 ON CONFLICT(sink) DO UPDATE SET synced_at = coalesce(?1, synced_at), checked_at = ?2, last_error = ?3`,
	)
		.bind(error ? null : at, at, error)
		.run();
}
