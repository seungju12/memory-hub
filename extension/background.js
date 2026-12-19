// Delivery and the daily run. Settings stay in this browser (chrome.storage.local).
const PAGE = "https://myactivity.google.com/product/gemini";
const HOUR = 60 * 60 * 1000;
const CHUNK = 20;
const MAX_TEXT = 4000; // same limit and same cut as the server
const FAILED = "memory-hub-failed";

const DEFAULTS = { endpoint: "", token: "", exclude: "", auto: false, lastSuccess: 0, lastAttempt: 0, lastError: "" };
const settings = () => chrome.storage.local.get(DEFAULTS);
const clip = (s) => (s.length <= MAX_TEXT ? s : `${s.slice(0, MAX_TEXT / 2 - 2)}\n…\n${s.slice(-MAX_TEXT / 2 + 2)}`);

/** One day of overlap before the last complete run; the server ignores what it already has. */
function sinceDay(lastSuccess) {
	const d = new Date(lastSuccess || Date.now());
	d.setDate(d.getDate() - 1);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function post(items) {
	const { endpoint, token } = await settings();
	if (!endpoint || !token) throw new Error("확장 설정에서 주소와 토큰을 먼저 입력하세요");
	const res = await fetch(endpoint, {
		method: "POST",
		headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: JSON.stringify({ items }),
		redirect: "error",
		credentials: "omit",
	});
	if (!res.ok) throw new Error(res.status === 401 ? "토큰이 맞지 않음 (401)" : `서버 응답 ${res.status}`);
	return (await res.json()).added;
}

async function finish(tabId, error) {
	const { autoTab } = await chrome.storage.session.get("autoTab");
	const isAuto = tabId !== undefined && tabId === autoTab;
	await chrome.storage.local.set(error ? { lastError: error } : { lastError: "", lastSuccess: Date.now() });
	if (!error) await chrome.notifications.clear(FAILED);
	if (!isAuto) return;
	await chrome.storage.session.remove("autoTab");
	await chrome.alarms.clear("watchdog");
	if (error) {
		await chrome.notifications.create(FAILED, {
			type: "basic",
			iconUrl: "icon.png",
			title: "Gemini 질문 수집 실패",
			message: `${error}. 누르면 화면에 열어 다시 시도합니다.`,
		});
	}
	await chrome.tabs.remove(tabId).catch(() => {});
}

async function deliver({ items, problem }, tabId) {
	let added = 0;
	let error = "";
	try {
		for (let i = 0; i < items.length; i += CHUNK) added += await post(items.slice(i, i + CHUNK).map((x) => ({ ...x, text: clip(x.text) })));
	} catch (e) {
		error = e.message;
	}
	// A partial read is delivered, but does not count as success: the next run covers the same days again.
	await finish(tabId, error || problem);
	return { added, error };
}

async function openRun(active) {
	const { autoTab } = await chrome.storage.session.get("autoTab");
	if (autoTab !== undefined) return;
	await chrome.storage.local.set({ lastAttempt: Date.now() });
	const tab = await chrome.tabs.create({ url: "about:blank", active });
	await chrome.storage.session.set({ autoTab: tab.id }); // before the page loads and asks for its options
	await chrome.alarms.create("watchdog", { delayInMinutes: 15 });
	await chrome.tabs.update(tab.id, { url: PAGE });
}

async function runIfDue() {
	const s = await settings();
	if (!s.auto || !s.endpoint || !s.token) return;
	if (Date.now() - s.lastSuccess < 20 * HOUR || Date.now() - s.lastAttempt < 3 * HOUR) return;
	await openRun(false);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
	(async () => {
		if (message.type === "options") {
			const s = await settings();
			const { autoTab } = await chrome.storage.session.get("autoTab");
			return {
				since: sinceDay(s.lastSuccess),
				exclude: s.exclude.split(/[\n,]/).map((k) => k.trim()).filter(Boolean),
				auto: sender.tab !== undefined && sender.tab.id === autoTab,
			};
		}
		if (message.type === "deliver") return deliver(message, sender.tab?.id);
		if (message.type === "check") return post([]).then(() => ({ error: "" }), (e) => ({ error: e.message }));
		return null;
	})().then(reply);
	return true; // the reply comes later
});

chrome.alarms.onAlarm.addListener(async ({ name }) => {
	if (name === "due") return runIfDue();
	if (name === "watchdog") {
		const { autoTab } = await chrome.storage.session.get("autoTab");
		if (autoTab !== undefined) await finish(autoTab, "15분 안에 끝나지 않음 (Google 로그인이 풀렸을 수 있음)");
	}
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
	const { autoTab } = await chrome.storage.session.get("autoTab");
	if (tabId === autoTab) await chrome.storage.session.remove("autoTab");
});
chrome.notifications.onClicked.addListener(async (id) => {
	if (id !== FAILED) return;
	await chrome.notifications.clear(id);
	await openRun(true);
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
const schedule = () => chrome.alarms.create("due", { delayInMinutes: 2, periodInMinutes: 60 });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
