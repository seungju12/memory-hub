// Fills the placeholders of wrangler.example.jsonc and writes wrangler.jsonc (used by the deploy workflow,
// so the example stays the single source of the config and real IDs stay out of the public repo).
// Usage: MCP_DOMAIN=mcp.example.com D1_DATABASE_ID=… KV_NAMESPACE_ID=… node scripts/render-config.mjs
import { readFileSync, writeFileSync } from "node:fs";

const values = {
	"mcp.<your-domain>": process.env.MCP_DOMAIN,
	"<your-d1-database-id>": process.env.D1_DATABASE_ID,
	"<your-kv-namespace-id>": process.env.KV_NAMESPACE_ID,
};

let config = readFileSync("wrangler.example.jsonc", "utf8");
for (const [placeholder, value] of Object.entries(values)) {
	if (!value || !/^[\w.-]+$/.test(value)) throw new Error(`missing or invalid value for ${placeholder}`);
	if (!config.includes(placeholder)) throw new Error(`placeholder not found: ${placeholder}`);
	config = config.replaceAll(placeholder, value);
}
const left = config.match(/<your-[^>]*>/);
if (left) throw new Error(`placeholder without a value: ${left[0]}`);
writeFileSync("wrangler.jsonc", config);
console.log("wrote wrangler.jsonc");
