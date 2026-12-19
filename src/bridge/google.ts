// Google side of the Bridge (P3.5), for Gemini: the About Me snapshot is written into a Google Doc
// that is attached to a Gemini skill (Gems became skills on personal accounts in Nov 2026).
//
// One sync = 2 subrequests: refresh-token → access token, then a Drive media upload. Uploading
// Markdown to an existing Google Doc converts it and replaces the whole document
// (Drive API "Import to Google Docs types"), so no Docs API batchUpdate is needed.
// Scope is drive.file (non-sensitive): the app only sees files it created itself.
import { snapshotToMarkdown } from "./renderer";
import type { Sink } from "./sync";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

export interface GoogleCredentials {
	clientId: string;
	clientSecret: string;
	refreshToken: string;
}

export class GoogleError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(`google ${status}: ${message}`);
	}
}

async function errorText(res: Response): Promise<string> {
	const body = (await res.json().catch(() => ({}))) as { error?: string | { message?: string }; error_description?: string };
	if (typeof body.error === "string") return body.error_description ? `${body.error} (${body.error_description})` : body.error;
	return body.error?.message ?? res.statusText;
}

export async function googleAccessToken(creds: GoogleCredentials, fetchFn: typeof fetch = fetch): Promise<string> {
	const res = await fetchFn(GOOGLE_TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "refresh_token",
			client_id: creds.clientId,
			client_secret: creds.clientSecret,
			refresh_token: creds.refreshToken,
		}),
	});
	// invalid_grant = refresh token revoked or expired (e.g. the OAuth app was left in "Testing": 7 days)
	if (!res.ok) throw new GoogleError(res.status, await errorText(res));
	const { access_token } = (await res.json()) as { access_token?: string };
	if (!access_token) throw new GoogleError(res.status, "token response without access_token");
	return access_token;
}

async function checked(res: Response): Promise<Response> {
	if (!res.ok) throw new GoogleError(res.status, await errorText(res));
	return res;
}

/** Replaces the whole document with converted Markdown. */
async function uploadMarkdown(token: string, docId: string, markdown: string, fetchFn: typeof fetch) {
	await checked(
		await fetchFn(`${DRIVE_UPLOAD_URL}/${encodeURIComponent(docId)}?uploadType=media&fields=id`, {
			method: "PATCH",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/markdown; charset=UTF-8" },
			body: markdown,
		}),
	);
}

export function googleDocSink(creds: GoogleCredentials, docId: string, fetchFn: typeof fetch = fetch): Sink {
	return {
		name: "google-docs",
		async write(snapshot) {
			await uploadMarkdown(await googleAccessToken(creds, fetchFn), docId, snapshotToMarkdown(snapshot), fetchFn);
		},
	};
}
