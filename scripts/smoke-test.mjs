// After a deploy: is the new commit live, and is /mcp still closed without a token?
// Usage: MCP_DOMAIN=mcp.example.com COMMIT=<sha> node scripts/smoke-test.mjs
const { MCP_DOMAIN, COMMIT } = process.env;
if (!MCP_DOMAIN || !COMMIT) throw new Error("MCP_DOMAIN and COMMIT are required");
const base = `https://${MCP_DOMAIN}`;
const get = (path, init) => fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });

let last = "";
for (let attempt = 1; ; attempt++) {
	try {
		const res = await get("/health");
		const body = res.ok ? await res.json() : null;
		if (body?.ok && body.commit === COMMIT) break;
		last = `HTTP ${res.status}, commit ${body?.commit ?? "unknown"}`;
	} catch (e) {
		last = e instanceof Error ? e.message : String(e);
	}
	if (attempt === 12) throw new Error(`/health does not show ${COMMIT}: ${last}`);
	await new Promise((r) => setTimeout(r, 5000)); // a new version takes a moment to reach every location
}
const { status } = await get("/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
if (status !== 401) throw new Error(`/mcp without a token answered ${status}, expected 401`);
console.log(`live: ${COMMIT}`);
