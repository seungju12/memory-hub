// Runs the extension against a fake My Activity page (shaped like the real one) and a fake chrome API.
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";

const source = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const DAY = 864e5;
const key = (ago, sep = "-") => {
	const d = new Date(Date.now() - ago * DAY);
	return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(sep);
};
const LONG = "매일 오후 8시에 다음 작업을 예약해줘. 최근 이틀 동안 말한 새로운 사실을 찾아서 문서 맨 끝에 한 줄씩 추가해줘. 기존 내용은 지우지 마.";
const FIRST = [
	{ ago: 0, text: "커피 얘기 없어?", time: "오후 8:38" },
	{ ago: 0, text: LONG, time: "오후 8:07" },
	{ ago: 0, text: "<Automated subagent execution update> Subagent ID: c_1", time: "오후 8:06" },
	{ ago: 0, text: '라이브 프롬프트 <Automated scheduled action execution: "Heartbeat">', time: "오후 8:04", live: true },
];
const LATER = [
	{ ago: 1, text: "나 요즘 기타 배우기 시작했어", time: "오전 7:58" },
	{ ago: 1, text: "고객사A 클러스터 점검 순서", time: "오전 7:50" },
	{ ago: 2, text: "그저께 질문", time: "오후 1:00" },
];

async function openPage({ auto = false, later = LATER, dialogs = "normal", exclude = [] } = {}) {
	const { window: w } = new JSDOM('<body><h1>Gemini 활동</h1><main id="feed"></main></body>', {
		runScripts: "outside-only",
		pretendToBeVisual: true,
		url: "https://myactivity.google.com/product/gemini",
	});
	const d = w.document;
	const seen = { deletes: 0, delivered: null };
	const make = (tag, props = {}, ...kids) => {
		const n = Object.assign(d.createElement(tag), props);
		n.append(...kids);
		return n;
	};
	let tokens = 0;
	const add = ({ ago, text, time, live }) => {
		const suffix = live ? "" : " 항목을 검색함";
		const card = make("c-wiz");
		card.setAttribute("data-date", key(ago, ""));
		card.setAttribute("data-token", `token-${++tokens}`);
		const remove = make("button", { textContent: "X", onclick: () => seen.deletes++ });
		const details = make("a", { textContent: "세부정보" });
		details.setAttribute("role", "button");
		details.onclick = () => {
			if (dialogs === "never") return;
			const old = dialogs === "reused" && d.querySelector("[role=dialog]");
			const dialog = old || make("div");
			dialog.setAttribute("role", "dialog");
			const close = make("button", {}, make("i", { textContent: "close" }));
			close.onclick = () => {
				if (dialogs === "normal") dialog.remove();
				if (dialogs === "hidden") dialog.setAttribute("aria-hidden", "true");
			};
			dialog.replaceChildren(
				make("button", { textContent: "delete", onclick: () => seen.deletes++ }),
				...(dialogs === "no button" ? [] : [close]),
				make("h2", { textContent: "항목 세부정보" }),
				make("div", { textContent: text + suffix }),
			);
			if (!old) d.body.append(dialog);
		};
		const shown = text.length > 60 ? `${text.slice(0, 60)}...` : text;
		card.append(make("div", {}, make("span", { textContent: "Gemini 앱" }), remove), make("div", { textContent: shown + suffix }), make("div", {}, `${time} • `, details));
		d.querySelector("#feed").append(card);
	};
	FIRST.forEach((e) => add(e));
	let more = later;
	w.scrollTo = () => {
		const batch = more;
		more = [];
		w.setTimeout(() => batch.forEach((e) => add(e)), 50);
	};
	w.chrome = {
		runtime: {
			getManifest: () => ({ version: "test" }),
			sendMessage: async (m) => {
				if (m.type === "options") return { since: key(1), exclude, auto };
				seen.delivered = m;
				return { added: m.items.length, error: "" };
			},
		},
	};
	let clipboard = "";
	Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async (t) => (clipboard = t) } });
	w.eval(source("extract.js"));
	w.eval(source("collect.js"));
	const ui = d.querySelector("[data-memory-hub]").shadowRoot;
	const until = async (check) => {
		for (let i = 0; i < 600; i++, await new Promise((r) => setTimeout(r, 50))) if (check()) return;
		assert.fail(`timed out: ${ui.getElementById("status").textContent}`);
	};
	return { w, ui, seen, until, $: (id) => ui.getElementById(id), copied: () => clipboard };
}

