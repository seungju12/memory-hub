import { describe, expect, it } from "vitest";
import { DRIVE_UPLOAD_URL, GOOGLE_TOKEN_URL, googleDocSink } from "../src/bridge/google";
import { renderSnapshot } from "../src/bridge/renderer";

const creds = { clientId: "cid", clientSecret: "csecret", refreshToken: "rtoken" };

function recorder(responses: Response[]) {
	const calls: { url: string; init: RequestInit; body: string }[] = [];
	const fetchFn = (async (url: string, init: RequestInit) => {
		calls.push({ url, init, body: String(init.body ?? "") });
		return responses.shift()!;
	}) as typeof fetch;
	return { calls, fetchFn };
}

describe("Google Docs sink", () => {
	it("refreshes the access token, then replaces the doc with the markdown snapshot", async () => {
		const { calls, fetchFn } = recorder([Response.json({ access_token: "at-1", expires_in: 3599 }), Response.json({ id: "doc1" })]);
		const snapshot = await renderSnapshot({ profile: { name: "민수" }, memories: [] });
		await googleDocSink(creds, "doc1", fetchFn).write(snapshot);

		expect(calls).toHaveLength(2); // stays well inside the 50-subrequest budget
		expect(calls[0]!.url).toBe(GOOGLE_TOKEN_URL);
		const form = new URLSearchParams(calls[0]!.body);
		expect(Object.fromEntries(form)).toEqual({ grant_type: "refresh_token", client_id: "cid", client_secret: "csecret", refresh_token: "rtoken" });

		expect(calls[1]!.url).toBe(`${DRIVE_UPLOAD_URL}/doc1?uploadType=media&fields=id`);
		expect(calls[1]!.init.method).toBe("PATCH");
		const headers = new Headers(calls[1]!.init.headers);
		expect(headers.get("Authorization")).toBe("Bearer at-1");
		expect(headers.get("Content-Type")).toMatch(/^text\/markdown/);
		expect(calls[1]!.body).toContain("# About Me");
		expect(calls[1]!.body).toContain("- **name**: 민수");
	});

	it("reports a revoked or expired refresh token clearly", async () => {
		const { calls, fetchFn } = recorder([
			Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 }),
		]);
		const snapshot = await renderSnapshot({ profile: {}, memories: [] });
		await expect(googleDocSink(creds, "doc1", fetchFn).write(snapshot)).rejects.toThrow(/400: invalid_grant \(Token has been expired/);
		expect(calls).toHaveLength(1); // no upload attempted
	});

	it("surfaces Drive errors (e.g. doc not created by this app → 404 under drive.file)", async () => {
		const { fetchFn } = recorder([
			Response.json({ access_token: "at" }),
			Response.json({ error: { code: 404, message: "File not found: doc1." } }, { status: 404 }),
		]);
		const snapshot = await renderSnapshot({ profile: {}, memories: [] });
		await expect(googleDocSink(creds, "doc1", fetchFn).write(snapshot)).rejects.toThrow("google 404: File not found: doc1.");
	});
});
