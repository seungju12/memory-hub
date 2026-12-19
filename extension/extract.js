// Reads Gemini prompts from the My Activity page. DOM only: no network, no storage.
// Google's class names are generated, so cards are found by what is visible: each one
// has exactly one "세부정보 / Details" control and a time.
(() => {
	const DETAILS = /^(세부정보|Details)$/;
	const PRODUCT = /^(Gemini 앱|Gemini Apps?)$/;
	const TIME = /(?:오전|오후)\s*\d{1,2}:\d{2}|\b\d{1,2}:\d{2}\s*[AP]M\b/;
	const DATE = /^(오늘|어제|Today|Yesterday|(?:\d{4}년\s*)?\d{1,2}월\s*\d{1,2}일(?:\s*\(?[월화수목금토일](?:요일)?\)?)?)$/;
	const SUFFIX = /\s*항목을 검색함$/;
	const TRUNCATED = /(?:\.\.\.|…)$/;
	// Entries Gemini writes itself (agent heartbeats, subagents, scheduled runs).
	const AUTOMATED = /^(?:라이브 프롬프트\s*)?<Automated\b/;

	const pad = (n) => String(n).padStart(2, "0");
	const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	const daysAgo = (n, now = new Date()) => keyOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));

	/** "20261219", "오늘", "12월 18일" … → "2026-12-19", or null if it is not a date. */
	function dateKey(date, now = new Date()) {
		if (/^(오늘|Today)$/.test(date)) return daysAgo(0, now);
		if (/^(어제|Yesterday)$/.test(date)) return daysAgo(1, now);
		const marked = /^(\d{4})(\d{2})(\d{2})$/.exec(date);
		if (marked) return marked.slice(1).join("-");
		const m = /^(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일/.exec(date);
		if (!m) return null;
		const key = (y) => `${y}-${pad(m[2])}-${pad(m[3])}`;
		if (m[1]) return key(m[1]);
		return key(now.getFullYear()) > daysAgo(0, now) ? key(now.getFullYear() - 1) : key(now.getFullYear()); // no year = the latest one
	}

	const norm = (s) => s.replace(/\s+/g, " ").trim();

	function* textNodes(root) {
		const walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			if (n.parentElement.closest("script, style, noscript, template, [data-memory-hub]")) continue;
			const text = norm(n.data);
			if (text) yield { text, node: n };
		}
	}

	const textOf = (el) => norm([...textNodes(el)].map((t) => t.text).join(" "));

	function findCards(root) {
		const controls = [...textNodes(root)].filter((t) => DETAILS.test(t.text)).map((t) => t.node.parentElement);
		return controls.map((control) => {
			let card = control;
			// The card is the largest ancestor that still holds only this control.
			while (card.parentElement && card.parentElement !== root && controls.filter((c) => card.parentElement.contains(c)).length === 1) card = card.parentElement;
			return { card, control };
		});
	}

	function parseCard({ card, control }) {
		const nodes = [...textNodes(card)];
		const parts = nodes.map((t) => t.text);
		const product = parts.findIndex((t) => PRODUCT.test(t));
		const time = parts.findIndex((t, i) => i > product && TIME.test(t) && t.length < 30);
		if (product < 0 || time < 0) return null;
		// Button labels and icon names (the delete "X") sit between the product name and the prompt.
		const prompt = nodes.slice(product + 1, time).filter((t) => !t.node.parentElement.closest("button, [role=button]"));
		const shown = norm(prompt.map((t) => t.text).join(" ")).replace(SUFFIX, "");
		if (!shown) return null; // counted as unparsed, never dropped silently
		return {
			time: TIME.exec(parts[time])[0],
			text: shown,
			truncated: TRUNCATED.test(shown),
			automated: AUTOMATED.test(shown),
			card,
			control,
		};
	}

	/** Entries in page order, each with its day as YYYY-MM-DD (null if unknown). */
	function readEntries(root) {
		const cards = new Map(findCards(root).map((c) => [c.control, c]));
		const entries = [];
		const ids = new Set();
		let unparsed = 0;
		let date = "";
		for (const t of textNodes(root)) {
			if (DATE.test(t.text)) date = t.text;
			const card = cards.get(t.node.parentElement);
			if (!card || !DETAILS.test(t.text)) continue;
			const entry = parseCard(card);
			// The page marks each card with its day (20261219) and a token; fall back to the heading above it.
			const marked = card.card.closest("[data-date]") ?? card.card.querySelector("[data-date]");
			const day = marked?.getAttribute("data-date") ?? "";
			const id = marked?.getAttribute("data-token") || null;
			if (!entry) unparsed++;
			else if (!id || !ids.has(id)) entries.push({ ...entry, id, day: dateKey(day) ?? dateKey(date) });
			if (id) ids.add(id);
		}
		return { entries, unparsed };
	}

	/** Full prompt inside an opened details view, or null if it is not (completely) there. */
	function fullTextFrom(view, shown) {
		const prefix = norm(shown.replace(TRUNCATED, ""));
		let best = null;
		for (const el of [view, ...view.querySelectorAll("*")]) {
			if (el.closest("script, style")) continue;
			const text = textOf(el).replace(SUFFIX, "");
			if (text.startsWith(prefix) && text.length > prefix.length && !TRUNCATED.test(text) && (!best || text.length <= best.length)) best = text;
		}
		return best;
	}

	/** Tag/role/attribute skeleton for debugging. Every text is replaced by its length. */
	function skeleton(el, depth = 0) {
		if (depth > 14) return "";
		const attrs = [...el.attributes]
			.filter((a) => /^(role|jsname|jsaction|jscontroller|class|aria-haspopup|target)$/.test(a.name))
			.map((a) => ` ${a.name}="${a.value.slice(0, 80)}"`)
			.join("");
		const names = [...el.attributes].map((a) => a.name).filter((n) => /^(href|aria-label|title|data-)/.test(n));
		const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => `[글자 ${n.data.trim().length}]`).join("");
		const pad = "  ".repeat(depth);
		return `${pad}<${el.tagName.toLowerCase()}${attrs}${names.length ? ` (+${names.join(",")})` : ""}>${own}\n${[...el.children].map((c) => skeleton(c, depth + 1)).join("")}`;
	}

	globalThis.MemoryHubExtract = { readEntries, fullTextFrom, skeleton, dateKey, daysAgo };
})();