describe("extension", { concurrency: true }, () => {
test("preview: full texts, no automated entries, nothing sent until asked, nothing deleted", async () => {
	const p = await openPage({ exclude: ["고객사a"] });
	p.$("read").click();
	await p.until(() => !p.$("send").disabled);
	assert.equal(p.seen.delivered, null);
	p.$("copy").click();
	await p.until(() => p.copied());
	assert.doesNotMatch(p.copied(), /커피|기타|예약해줘|고객사/); // diagnostics carry no conversation text
	p.$("send").click();
	await p.until(() => p.seen.delivered);
	assert.deepEqual(
		JSON.parse(JSON.stringify(p.seen.delivered)),
		{
			type: "deliver",
			problem: "",
			items: [
				{ date: key(0), time: "오후 8:38", text: "커피 얘기 없어?" },
				{ date: key(0), time: "오후 8:07", text: LONG },
				{ date: key(1), time: "오전 7:58", text: "나 요즘 기타 배우기 시작했어" },
			],
		},
	);
	assert.equal(p.seen.deletes, 0);
	p.w.close();
});

test("daily run: collects and delivers without a click", async () => {
	const p = await openPage({ auto: true });
	await p.until(() => p.seen.delivered);
	assert.equal(p.seen.delivered.items.length, 4);
	assert.equal(p.seen.delivered.problem, "");
	p.w.close();
});

test("full texts survive views that hide late, stay open, are reused or have no close button", async () => {
	// Two prompts with the same beginning: a leftover view must not answer for the next one.
	const twin = LONG.replace("지우지 마.", "정리해줘.");
	const later = [{ ago: 0, text: twin, time: "오후 8:02" }, ...LATER];
	for (const dialogs of ["hidden", "stays", "reused", "no button"]) {
		const p = await openPage({ auto: true, dialogs, later });
		await p.until(() => p.seen.delivered);
		const sent = p.seen.delivered.items.map((i) => i.text);
		assert.equal(p.seen.delivered.problem, "", dialogs);
		assert(sent.includes(LONG) && sent.includes(twin), dialogs);
		assert.equal(p.seen.deletes, 0);
		p.w.close();
	}
});

test("a cut-off prompt that cannot be opened is reported, never sent shortened", async () => {
	const p = await openPage({ auto: true, dialogs: "never" });
	await p.until(() => p.seen.delivered);
	assert.match(p.seen.delivered.problem, /전문을 못 읽은 질문 1개/);
	assert.equal(p.seen.delivered.items.length, 3);
	assert(!p.seen.delivered.items.some((i) => i.text.endsWith("...")));
	assert.equal(p.seen.deletes, 0);
	p.w.close();
});

test("a list that ends too early is reported as incomplete", async () => {
	const p = await openPage({ auto: true, later: [] });
	await p.until(() => p.seen.delivered);
	assert.match(p.seen.delivered.problem, /도달하지 못함/);
	p.w.close();
});

// ---------- background ----------

function background(stored = {}, respond = () => Response.json({ added: 1 })) {
	const local = { endpoint: "https://hub.example/ingest/gemini", token: "t", ...stored };
	const session = {};
	const on = {};
	const log = { posts: [], tabs: [], removed: [], notified: [] };
	const event = (name) => ({ addListener: (f) => (on[name] = f) });
	const area = (data) => ({
		get: async (k) => (typeof k === "string" ? { [k]: data[k] } : { ...k, ...data }),
		set: async (v) => void Object.assign(data, v),
		remove: async (k) => void delete data[k],
	});
	const chrome = {
		storage: { local: area(local), session: area(session) },
		runtime: { onMessage: event("message"), onInstalled: event("installed"), onStartup: event("startup"), openOptionsPage() {} },
		alarms: { onAlarm: event("alarm"), create: async () => {}, clear: async () => {} },
		tabs: { onRemoved: event("removed"), create: async (t) => (log.tabs.push(t), { id: 7 }), update: async (_id, t) => void log.tabs.push(t), remove: async (id) => void log.removed.push(id) },
		notifications: { onClicked: event("notification"), create: async (_id, n) => void log.notified.push(n.message), clear: async () => {} },
		action: { onClicked: event("action") },
	};
	const fetch = async (url, init) => {
		log.posts.push({ url, ...init, body: JSON.parse(init.body) });
		return respond();
	};
	vm.runInNewContext(source("background.js"), { chrome, fetch, Date, setTimeout, console });
	const send = (m, tabId) => new Promise((r) => on.message(m, tabId ? { tab: { id: tabId } } : {}, r));
	return { local, session, log, send, alarm: (name) => on.alarm({ name }) };
}
const items = (n) => Array.from({ length: n }, (_, i) => ({ date: "2026-12-19", time: "오후 1:00", text: `질문 ${i}` }));

test("daily run starts only when switched on and due", async () => {
	for (const [stored, opens] of [
		[{}, 0],
		[{ auto: true, lastSuccess: Date.now() - 3600e3 }, 0],
		[{ auto: true, lastSuccess: Date.now() - DAY, lastAttempt: Date.now() - 3600e3 }, 0],
		[{ auto: true, lastSuccess: Date.now() - DAY }, 2],
	]) {
		const b = background(stored);
		await b.alarm("due");
		assert.equal(b.log.tabs.length, opens, JSON.stringify(stored));
	}
});

test("only the tab it opened runs by itself; success closes it", async () => {
	const b = background({ auto: true });
	await b.alarm("due");
	assert.equal((await b.send({ type: "options" }, 7)).auto, true);
	assert.equal((await b.send({ type: "options" }, 8)).auto, false);
	await b.send({ type: "deliver", items: items(45), problem: "" }, 7);
	assert.deepEqual(b.log.posts.map((p) => p.body.items.length), [20, 20, 5]);
	assert.equal(b.log.posts[0].headers.Authorization, "Bearer t");
	assert(b.local.lastSuccess > 0);
	assert.deepEqual(b.log.removed, [7]);
	assert.deepEqual(b.log.notified, []);
});

test("partial reads and server errors notify and do not count as success", async () => {
	for (const [problem, respond] of [["날짜 모름 1개", undefined], ["", () => new Response("", { status: 500 })]]) {
		const b = background({ auto: true }, respond);
		await b.alarm("due");
		await b.send({ type: "deliver", items: items(1), problem }, 7);
		assert.equal(b.local.lastSuccess, undefined);
		assert.equal(b.log.notified.length, 1);
	}
	const stuck = background({ auto: true });
	await stuck.alarm("due");
	await stuck.alarm("watchdog");
	assert.match(stuck.log.notified[0], /로그인/);
	assert.deepEqual(stuck.log.removed, [7]);
});

test("after days offline it goes back to the last complete run", async () => {
	const b = background({ lastSuccess: Date.now() - 5 * DAY });
	assert.equal((await b.send({ type: "options" })).since, key(6));
});
});
