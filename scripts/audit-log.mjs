// Prints the newest audit log entries of the production database.
// Usage: npm run audit:log -- [limit]
import { spawnSync } from "node:child_process";

const limit = Number(process.argv[2] ?? 20);
if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("limit must be 1-1000");
const sql = `SELECT a.at, a.action, a.source, coalesce(a.memory_id, json_extract(a.diff, '$.key')) AS target, substr(coalesce(m.content, json_extract(a.diff, '$.value'), ''), 1, 40) AS content FROM audit_log a LEFT JOIN memories m ON m.id = a.memory_id ORDER BY a.id DESC LIMIT ${limit}`;
process.exit(spawnSync("npx", ["wrangler", "d1", "execute", "memory-hub", "--remote", "--command", sql], { stdio: "inherit" }).status ?? 1);
