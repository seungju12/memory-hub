#!/usr/bin/env node
// P3.5 Google Docs bridge setup (run once, locally, from the repo root):
//   1. OAuth (Desktop client, PKCE, loopback redirect) with scope drive.file → refresh token
//   2. Creates Drive folder "memory-hub" and Google Doc "About Me" in it. drive.file only lets the
//      Worker touch files this app created, so the doc must be created here, not by hand.
//   3. Stores GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN / GOOGLE_ABOUT_DOC_ID
//      as Worker secrets via `wrangler secret put` (values go through stdin, never printed).
//
// Usage: node scripts/google-setup.mjs [--reuse-doc <docId>]
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const args = process.argv.slice(2);
const reuseDoc = args.includes("--reuse-doc") ? args[args.indexOf("--reuse-doc") + 1] : undefined;

const rl = createInterface({ input: process.stdin, output: process.stdout });
const clientId = (await rl.question("OAuth client ID (Desktop app): ")).trim();
const clientSecret = (await rl.question("OAuth client secret: ")).trim();
if (!clientId || !clientSecret) throw new Error("client ID and secret are required");

// ---- 1. OAuth with PKCE on a loopback port ----
const b64url = (buf) => buf.toString("base64url");
const verifier = b64url(randomBytes(32));
const challenge = b64url(createHash("sha256").update(verifier).digest());
const state = b64url(randomBytes(16));

const { code, redirectUri } = await new Promise((resolve, reject) => {
	const server = createServer((req, res) => {
		const url = new URL(req.url, "http://127.0.0.1");
		if (url.pathname !== "/callback") return res.writeHead(404).end();
		const ok = url.searchParams.get("state") === state && url.searchParams.get("code");
		res.writeHead(ok ? 200 : 400, { "Content-Type": "text/plain; charset=utf-8" });
		res.end(ok ? "Memory Hub: 인증 완료. 이 창을 닫고 터미널로 돌아가세요." : "인증 실패 (state 불일치 또는 거부됨)");
		server.close();
		if (ok) resolve({ code: url.searchParams.get("code"), redirectUri });
		else reject(new Error(`authorization failed: ${url.searchParams.get("error") ?? "state mismatch"}`));
	});
	let redirectUri;
	server.listen(0, "127.0.0.1", () => {
		redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
		const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
		auth.search = new URLSearchParams({
			client_id: clientId,
			redirect_uri: redirectUri,
			response_type: "code",
			scope: SCOPE,
			access_type: "offline", // → refresh token
			prompt: "consent", // always return a refresh token, even on re-runs
			code_challenge: challenge,
			code_challenge_method: "S256",
			state,
		}).toString();
		console.log(`\n브라우저에서 아래 URL을 열어 로그인하세요 (WSL이면 Windows 브라우저에서 열어도 됩니다):\n\n${auth}\n`);
	});
});

const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
	method: "POST",
	headers: { "Content-Type": "application/x-www-form-urlencoded" },
	body: new URLSearchParams({
		grant_type: "authorization_code",
		code,
		redirect_uri: redirectUri,
		client_id: clientId,
		client_secret: clientSecret,
		code_verifier: verifier,
	}),
});
const tokens = await tokenRes.json();
if (!tokenRes.ok || !tokens.refresh_token) throw new Error(`token exchange failed: ${tokens.error ?? tokenRes.status} ${tokens.error_description ?? ""}`);
console.log("✓ refresh token 발급됨");

// ---- 2. Folder + doc (created by this app, so drive.file can update it later) ----
async function drive(path, body) {
	const res = await fetch(`https://www.googleapis.com/drive/v3/${path}`, {
		method: "POST",
		headers: { Authorization: `Bearer ${tokens.access_token}`, "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const json = await res.json();
	if (!res.ok) throw new Error(`drive ${path} failed: ${res.status} ${json.error?.message ?? ""}`);
	return json;
}

let docId = reuseDoc;
if (!docId) {
	const folder = await drive("files?fields=id", { name: "memory-hub", mimeType: "application/vnd.google-apps.folder" });
	const doc = await drive("files?fields=id", { name: "About Me", mimeType: "application/vnd.google-apps.document", parents: [folder.id] });
	docId = doc.id;
	console.log(`✓ Drive 'memory-hub/About Me' 문서 생성: https://docs.google.com/document/d/${docId}/edit`);
}

// ---- 3. Worker secrets (stdin, not argv / stdout) ----
const secrets = {
	GOOGLE_CLIENT_ID: clientId,
	GOOGLE_CLIENT_SECRET: clientSecret,
	GOOGLE_REFRESH_TOKEN: tokens.refresh_token,
	GOOGLE_ABOUT_DOC_ID: docId,
};
const answer = (await rl.question("\nWorker secret 4개를 지금 등록할까요? [y/N] ")).trim().toLowerCase();
rl.close();
if (answer !== "y") {
	console.log("등록하지 않았습니다. 다시 실행하면 새 문서가 생기니, 재실행 시 --reuse-doc <docId>를 쓰세요.");
	process.exit(0);
}
for (const [name, value] of Object.entries(secrets)) {
	await new Promise((resolve, reject) => {
		const p = spawn("npx", ["wrangler", "secret", "put", name], { stdio: ["pipe", "ignore", "inherit"] });
		p.stdin.end(value);
		p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`wrangler secret put ${name} exited ${c}`))));
	});
	console.log(`✓ ${name}`);
}
console.log("\n완료. 5분 안에 About Me 문서가 채워집니다. 이 문서를 Gemini skill에 첨부하세요.");
