// Shared by every Memory Inbox (Notion, Google Docs): one entry → the core service layer → a status.
import { CATEGORIES, type Category, MemoryError, remember } from "../core/memory";
import type { SemanticIndex } from "../search/semantic";

export const STATUS = { pending: "대기", done: "처리됨", duplicate: "중복", review: "확인 필요", rejected: "거부" } as const;
export type InboxStatus = (typeof STATUS)[keyof typeof STATUS];

/** Each entry costs ~8-9 subrequests (D1 + embedding + Vectorize + status), so drain a few per run. */
export const INBOX_BATCH = 3;

const CATEGORY_LABELS: Record<string, Category> = {
	프로필: "profile",
	선호: "preference",
	습관: "preference",
	프로젝트: "project",
	"진행 중인 일": "project",
	결정: "decision",
	지식: "knowledge",
	"할 일": "todo",
	할일: "todo",
};

export function parseCategory(label: string | undefined): Category {
	const l = label?.trim() ?? "";
	if ((CATEGORIES as readonly string[]).includes(l.toLowerCase())) return l.toLowerCase() as Category;
	return CATEGORY_LABELS[l] ?? "knowledge";
}

export interface InboxEntry {
	content: string;
	category?: string;
	importance?: number | null;
	source: string;
}

export interface InboxOutcome {
	status: InboxStatus;
	note: string;
	memoryId?: string;
}

/** Throws only on infrastructure failures: the caller must then leave the entry for the next run. */
export async function saveInboxEntry(db: D1Database, entry: InboxEntry, sem?: SemanticIndex | null): Promise<InboxOutcome> {
	const content = entry.content.trim();
	if (!content) return { status: STATUS.rejected, note: "내용이 비어 있음" };
	try {
		const r = await remember(
			db,
			{
				content,
				category: parseCategory(entry.category),
				importance: entry.importance ? Math.min(5, Math.max(1, Math.round(entry.importance))) : 3,
				source: entry.source,
			},
			sem,
		);
		if (r.status === "created") return { status: STATUS.done, note: `저장됨 (${r.memory.id}, ${r.memory.category})`, memoryId: r.memory.id };
		if (r.status === "duplicate") return { status: STATUS.duplicate, note: `이미 있는 기억: ${r.existing.id}`, memoryId: r.existing.id };
		return {
			status: STATUS.review,
			note: `비슷한 기억이 있어 저장 보류 — 같은 사실이면 그대로 두고, 다른 사실이면 Claude에서 저장: ${r.candidates
				.map((c) => `${c.id} "${c.content.slice(0, 60)}"`)
				.join(" / ")}`,
		};
	} catch (e) {
		if (!(e instanceof MemoryError)) throw e;
		return { status: STATUS.rejected, note: e.message };
	}
}
