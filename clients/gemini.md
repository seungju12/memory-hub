# Gemini 연결 (Google Docs + skill) — P3.5

Gemini 웹/앱은 MCP를 쓸 수 없다. 커스텀 MCP 앱은 미국·영어 개인 계정에서만 쓸 수 있다. 그래서 Google Docs를 거친다.

- **읽기**: Memory Hub가 5분마다 Drive `memory-hub/About Me` 문서를 D1 스냅샷으로 덮어쓴다. 바뀐 내용이 없으면 건너뛰고, 하루 1회는 무조건 다시 쓴다. 이 문서를 Gemini **skill**에 첨부한다.
- **Gem 대신 skill을 쓰는 이유**: 개인 계정의 Gem은 2026-11-17에 skill로 전환되면서 읽기 전용이 됐고, 12-17에 삭제된다.
- **2026-11-24 실측**:
  - `/` 없이 물어도 skill이 자동으로 쓰였다.
  - 첨부 문서를 고치면 새 대화에 반영됐다.
- **쓰기**: Chrome 확장이 하루 한 번 Google **내 활동**에서 내가 Gemini에 입력한 질문을 모두 읽어 Memory Hub로 보내고, AI 모델이 나에 대한 사실만 뽑아 `source=gemini`로 저장한다. 자세한 내용은 [4. 쓰기 경로](#4-쓰기-경로)를 본다.

## 1. Google Cloud 준비 (최초 1회)

1. <https://console.cloud.google.com> → 새 프로젝트 `memory-hub`
2. **APIs & Services → Library → Google Drive API → Enable**
3. **Google Auth Platform**(OAuth 동의 화면)
   - Audience: **External**
   - 앱 이름 `Memory Hub`, 지원 이메일·개발자 연락처는 본인
   - Data Access: 범위 `https://www.googleapis.com/auth/drive.file`만 추가. **non-sensitive** 범위라 검증이 필요 없다.
   - Branding: 홈페이지 URL(`https://github.com/<계정>/memory-hub`)과 개인정보처리방침 URL(`https://github.com/<계정>/memory-hub/blob/main/PRIVACY.md`)을 입력하고 저장. 비어 있으면 **Publish app** 버튼이 비활성화된다.
   - Audience → **Publish app → In production**
     > Testing 상태로 두면 refresh token이 **7일 뒤 만료**된다. 동기화가 `invalid_grant`로 실패하기 시작한다.
4. **Clients → Create client → Application type: Desktop app** → Client ID / Client secret 확인

## 2. 토큰 발급·문서 생성·secret 등록

```bash
cd ~/memory-hub && node scripts/google-setup.mjs
```

스크립트가 하는 일은 다음과 같다.
1. Client ID와 secret을 묻는다.
2. 로그인 URL을 출력한다. 브라우저에서 열어 승인한다. "확인되지 않은 앱" 경고가 나오면 **고급 → 이동**을 누른다. 본인 앱이다.
3. Drive에 `memory-hub/About Me` 문서를 만든다. `drive.file` 권한은 앱이 만든 파일만 고칠 수 있어서, 문서를 직접 만들면 안 된다.
4. 확인을 받은 뒤 Worker secret 4개(`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_ABOUT_DOC_ID`)를 stdin으로 등록한다. 값은 화면에 출력하지 않는다.

5분 안에 문서가 채워진다. 동기화 상태는 아래 명령으로 확인한다.

```bash
npx wrangler d1 execute memory-hub --remote --command "SELECT * FROM bridge_state"
```

## 3. Gemini skill

1. Gemini 웹 → skill 만들기
   - 이름: `About Me`
   - 파일: **Google Drive**에서 `memory-hub/About Me` 선택
   - 지침: 아래 블록
2. skill을 **켜 둔다**. 켜진 skill만 자동으로 쓰인다.
3. **활동 기록(Keep Activity)**을 켠다. 꺼져 있으면 skill이 Drive 문서를 읽지 못한다.

```markdown
# About Me

나(사용자)에 대한 장기 기억이 담긴 첨부 문서 `About Me`를 참고해 답한다.

- 나에 대한 질문이나 내 상황·선호가 답에 영향을 주는 요청이면 이 문서를 먼저 확인한다.
- 문서는 자동 생성되므로 수정하지 않는다. 문서에 없는 내용은 추측하지 말고 묻는다.
```

skill의 **설명** 칸은 자동 사용 여부를 정하는 기준으로 보이므로, 나에 대한 질문의 예("내 정보", "내 프로젝트")를 넣어 둔다.

## 4. 쓰기 경로

일반 대화까지 빠짐없이 모으려고 Gemini의 검색이 아니라 **내 활동의 원본 기록**을 읽는다. Windows 앱처럼 브라우저가 아닌 곳에서 한 대화도 이 기록에 남는다.

> **비공식 방식이다.** Google이 페이지를 바꾸면 멈추고, 실패하면 Chrome 알림이 뜬다. 약관(2026-07-30 시행)은 기계 판독용 지침을 어기는 자동 접근을 금지하는데, 내 활동 사이트에는 robots.txt가 없다(2026-12-19 확인). 허용한다는 문구도 없으므로 위험은 각자 판단한다.

### 4-1. Worker

32자 이상의 무작위 토큰을 만들어 `INGEST_TOKEN`으로 등록한다. 이 토큰으로는 질문을 보낼 수만 있고 기억은 읽을 수 없다.

```bash
openssl rand -hex 32
```

```bash
npx wrangler secret put INGEST_TOKEN
```

Cloudflare WAF 커스텀 룰로 경로를 제한했다면 `/ingest/gemini`를 허용 경로에 추가한다.

### 4-2. 확장

1. `chrome://extensions` → **개발자 모드** → **압축해제된 확장 프로그램을 로드합니다** → `extension/` 폴더
2. 확장 아이콘을 눌러 설정을 연다. 수신 주소(`https://<도메인>/ingest/gemini`), 토큰, **제외 키워드**(고객사명 등)를 넣고 저장한다.
3. <https://myactivity.google.com/product/gemini>에서 **최근 질문 읽기** → 내용 확인 → **보내기**
4. 문제가 없으면 설정에서 **하루 한 번 자동으로 수집**을 켠다.

### 4-3. 동작

- Chrome이 켜져 있으면 마지막 성공 후 20시간이 지났을 때 뒤쪽 탭에서 수집하고 닫는다. 꺼져 있던 기간은 다음에 이어서 가져온다.
- 잘리거나 날짜를 모르는 등 빠졌을 가능성이 있으면 성공으로 치지 않고, 다음에 같은 기간을 다시 읽는다. 이미 받은 질문은 서버가 걸러낸다.
- 예약·에이전트가 만든 항목, 제외 키워드가 든 질문은 보내지 않는다. 민감정보 패턴이 있는 질문은 서버가 내용을 저장하지 않는다.
- 질문 원문은 7일 뒤 지운다.
- 활동 기록을 끄거나 지운 대화는 가져올 수 없다. 무엇이 사실인지는 모델이 판단하므로 오판은 있을 수 있다.

보류되거나 거부된 사실 확인:

```bash
npx wrangler d1 execute memory-hub --remote --command "SELECT content, status, note FROM gemini_facts WHERE status IN ('확인 필요', '거부') ORDER BY id DESC"
```

### 4-4. 시도했지만 쓰지 않은 방법 (2026-12-19)

| 방법 | 결과 |
|---|---|
| 에이전트·일반 채팅이 문서에 기록 | 이전 대화를 요약 검색으로 찾아 빠뜨리는 것이 있고, 예약이 제시간에 실행되지 않았다 |
| skill·요청 사항의 `[MEMORY]` 규칙 | 관련 없는 주제에서는 적용되지 않거나 등록이 거부됐다 |
| Google Tasks | Tasks API에 할 일 전체 권한(`tasks`)만 있다 |
| Takeout 예약 | 빠짐없지만 2개월마다 한 번이다 |
| 커스텀 MCP 앱 | 미국·영어 한정. 한국에서 열리면 이 확장 대신 직접 연결한다 |
