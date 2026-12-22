// Decrypts a backup into an SQL file and checks it against the current migrations. Does not touch any remote database.
// Usage: node scripts/backup/restore.mjs <backup.sql.gz.age> <key-file> <output.sql>
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { Decrypter } from "age-encryption";
import { rehearseRestore, withTempDir } from "./lib.mjs";

const [backup, keyFile, output] = process.argv.slice(2);
if (!output) throw new Error("usage: node scripts/backup/restore.mjs <backup.sql.gz.age> <key-file> <output.sql>");

const identity = /^AGE-SECRET-KEY-(PQ-)?1\w+$/m.exec(readFileSync(keyFile, "utf8"))?.[0];
if (!identity) throw new Error(`no age secret key in ${keyFile}`);
const decrypter = new Decrypter();
decrypter.addIdentity(identity);
const sql = Buffer.from(gunzipSync(await decrypter.decrypt(readFileSync(backup)))).toString("utf8");

// Vectors are not part of the backup: clearing embedded_at lets the backfill cron index everything again.
writeFileSync(output, `${sql.trimEnd()}\nUPDATE memories SET embedded_at = NULL;\n`, { mode: 0o600, flag: "wx" });
const rows = await withTempDir((dir) => rehearseRestore(dir, output));
console.log(`${output} (not encrypted, delete it after use): ${JSON.stringify(rows)}`);
