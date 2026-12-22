import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
export const DB_NAME = "memory-hub";

/**
 * Only the data that cannot be rebuilt. Left out on purpose:
 * - memories_fts: D1 cannot export virtual tables; triggers fill it again on restore
 * - gemini_prompts, gemini_facts: raw prompts are promised to be gone after 7 days (PRIVACY.md)
 * - bridge_state: the next cron run rebuilds it
 */
export const TABLES = ["memories", "profile", "audit_log"];

/**
 * Runs wrangler without ever showing its output: `d1 export` prints a signed link to the
 * unencrypted dump that works for an hour. Errors are passed on without links.
 */
export function wrangler(args) {
	try {
		return execFileSync("npx", ["wrangler", ...args], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	} catch (e) {
		const output = `${e.stdout ?? ""}${e.stderr ?? ""}`.replace(/https?:\/\/\S+/g, "<link>").slice(-1500);
		throw new Error(`wrangler ${args.slice(0, 2).join(" ")} failed:\n${output}`);
	}
}

/** Calls fn with a private temporary folder that is always removed (it holds unencrypted data). */
export async function withTempDir(fn) {
	const dir = mkdtempSync(join(tmpdir(), "memory-hub-"));
	try {
		return await fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Config with just the database, so backups need no other binding. Without an ID only --local works. */
export function writeConfig(dir, databaseId = "local") {
	const path = join(dir, "wrangler.json");
	writeFileSync(
		path,
		JSON.stringify({
			name: "memory-hub-backup",
			compatibility_date: "2026-11-01",
			d1_databases: [{ binding: "DB", database_name: DB_NAME, database_id: databaseId, migrations_dir: join(ROOT, "migrations") }],
		}),
	);
	return path;
}

/** Restores a dump into an empty local database built from migrations/ and returns the row counts. */
export function rehearseRestore(dir, sqlFile) {
	const local = ["--local", "--persist-to", join(dir, "state"), "--config", writeConfig(dir)];
	wrangler(["d1", "migrations", "apply", DB_NAME, ...local]);
	wrangler(["d1", "execute", DB_NAME, ...local, "--yes", "--file", sqlFile]);
	const counts = [...TABLES, "memories_fts"].map((t) => `(SELECT count(*) FROM ${t}) AS ${t}`).join(", ");
	const out = wrangler(["d1", "execute", DB_NAME, ...local, "--json", "--command", `SELECT ${counts}`]);
	const row = JSON.parse(out.slice(out.indexOf("[")))[0].results[0];
	if (!row.memories || !row.audit_log) throw new Error(`restored database is empty: ${JSON.stringify(row)}`);
	if (row.memories_fts !== row.memories) throw new Error(`search index is incomplete: ${JSON.stringify(row)}`);
	return row;
}
