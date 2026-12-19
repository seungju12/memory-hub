const $ = (id) => document.getElementById(id);

async function show() {
	const s = await chrome.storage.local.get({ endpoint: "", token: "", exclude: "", auto: false, lastSuccess: 0, lastError: "" });
	for (const k of ["endpoint", "token", "exclude"]) $(k).value = s[k];
	$("auto").checked = s.auto;
	$("last").textContent = `마지막 성공: ${s.lastSuccess ? new Date(s.lastSuccess).toLocaleString("ko-KR") : "없음"}${s.lastError ? ` · 최근 문제: ${s.lastError}` : ""}`;
}

$("form").addEventListener("submit", async (e) => {
	e.preventDefault();
	const endpoint = $("endpoint").value.trim();
	// Only this one site is ever allowed; must be asked for directly in the click.
	const granted = await chrome.permissions.request({ origins: [`${new URL(endpoint).origin}/*`] });
	if (!granted) return void ($("status").textContent = "이 주소로 보낼 권한이 거부되어 저장하지 않았습니다.");
	await chrome.storage.local.set({ endpoint, token: $("token").value.trim(), exclude: $("exclude").value, auto: $("auto").checked });
	$("status").textContent = "확인 중…";
	const { error } = await chrome.runtime.sendMessage({ type: "check" });
	$("status").textContent = error ? `저장했지만 연결 실패: ${error}` : "저장했고 연결도 정상입니다.";
});
show();
