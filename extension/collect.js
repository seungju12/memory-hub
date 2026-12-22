// Runs on the My Activity page: collects the user's prompts, shows them, and hands them to the
// background script, which is the only part that talks to Memory Hub.
// Safety: each card also has an "X" that DELETES the activity. The only things clicked
// here are a card's details control and the close button of the view it opened.
(() => {
	const { readEntries, fullTextFrom, skeleton, daysAgo } = globalThis.MemoryHubExtract;
	const CLOSE = /^(닫기|close)$/i;
	const isClose = (b) => CLOSE.test((b.getAttribute("aria-label") ?? "").trim()) || CLOSE.test(b.textContent.trim()); // text = icon name
	const VIEW = '[role="dialog"], dialog[open]';
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	let diagnosis = "세부정보를 아직 열지 않음";

	async function waitFor(check, ms) {
		const end = Date.now() + ms;
		for (;;) {
			const v = check();
			if (v || Date.now() > end) return v || null;
			await sleep(100);
		}
	}

	/** Scrolls until an entry older than `since` shows up. False if the list ends before that. */
	async function loadBackTo(since, report) {
		await waitFor(() => readEntries(document.body).entries.length, 15000);
		for (let i = 0; i < 200; i++) {
			const { entries } = readEntries(document.body);
			report(`불러오는 중… ${entries.length}개`);
			if (entries.some((e) => e.day && e.day < since)) return true;
			window.scrollTo(0, document.documentElement.scrollHeight);
			if (!(await waitFor(() => readEntries(document.body).entries.length > entries.length, 6000))) return false;
		}
		return false;
	}

	const visible = (v) => v.isConnected && (v.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true) && v.getAttribute("aria-hidden") !== "true";
	const openViews = () => [...document.querySelectorAll(VIEW)].filter(visible);

	/** Best effort: a view that stays open is only untidy, since the next one is told apart by its text. */
	async function closeView(view) {
		const button = [...view.querySelectorAll("button, [role=button]")].find(isClose);
		const attempts = [
			() => button?.click(),
			() => button && ["mousedown", "mouseup", "click"].forEach((type) => button.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))),
			() => view.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true })),
		];
		for (const attempt of attempts) {
			attempt();
			if (await waitFor(() => !visible(view), 2000)) return true;
		}
		return false;
	}

	async function readFull(entry) {
		const href = entry.control.closest("a[href]")?.getAttribute("href") ?? "";
		if (href && !/^(#|javascript:)/.test(href)) throw new Error("세부정보가 다른 페이지로 가는 링크로 바뀜");
		// A view left over from another prompt may start with the same words: only a new or changed one counts.
		const before = new Map(openViews().map((v) => [v, v.textContent]));
		entry.control.click();
		const found = await waitFor(() => {
			for (const view of openViews()) {
				const full = before.get(view) !== view.textContent && fullTextFrom(view, entry.text);
				if (full) return { view, full };
			}
			return null;
		}, 10000);
		const view = found?.view ?? openViews().at(-1);
		const closed = view ? await closeView(view) : true;
		diagnosis = view
			? `세부정보 창: 전문 ${found ? "찾음" : "못 찾음"}, ${closed ? "닫힘" : "안 닫힘"}, 버튼 ${[...view.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "(이름 없음)").join(", ")}`
			: "세부정보 창이 열리지 않음";
		return found?.full ?? null;
	}

	/** Opens every cut-off prompt, twice if needed. Gives up after 3 failures in a row: the page has changed. */
	async function readCutOff(entries, report) {
		for (let round = 0; round < 2; round++) {
			let failures = 0;
			for (const [n, e] of entries.filter((x) => !x.full).entries()) {
				report(`전문 읽는 중… ${n + 1}번째${round ? " (재시도)" : ""}`);
				e.full = await readFull(e);
				failures = e.full ? 0 : failures + 1;
				if (failures === 3) break;
			}
		}
	}

	/**
	 * All prompts since a day. `problem` is set whenever something may be missing, so the caller
	 * never mistakes a partial run for a complete one.
	 */
	async function collect({ since, exclude }, report) {
		const excluded = (text) => exclude.some((k) => text.toLowerCase().includes(k.toLowerCase()));
		const problems = [];
		if (!(await loadBackTo(since, report))) problems.push(`${since} 이전 기록까지 도달하지 못함`);
		const { entries, unparsed } = readEntries(document.body);
		if (unparsed) problems.push(`해석 실패 ${unparsed}개`);
		const undated = entries.filter((e) => !e.day).length;
		if (undated) problems.push(`날짜 모름 ${undated}개`);

		const recent = entries.filter((e) => e.day && e.day >= since);
		const mine = recent.filter((e) => !e.automated);
		const wanted = mine.filter((e) => !excluded(e.text));
		await readCutOff(wanted.filter((e) => e.truncated), report);
		const cut = wanted.filter((e) => e.truncated && !e.full).length;
		if (cut) problems.push(`전문을 못 읽은 질문 ${cut}개`);
		const items = wanted
			.map((e) => ({ date: e.day, time: e.time, text: e.truncated ? e.full : e.text }))
			.filter((i) => i.text && !excluded(i.text));
		const skipped = mine.length - items.length - cut;
		const summary = `${since}부터 내 질문 ${mine.length}개 중 ${items.length}개 준비, 잘림 ${cut}개, 제외 키워드 ${skipped}개, 자동 항목 ${recent.length - mine.length}개 제외.`;
		return { items, summary, problem: problems.join(", ") };
	}

	// ---------- panel ----------

	const host = document.createElement("div");
	host.setAttribute("data-memory-hub", "");
	host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647";
	const ui = host.attachShadow({ mode: "open" });
	// Built node by node: the page's Trusted Types policy may refuse innerHTML.
	const el = (tag, props = {}, ...children) => {
		const node = Object.assign(document.createElement(tag), props);
		node.append(...children);
		return node;
	};
	const status = el("div", { id: "status", textContent: "읽은 질문은 보내기를 누르기 전까지 이 화면에만 있습니다." });
	const list = el("ol", { id: "list" });
	const read = el("button", { id: "read", textContent: "최근 질문 읽기" });
	const send = el("button", { id: "send", textContent: "보내기", disabled: true });
	const copy = el("button", { id: "copy", textContent: "진단 정보 복사" });
	ui.append(
		el("style", {
			textContent: `
				section { width: 380px; max-height: 70vh; display: flex; flex-direction: column; gap: 8px; padding: 12px; box-sizing: border-box;
					font: 13px/1.5 system-ui, sans-serif; color: #202124; background: #fff; border: 1px solid #dadce0; border-radius: 8px; }
				ol { overflow: auto; margin: 0; padding-left: 28px; } li { margin-bottom: 6px; overflow-wrap: anywhere; }
				button { font: inherit; padding: 4px 10px; }`,
		}),
		el("section", {}, el("strong", { textContent: `Memory Hub ${chrome.runtime.getManifest().version}` }), el("div", {}, read, " ", send, " ", copy), status, list),
	);
	const report = (text) => (status.textContent = text);
	let last = null;

	async function run(options) {
		read.disabled = send.disabled = true;
		list.replaceChildren();
		try {
			last = await collect(options, report);
			list.append(...last.items.map((i) => el("li", { textContent: `${i.date} ${i.time} · ${i.text}` })));
			report(last.summary + (last.problem ? ` ⚠ ${last.problem}` : ""));
		} catch (err) {
			last = { items: [], summary: "", problem: `읽기 실패: ${err.message}` };
			report(last.problem);
		}
		read.disabled = false;
		send.disabled = last.items.length === 0;
		return last;
	}

	async function deliver() {
		send.disabled = true;
		const { summary, problem, items } = last;
		const r = await chrome.runtime.sendMessage({ type: "deliver", items, problem });
		report(r.error ? `보내기 실패: ${r.error}` : `${summary} 새로 저장 ${r.added}개.${problem ? ` ⚠ ${problem}` : ""}`);
		if (r.error) send.disabled = false;
	}

	read.addEventListener("click", async () => run(await chrome.runtime.sendMessage({ type: "options" })));
	send.addEventListener("click", deliver);
	copy.addEventListener("click", async () => {
		const { entries, unparsed } = readEntries(document.body);
		const sample = entries.find((e) => e.truncated) ?? entries[0];
		await navigator.clipboard.writeText(
			[
				`요약: ${status.textContent}`,
				`항목 ${entries.length}, 해석 실패 ${unparsed}, 날짜 모름 ${entries.filter((e) => !e.day).length}, 오늘 ${entries.filter((e) => e.day === daysAgo(0)).length}`,
				diagnosis,
				sample ? `카드:\n${skeleton(sample.card)}` : `본문:\n${skeleton(document.body).slice(0, 15000)}`,
			].join("\n\n"),
		);
		copy.textContent = "복사됨";
		setTimeout(() => (copy.textContent = "진단 정보 복사"), 1500);
	});
	document.body.append(host);

	// A tab the background script opened for the daily run collects and delivers by itself.
	chrome.runtime.sendMessage({ type: "options" }).then(async (options) => {
		if (!options.auto) return;
		await run(options);
		await deliver();
	});
})();
