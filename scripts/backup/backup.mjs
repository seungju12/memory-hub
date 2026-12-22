// Exports the D1 data, proves that it can be restored, and writes it encrypted.
// Usage: D1_DATABASE_ID=… AGE_RECIPIENT=age1… node scripts/backup/backup.mjs <output-folder>
// (plus CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, or a `wrangler login` session)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Encrypter } from "age-encryption";
import { DB_NAME, TABLES, rehearseRestore, withTempDir, wrangler, writeConfig } from "./lib.mjs";

const outDir = process.argv[2];
const { D1_DATABASE_ID, AGE_RECIPIENT } = process.env;
if (!outDir || !D1_DATABASE_ID || !AGE_RECIPIENT) throw new Error("usage: D1_DATABASE_ID=… AGE_RECIPIENT=age1… node scripts/backup/backup.mjs <output-folder>");

const encrypter = new Encrypter();
encrypter.addRecipient(AGE_RECIPIENT); // throws on a bad key, before anything is exported

await withTempDir(async (dir) => {
	const sql = join(dir, "data.sql");
	const tables = TABLES.flatMap((t) => ["--table", t]);
	wrangler(["d1", "export", DB_NAME, "--remote", "--config", writeConfig(dir, D1_DATABASE_ID), "--no-schema", ...tables, "--output", sql]);
	const rows = rehearseRestore(dir, sql);

	mkdirSync(outDir, { recursive: true });
	const file = join(outDir, `${DB_NAME}-${new Date().toISOString().slice(0, 10)}.sql.gz.age`);
	writeFileSync(file, await encrypter.encrypt(gzipSync(readFileSync(sql))));
	console.log(`${file}: ${JSON.stringify(rows)}`);
});
