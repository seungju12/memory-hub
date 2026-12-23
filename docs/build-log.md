# Memory Hub — 구축 기록

설계 초안(v0.1~v0.4)에서 지금 구조에 이르기까지의 구현 메모, 실측값, 버린 안, 문제 해결 과정이다. **지금 구조와 결정의 이유는 [architecture.md](architecture.md)**, 운영 절차는 [operations.md](operations.md)에 있다.

- 각 절은 **그 시점의 기록**이다. 나중에 바뀐 내용은 "이후 변경"으로 표시한다.
- 실측값에는 측정한 날짜나 단계를 붙였다. 모델이나 서비스가 바뀌면 다시 재야 한다.

## 1. 한눈에 보기

### 1.1 단계별 결과

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| **P0** 뼈대 ✅ (배포 완료, Bearer로 Claude Code 연결 중) | Stateless MCP 핸들러, 8개 도구, trigram FTS 검색, Bearer 토큰, CI + gitleaks | 로컬에서 저장·조회 검증, 테스트 20개 통과 |
| **P1** 인증 ✅ (배포 완료, 2026-11-20 claude.ai 커넥터 연결 확인) | OAuth 2.1 + GitHub 로그인 | claude.ai 커스텀 커넥터 연결 성공 |
| **P2** 검색 고도화 ✅ (2026-11-20 배포) | Vectorize + 임베딩 + 하이브리드 검색, 중복 감지 | 한국어 의미 검색 동작 |
| **P2.5** 초기 데이터 ✅ (2026-11-20, 프로필 8 + 기억 33) | Gemini Takeout → Claude Code 추출 → 검토 → import | 검토된 기억 일괄 저장 완료 |
| **P3** MCP 클라이언트 ✅ (2026-11-21) | **개인 도메인 전환**, Antigravity 연결, 공통 규칙 배포 | MCP 클라이언트 3곳에서 같은 기억 조회 |
| **P3.5** Bridge ✅ (2026-12-22) | 공용 renderer → Google Docs(Gemini)·Notion(Pickle) sink, Notion Inbox 수집, Gemini 쓰기 경로 검증 ([8절](#8-p35--bridge-gemini와-pickle)) | Gemini·Pickle이 About Me를 읽고, Inbox 기록이 D1에 반영됨 |
| **P4** 운영 ✅ (2026-12-22) | CI/CD, 백업, audit log, 레이트 리밋 | main 푸시 시 자동 배포 |
| **P5** 포트폴리오 ✅ (2026-12-22 기록 완성, PPT 보류) | 프로젝트 기록과 소개용 PPT. 저장소 밖에 비공개로 보관하며 데모 영상은 만들지 않음 ([11절](#11-결정과-열린-질문)) | 기록 완성. PPT는 필요할 때 제작 |

### 1.2 설계 초안의 변경 이력

최초 작성일은 2026-11-20이다. 역할 분담은 설계·구축 = Claude Code, 포트폴리오 문서 = Antigravity로 정했다. 처음부터 포트폴리오로 쓸 것을 목표에 넣어 설계 결정, 다이어그램, 테스트, 배포 자동화를 남기고 코드를 MIT 라이선스로 공개하기로 했다.

- v0.1: 최초 초안
- v0.2: Gemini 웹/앱 기준으로 변경, Pickle 연동 방식 확정(비 MCP 어댑터), 도메인 비교, Gemini 초기 데이터 이전 파이프라인, public 리포지토리 보안 정책 추가
- v0.3: Gemini 커스텀 앱 불가 확인 → 비 MCP 클라이언트(Gemini·Pickle)를 Google Drive 단일 저장소로 통합, 도메인은 P3 직전 구매, 데이터 추출은 Claude Code로 확정
- v0.4: 외부 저장소를 클라이언트별로 분리 — **Gemini → Google Docs, Pickle → Notion** (원본은 D1 하나 유지). Gem 문서 갱신은 즉시 반영되는 것으로 확인
- v1.0 (2026-12-22): 운영 중인 구조로 다시 쓰고, 과정 기록을 이 문서로 분리

### 1.3 초안과 달라진 점

| 초안 | 실제 | 이유 |
|---|---|---|
| `McpAgent`(Durable Object) | 요청마다 새로 만드는 stateless 핸들러 | 세션 상태가 필요 없음 ([2절](#2-p0--뼈대)) |
| 중복 기준 유사도 0.9 | 0.7 | 같은 뜻의 문장이 약 0.75 ([4절](#4-p2--검색-고도화)) |
| 쓰기 후 5분 디바운스 + `ctx.waitUntil` | 5분 cron + hash 비교 | 디바운스에는 Durable Object나 Queue가 필요 ([8절](#8-p35--bridge-gemini와-pickle)) |
| Inbox 30분마다 수집 | 10분마다 3행 | 서브요청 50개 한도 (8절) |
| 스냅샷 약 3~5천 자 | 약 4,500자 | 범위 안에서 값을 확정. 문서가 커지면 응답 품질과 속도가 떨어짐 |
| CLI 토큰은 해시만 저장 | Worker secret에 값을 두고, 비교할 때 양쪽을 hash | 바꾼 이유는 기록이 없음. hash로 비교하면 길이 차이가 드러나지 않음 |
| `sync_state` 테이블(외부 문서 ID, 커서) | `bridge_state`(hash, 마지막 성공·확인 시각, 오류) | 문서 ID는 secret으로, 진행 상태는 Notion 행의 `상태`로 관리 |
| Gemini 쓰기: Google Tasks Inbox | Chrome 확장 + 내 활동 | "일반 대화 전부, 자동" 조건 (8절) |
| Gemini 읽기: 전용 Gem | skill + Google Docs | 개인 계정의 Gem 종료 (8절) |
| Drive·Docs·Tasks API | Drive API만 | Markdown 업로드로 문서 전체 교체 (8절) |
| MCP Resources(`memory://profile`, `memory://recent`), Prompt(`load_me`) | 도구만 제공 | 구현하지 않음. 같은 역할은 `get_context`가 한다 |
| R2 백업 | private GitHub 저장소 | 결제 수단 등록 불필요, 원본과 다른 회사에 보관 ([9절](#9-p4--운영)) |
| pre-commit `gitleaks` | CI의 `gitleaks` + GitHub Push protection | 저장소에 pre-commit 설정은 없음 (2026-12-22 확인) |
| 비목표: 대화 원문 전체 자동 수집 | Gemini 질문만 자동 수집, 최대 7일 보관 | Gemini에는 저장할 내용을 스스로 골라 보낼 방법이 없음 (8절) |

---

## 2. P0 — 뼈대

- **MCP SDK v2(`@modelcontextprotocol/server`) + `agents`의 stateless `createMcpHandler`** 사용. 요청마다 서버를 새로 만들어 Durable Object가 필요 없음 → 구조 단순화, 무료 한도 절약. 2025년 프로토콜 클라이언트도 레거시 호환 경로로 처리됨
- **검색**: FTS5 `trigram` 토크나이저 + 검색어별 부분 일치 점수. 형태소 분석기 없이 한국어 검색 가능, 조사(을/를/에서 등)는 검색어에서 제거
- **중복 감지**: P0은 정규화 후 완전 일치만. 의미 유사도 중복은 P2(Vectorize)에서
- **`source`**: P0에서는 도구 인자로만 받음. P1에서 OAuth 클라이언트 정보로 자동 기록하도록 바꿈
- **도구 8개**로 시작했다. 9번째 `get_history`는 P4에서 추가
- **CI에서 겪은 문제**: secret은 `wrangler types`가 `.dev.vars`에서만 읽으므로 CI의 타입 검사가 실패 → `src/env.d.ts`에 직접 선언. 테스트용 가짜 토큰을 gitleaks가 비밀로 오인 → 실행 중에 조립하도록 변경

### 호스팅 후보 비교 (설계 시점)

| 후보 | 장점 | 단점 | 판단 |
|---|---|---|---|
| **Cloudflare Workers + D1 + Vectorize** | 콜드스타트 거의 없음, MCP·OAuth 공식 SDK 존재, DB·벡터·임베딩·Cron까지 한 벤더 무료 | 벤더 종속, Workers 런타임 제약 | ✅ **채택** |
| Supabase(Postgres+pgvector) + Edge Functions | SQL 표준, pgvector | 무료 프로젝트 7일 비활성 시 일시정지 | 대안 |
| Render / Railway / Fly.io | 일반 Node/Python 서버 그대로 | 무료 티어 슬립·축소, 콜드스타트 | 탈락 |
| Vercel + Neon/Upstash | MCP 어댑터 존재 | 서비스 3개 조합, 함수 실행시간 제한 | 대안 |

> 개인 1인 사용량은 Workers·D1·Vectorize·Workers AI 무료 할당 안에 충분히 들어오는 것으로 판단. 정확한 한도는 구축 시점에 공식 가격 페이지로 재확인.

---

## 3. P1 — 인증

- **`@cloudflare/workers-oauth-provider` 1.x의 `OAuthProvider`(단일 Worker)** 사용. `/mcp`만 보호 API, 나머지(`/authorize`, `/callback`, `/health`)는 기본 핸들러
- **Confused deputy 방지**: DCR로 아무 클라이언트나 등록할 수 있으므로, GitHub로 보내기 전에 **클라이언트별 승인 페이지**를 항상 거침. 라이브러리의 `beginConsent/approveConsent`(브라우저 바인딩 `__Host-` 쿠키, 1회용 핸들, `frame-ancestors 'none'`)와 `beginUpstream/finishUpstream`(승인 후에만 생기는 `state`, 브라우저 바인딩) 사용. 승인 기억(remember consent)은 쓰지 않음 — 새 클라이언트 연결 시에만 뜨고, 이후엔 refresh 토큰으로 유지되므로 불편이 작음
- **GitHub**: PKCE(S256) 사용, scope 없음(공개 프로필의 숫자 `id`만 필요). GitHub 토큰은 ID 확인 후 버림 → 서버는 GitHub API 권한을 보유하지 않음. 허용 판정은 바뀔 수 있는 `login`이 아닌 **숫자 ID**로
- **Bearer 토큰 병행**: `resolveExternalToken`으로 `MCP_TOKEN`을 계속 허용 (CLI 대안). secret을 지우면 OAuth 전용
- **`source` 자동 기록**: 승인 시 OAuth 클라이언트 이름(예: "Claude" → `claude`)을 grant props에 저장 → 도구 인자에 `source`가 없으면 이 값 사용
- **CIMD 지원**: 최신 MCP 인증 스펙의 Client ID Metadata Document도 허용 (`global_fetch_strictly_public` 호환성 플래그 필요)
- **토큰 수명**: access 1시간, refresh 30일(사용 시 연장)
- **`PUBLIC_BASE_URL`**: OAuth 메타데이터의 resource/issuer와 GitHub callback에 사용 → P3 도메인 전환 시 vars + GitHub OAuth App callback만 변경

---

## 4. P2 — 검색 고도화

- **`SemanticIndex` 인터페이스로 분리** (`src/search/semantic.ts`): 실제 구현은 Workers AI `@cf/baai/bge-m3`(1024차원) + Vectorize(cosine, `category` 메타데이터 인덱스). core는 인터페이스만 알아서 테스트는 메모리 내 가짜 구현으로 의미 검색 동작까지 검증
- **장애 시 키워드로 대체**: 임베딩·Vectorize 호출이 실패해도 저장·검색은 계속됨. 실패한 기억은 `embedded_at = NULL`로 남고 **30분 cron 백필**이 다시 처리 (P2 이전 기억도 같은 경로로 색인)
- **하이브리드 검색**: 키워드(trigram) 결과와 벡터 결과를 각각 `limit×2`개 뽑아 RRF(k=60)로 병합. 유사도 0.5 미만 벡터 결과는 잡음으로 버림. 결과에 `match: ["keyword","semantic"]`, `similarity` 표시
- **의미 중복**: 완전 일치 검사 → 벡터 유사도 ≥ 0.7 후보가 있으면 저장하지 않고 `status: "similar"` + 후보 반환. **카테고리를 가리지 않고** 검사(같은 사실이 다른 카테고리로 저장되는 경우 방지). 다른 사실이면 `allow_similar: true`로 다시 저장
- **기준값 실측** (bge-m3, 한국어): 같은 사실의 다른 표현 ≈ 0.75, 관련 있지만 다른 사실 ≈ 0.54~0.61, 관련 검색어→기억 ≈ 0.53~0.60, 무관한 검색어의 최고점 ≈ 0.47 → 중복 0.7, 검색 하한 0.5. 같은 주제의 긴 결정 기록끼리는 0.70까지 올라가는 오탐이 확인됨(P0 결정 ↔ P2 결정) → `allow_similar`로 저장, 이 값은 문자열 `"true"`도 허용(오래된 도구 목록을 가진 클라이언트 대응). Worker 로그에 상위 점수(내용 제외)를 남겨 계속 조정 가능
- **벡터 동기화**: 내용·태그·카테고리가 바뀔 때만 재임베딩(중요도만 바뀌면 생략), `forget` 시 벡터 삭제. 임베딩 텍스트에 태그를 포함
- **테스트 설정 분리**: AI·Vectorize 바인딩은 로컬에서 실행할 수 없어 `tests/wrangler.test.jsonc`에서 제외 (HTTP 수준 테스트는 키워드 대체 경로를 검증)

---

## 5. P2.5 — 초기 데이터 이전 (Gemini → Memory Hub)

**원칙: 대화 원문은 서버에 올리지 않는다. 로컬에서 "사실"만 추출하고, 사람이 검토한 뒤 넣는다.**

```mermaid
flowchart LR
    A["Google Takeout<br/>Gemini 앱 데이터 선택<br/>형식: JSON"] --> B["로컬 파서<br/>MyActivity.json → 대화 단위 재구성"]
    B --> C["사실 추출<br/>Claude Code가 로컬에서<br/>후보 기억 생성 (카테고리·중요도 포함)"]
    C --> D["사람 검토<br/>review.md / CSV에서 채택·수정·삭제"]
    D --> E["일괄 import<br/>remember 경로로 저장<br/>source=import:gemini-takeout"]
    G["Gemini '저장된 정보'<br/>(Saved info) 수동 복사"] --> D
```

1. **내보내기**: takeout.google.com → Gemini 앱(또는 내 활동 → Gemini 앱) 선택 → 형식을 **JSON**으로 변경 (기본값은 HTML)
2. **파싱**: Takeout 결과는 대화 아카이브가 아니라 **활동 로그(이벤트 배열)** 형태라서 시간순으로 묶어 대화 단위로 재구성
3. **추출**: 대화 묶음별로 "나에 대한 사실/선호/프로젝트/결정"만 뽑아 후보 목록 생성 (중복은 이 단계에서 1차 병합)
4. **검토**: 후보를 사람이 확인 — 민감 정보 제거, 오래된 정보 정리
5. **import**: 검토된 항목만 일괄 저장. `source`로 출처를 남겨서 나중에 롤백 가능
6. Gemini의 **저장된 정보(Saved info)** 는 Takeout에 없을 수 있으니 직접 복사해서 4단계에 합침

### 5.1 추출에 쓸 LLM: Claude Code로 결정

| 항목 | Claude Code (로컬) | Gemini API 무료 티어 |
|---|---|---|
| 추가 비용·설정 | 없음 (이미 사용 중, API 키 불필요) | API 키 발급, 호출 스크립트 작성 필요 |
| 개인정보 | 기존에 쓰던 서비스 범위 안에서 처리 | **무료 티어는 입력 데이터가 Google 제품 개선에 쓰일 수 있음** (약관 재확인 필요) |
| 처리 방식 | 대화형 — 애매한 항목을 바로 물어보고 검토까지 한 흐름으로 진행 | 배치 — 결과를 따로 검토해야 함 |
| 대용량 처리 | 대화 수천 개면 여러 세션으로 나눠야 함 | 레이트 리밋 안에서 자동 배치 가능 |
| 포트폴리오 | "AI 에이전트로 데이터 이전 자동화" 사례 | 일반적인 스크립트 |

→ **Claude Code**로 진행. 데이터 양이 너무 많으면 1차로 키워드/기간 필터링해서 줄인 뒤 추출.

- Takeout 원본과 중간 산출물은 `data/` 폴더에 두고 **`.gitignore`로 커밋 금지** (public 리포지토리이므로)
- 삭제된 대화나 활동 저장이 꺼져 있던 기간의 대화는 복구 불가

### 5.2 구현 메모와 결과

- Takeout `내 활동 → Gemini 앱` JSON은 활동 4,448건(2025-07 ~ 2026-11). `title`이 사용자 질문, `details` URL이 대화 ID → 대화 861개·질문 3,869개로 재구성 (`scripts/import-gemini/parse.py`)
- 나에 대한 사실은 대부분 **사용자 질문**에 있으므로 1인칭·생활·업무 키워드로 335개만 추리고 로그·코드 붙여넣기는 제외 (`filter.py`) → Claude Code가 읽고 Gemini "저장된 정보" + Gemini의 자기 요약 답변과 합쳐 후보 작성
- 검토 파일(`data/review.md`, gitignore)에서 민감·제3자 정보는 기본 체크 해제, 성적인 내용·건강 증상·가족 소득·주문번호 등은 후보에서 아예 제외. 최종 반영 여부는 사용자가 결정
- import는 `remember`/`set_profile`과 같은 서비스 계층, `source=import:gemini-takeout` (`import_review.py`, 기본 dry run)
- **Vectorize 쓰기 지연 확인**: upsert 후 색인 반영까지 1~3분 걸림(33개 일괄 저장 시 약 3분). 그 사이엔 의미 검색·의미 중복 감지가 새 기억을 못 봄 → 키워드 검색과 완전 일치 중복 검사가 보완. 대량 import 직후의 중복 검사는 키워드 기준으로만 동작한다는 점에 유의

---

## 6. 도메인 선택: `*.workers.dev`와 개인 도메인 비교

P3에서 전환을 마쳤다. 아래는 결정할 때의 비교다.

| 항목 | `workers.dev` 기본 도메인 | 개인 도메인 (Cloudflare Registrar 등) |
|---|---|---|
| **비용** | 0원 | 연 약 1~2만 원 (`.com` 기준, 원가 판매. `.dev`·`.kr` 등은 TLD별 상이) |
| **설정 난이도** | 즉시 사용 | 도메인 구매 + Cloudflare 존 연결 + Custom Domain 설정 (약 30분) |
| **WAF / 방화벽 규칙** | 존 단위 보안 규칙(WAF 커스텀 룰, 레이트 리밋 룰) 적용 불가 → 앱 코드에서 직접 처리 | 무료 플랜에서도 WAF 커스텀 룰·레이트 리밋 룰·Bot Fight Mode 등을 엣지에서 적용 가능 |
| **Cloudflare Access** | 지원 (Worker 단위) | 호스트명 단위로 더 세밀하게 적용 가능 |
| **URL 노출** | `<워커명>.<계정 서브도메인>.workers.dev` 형태라 계정 서브도메인이 드러남. 추측 가능성 다소 높음 | 원하는 이름. 계정 정보 노출 없음 |
| **이전성 (중요)** | 호스팅을 바꾸면 URL이 바뀜 → MCP 클라이언트 설정 + OAuth Redirect URI 전부 재등록 | 백엔드를 바꿔도 URL 유지 → 클라이언트 재설정 불필요 |
| **신뢰도 / 포트폴리오** | 개발용 느낌 | `mcp.내도메인.com` — 데모·문서에 보기 좋음 |
| **Cloudflare 권장** | 개인·취미 프로젝트용 | 프로덕션 용도 권장 |
| **리스크** | 거의 없음 | 갱신 누락 시 도메인 만료 → 서비스 중단·도메인 탈취 위험 (자동 갱신 필수) |

**결정: P2까지 `workers.dev`, P3 시작 직전에 개인 도메인 구매·전환**

- **P0~P2를 `workers.dev`로 해도 문제 없음**: 보안 핵심(OAuth, 단일 사용자 허용, 앱 레벨 레이트 리밋)은 도메인과 무관하게 동일하게 적용되고, 이 단계에 연결되는 클라이언트는 Claude Code·Claude 둘뿐이라 나중에 다시 등록하는 비용이 작음
- **전환 시 할 일** (체크리스트로 관리)
  1. 도메인 구매 (Cloudflare Registrar 권장 — DNS·Worker 연결이 한 곳에서 끝남, **자동 갱신 ON**)
  2. Worker에 Custom Domain 연결 (`mcp.<도메인>`)
  3. GitHub OAuth App의 callback URL 변경
  4. Claude 커넥터, Claude Code 설정의 URL 교체
  5. 엣지 보안 규칙 추가 (WAF 커스텀 룰: `/mcp`·`/authorize` 외 경로 차단, 레이트 리밋 룰)
  6. `workers.dev` 라우트 비활성화 (우회 경로 차단)
- **구매 시점을 늦추면 안 되는 경우**: P3.5에서 이메일 Inbox(`inbox@<도메인>`)를 쓰기로 하면 도메인이 필수
- URL은 코드에 하드코딩하지 않고 환경변수(`PUBLIC_BASE_URL`)로 두어 전환을 설정 변경만으로 끝낸다

> **이후 변경**: 앱 레벨 레이트 리밋은 P4에서 구현했다. 이메일 Inbox는 쓰지 않는다. 커스텀 룰의 허용 경로는 7절의 목록에 `/ingest/gemini`가 추가됐다.

---

## 7. P3 — 개인 도메인과 MCP 클라이언트

- **도메인**: Cloudflare Registrar에서 `.dev` 구매(자동 갱신 ON). 연 3달러 미만의 숫자 `.xyz`(1.111B Class)도 검토했으나 포트폴리오·브랜드 용도로 개인 이름 계열 `.dev` 채택. Worker는 `routes[].custom_domain`으로 `mcp.<도메인>`에 연결(DNS 레코드·인증서 자동), 전환은 `PUBLIC_BASE_URL` + GitHub OAuth App callback 변경만으로 끝남
- **전환 순서**: Custom Domain 추가(이때 `workers.dev` 유지) → 클라이언트 URL 교체·GitHub callback 변경 → WAF 적용·검증 → `workers_dev: false`. 기존 OAuth 토큰은 audience가 옛 URL이라 claude.ai 커넥터는 제거 후 재등록
- **엣지 보안 (무료 플랜)**
  - Custom rule(Block): `/mcp`·`/authorize`·`/callback`·`/token`·`/register`·`/health`·`/.well-known/oauth-*` 외 경로 차단
  - Rate limiting rule: 인증 4개 경로, IP당 10초 20회 초과 시 10초 차단(실측: 병렬 80회 중 64회 429). `/mcp`는 제외 — claude.ai 요청은 Anthropic 공용 egress IP에서 오므로 IP 기준 제한이 정상 사용을 막을 수 있음(앱 레벨 제한은 P4)
  - 레이트 리밋 식을 Custom rule로 잘못 넣으면 인증 경로가 **항상 403**(이벤트 `source: firewallCustom`) → OAuth 전체가 막힘. 레이트 리밋이면 `429`/`source: ratelimit`
  - `workers_dev: false`로 WAF 우회 경로 제거 (`*.workers.dev` → 404)
- **Antigravity**: 앱 본체(`language_server.exe`)가 Windows에서 돌아 **WSL 원격으로 써도 설정은 Windows 홈 기준**. 전역 MCP 설정은 `~/.gemini/config/mcp_config.json`(원격 키는 `url`, 예전 `serverUrl`도 허용, `headers` 지원), 전역 규칙은 `~/.gemini/GEMINI.md`. Antigravity 에이전트가 안내한 `~/.gemini/antigravity/mcp_config.json`은 구버전 경로로 읽히지 않음. 설정은 앱 재시작 시 로드
- **`source` 기록**: Bearer 연결(Claude Code, Antigravity)은 OAuth 클라이언트 이름이 없어 자동 기록이 안 됨 → 공통 규칙에 클라이언트별 `source` 지정 줄 추가 (`clients/rules.md`)

> **이후 변경**: P3.5에서 `/ingest/gemini`를 WAF 허용 경로에 추가했다. 2026-12-22에 확인한 결과 허용 목록에 없는 경로는 403, `/ingest/gemini`는 Worker까지 도달한다(GET에 405).

---

## 8. P3.5 — Bridge (Gemini와 Pickle)

### 8.1 저장소 선택

| 확인 사항 | 결과 |
|---|---|
| Gemini 커스텀 MCP 앱 ("Add a custom app") | ❌ 사용자 계정에 메뉴 없음 (지역·언어·구독 조건으로 추정) |
| Gemini ↔ Notion | ❌ Gemini Connected Apps 디렉터리에 Notion 없음 |
| Gemini ↔ Google Drive/Docs | ✅ 기본 지원 (Google Workspace 연동, Gem 지식 파일). 첨부 문서 갱신 시 **즉시 반영** 확인 |
| Pickle ↔ Notion | ✅ Pickle Connections에서 공식 지원 |

**결정: 클라이언트마다 가장 자연스럽게 연결되는 저장소를 쓴다 — Gemini는 Google Docs, Pickle은 Notion.**

- 하나로 합치는 것(v0.3)은 "Pickle이 Google Docs를 읽을 수 있다"는 확인되지 않은 가정에 기대야 했음
- 원본이 D1 하나이고 외부 저장소는 파생 보기라서, 저장소를 분리해도 **데이터 일관성에는 영향이 없음**
- 비용은 sink 코드 하나와 토큰 하나가 더 느는 정도. renderer(스냅샷 생성)는 공유
- Pickle 쪽은 Notion 데이터베이스를 Inbox로 쓸 수 있어 구조화된 쓰기(제목·카테고리·처리 상태)가 쉬움

> **이후 변경**: 커스텀 MCP 앱은 개인 계정에도 있지만 미국·영어 한정으로 확인됐다. Gem은 skill로 바뀌었다(8.3절).

### 8.2 성능·기능 영향 분석 (설계 시점)

| 항목 | 영향 | 이유 |
|---|---|---|
| MCP 클라이언트(Claude 등) 응답 속도 | 없음 | Bridge Sync는 Cron/백그라운드(`ctx.waitUntil`)로 돌고 MCP 요청 경로에 끼지 않음 |
| 무료 한도 | 미미 | Cron 하루 수십 회 + Google/Notion API 호출 수십 회 수준 (Notion API 레이트 리밋 초당 약 3회 이내) |
| 비 MCP 클라이언트의 최신성 | 최대 수 분 지연 | 디바운스(5분) 이후 반영. Gem은 문서 갱신을 즉시 반영 |
| 비 MCP 클라이언트의 검색 능력 | 제한 | `recall`(의미 검색)을 못 쓰고 스냅샷에 든 내용만 앎 → 스냅샷 구성이 품질을 좌우 |
| 데이터 일관성 | 유지 | 원본은 D1 하나, 외부 저장소는 파생 보기 + 대기열 |

> **이후 변경**: 디바운스와 `ctx.waitUntil` 대신 cron만 쓴다. cron 실행은 하루 약 620회다(5분 288 + 10분 144 + 10분 144 + 30분 48). 대부분은 바뀐 것이 없어 D1만 읽고 끝난다.

### 8.3 구현 메모

- **renderer** (`src/bridge/renderer.ts`): 프로필 + 내보내기 대상(중요도 ≥ 4 또는 `profile`·`preference`)을 중요도·최신순으로 약 4,500자 안에서 고르고, 섹션(선호 → 진행 중인 일 → 결정 → 배경 정보) 순으로 배치. 넘친 개수는 "N개 생략, 추측 금지" 문구로 표시. 내용만으로 만든 `hash`가 같으면 sink 쓰기를 건너뜀(`bridge_state` 테이블)
- **디바운스 대신 5분 cron**: Workers에서 디바운스는 Durable Object/Queue가 필요해 단순화. 5분마다 렌더링해 hash가 바뀐 경우에만 쓰므로 반영 지연은 최대 5분으로 설계와 같고, 하루 1회 강제 재작성(안전망)도 같은 cron에서 처리. Inbox 수집은 10분 cron. cron은 각각 별도 호출이라 서브요청 한도를 따로 씀 (무료 플랜 계정당 cron 5개)
- **서브요청 50개 한도(무료, D1 호출 포함)**: Notion 페이지를 블록 수십 개 대신 섹션당 제목 + 여러 줄 문단 1개(약 10~13블록)로 구성 → 갱신 1회 = 목록 1 + 추가 1 + 삭제 ~13. 새 내용을 먼저 추가하고 옛 블록을 지워 빈 페이지가 보이는 순간이 없고, 중간 실패 시 다음 실행이 정리함. Inbox는 행당 약 8개(D1·임베딩·Vectorize·Notion)라 실행당 3행
- **Notion API `2026-03-11`**: DB 행 조회는 `POST /v1/data_sources/{id}/query` → secret에 데이터베이스 ID가 아닌 **data source ID**를 넣음. 429는 `Retry-After` ≤ 5초면 1회 재시도, 아니면 다음 cron에 맡김
- **Inbox 상태값**: 설계의 대기/처리됨/거부에 `중복`, `확인 필요`(의미 유사 후보가 있어 보류, 후보 ID 기록)를 추가. 민감정보 거부 시 Notion 원문은 사용자가 직접 삭제하도록 안내
- 설정 방법: `clients/pickle.md`
- **Gemini: Gem → skill (2026-11)**: 개인 계정의 Gem은 2026-11-17부터 읽기 전용, 12-17 삭제(skill로 자동 전환). skill에 Drive 문서를 첨부하는 방식으로 바꿈. 실측(2026-11-24): `/` 없이도 skill이 자동 사용됨, 첨부 문서 수정이 새 대화에 반영됨
- **Google Docs sink** (`src/bridge/google.ts`): Drive `files.update`(uploadType=media)로 Markdown을 기존 Google Doc에 올리면 변환되어 문서 전체가 교체됨 → Docs API 없이 1회 동기화 = 서브요청 2개(토큰 갱신 + 업로드). 범위는 `drive.file`(non-sensitive, 앱이 만든 파일만) → 문서는 `scripts/google-setup.mjs`가 생성. OAuth 앱은 **In production**으로 게시(Testing이면 refresh token 7일 만료)
- **Gemini 쓰기 경로 = 브라우저 확장 → `/ingest/gemini` → 사실 추출** (`extension/`, `src/gemini/`): 필수 조건이 "일반 대화 전부, 자동"이라 Gemini 자체 검색(누락 확인됨) 대신 내 활동의 원본 질문을 읽음. 확장은 전용 쓰기 토큰(`INGEST_TOKEN`)만 가짐. Worker는 질문을 `gemini_prompts`에 최대 7일 보관하고, cron 1회에 "질문 10개 추출" 또는 "사실 3개 저장" 중 하나만 처리(서브요청 50개 한도). 추출 실패 시 하나씩 재시도
- **추출 모델 = `gemma-4-26b`, 생각 끔**: 지어낸 한국어 질문 24개(사실 12, 함정 12)를 5회 반복해 놓침 0, 오탐 0. 생각을 켜면 15회 중 2회가 출력 한도를 다 쓰고 답을 못 냄. 상대 시점("다음 달")은 말한 날짜 기준의 연월로 바꿔 저장. 예문이 적어 실제 대화에서의 정확도는 운영하며 확인
- **커스텀 MCP 앱**: Gemini 개인 계정에서 공식 지원되지만 미국·영어 한정 → 조건이 풀리면 `mcp.<도메인>/mcp`를 직접 연결하는 것이 최선

> **이후 변경**: 위의 "질문 24개" 측정은 첫 프롬프트 기준이다. 실제 대화로 고친 과정은 8.5절에 있다.

### 8.4 Gemini 쓰기 경로: 검증한 후보

설계 때는 다음 순서로 검증하기로 했다.

1. Gemini의 Google Tasks 연동으로 `Memory Inbox` 할 일 목록에 항목 추가 (Tasks API는 개인 계정에서도 사용 가능)
2. Gemini 응답을 Google Docs로 내보내기 → Bridge가 `memory-hub/` 폴더의 새 문서를 수집
3. 위 방법이 모두 안 되면: Gem 지침에 "새로 알게 된 사실은 대화 끝에 `[MEMORY]` 블록으로 정리"하게 하고, 사용자가 Claude 등에서 저장 (수동)

세 가지 모두 "일반 대화 전부를 자동으로" 조건을 채우지 못했다. 다른 방법까지 포함한 결과는 다음과 같다(2026-12-19).

| 방법 | 결과 |
|---|---|
| 에이전트·일반 채팅이 문서에 기록 | 이전 대화를 요약 검색으로 찾아 빠뜨리는 것이 있고, 예약이 제시간에 실행되지 않음 |
| skill·요청 사항의 `[MEMORY]` 규칙 | 관련 없는 주제에서는 적용되지 않거나 등록이 거부됨 |
| Google Tasks | Tasks API에 할 일 전체 권한(`tasks`)만 있음 |
| Takeout 예약 | 빠짐없지만 2개월마다 한 번 |
| 커스텀 MCP 앱 | 미국·영어 한정. 한국에서 열리면 확장 대신 직접 연결 |
| **Chrome 확장이 내 활동의 질문을 읽음** | **채택.** 비공식 방식이라 Google이 페이지를 바꾸면 멈춤. 약관 검토는 [clients/gemini.md](../clients/gemini.md#4-쓰기-경로) |

### 8.5 사실 추출 모델과 프롬프트

**모델 비교** (2026-12-19, 지어낸 한국어 질문 24개: 사실 12, 함정 12)

| 모델 | 결과 |
|---|---|
| `gemma-4-26b` | 사실 12개 모두 찾음, 오탐 0 → **채택** |
| `mistral-small` | 오탐 3 |
| `gpt-oss-20b` | 영어로 답함 |

생각(thinking)을 켜면 15회 중 2회가 8,000토큰을 다 쓰고 답을 내지 못했고, 출력 토큰도 약 25배 들었다. 그래서 끈다.

**프롬프트 개선** (2026-12-22)

| 문제 | 고친 방법 | 측정 |
|---|---|---|
| 질문 일부를 건너뛰고 답함 | 질문마다 "자기에 대해 말한 부분"(`self`)을 먼저 옮겨 쓰게 하고, 빠진 질문이 있으면 답 전체를 버리고 재시도 | 지어낸 질문 72개 × 5회에서 놓침 170개 중 0개 (이전 80개 중 6개) |
| 첫 실제 질문 70개에서 업무 문제 해결의 상황 설명, AI에게 시킨 일, 남을 위해 쓴 글까지 저장 | "몇 주 이상 그대로이고, 다른 주제의 대화에서도 답을 바꿀 만한 것"으로 사실의 정의를 좁히고 제외 목록 추가 | 실제 질문의 업무 관련 오탐 0 (이전에는 실행마다 5개 이상), 지어낸 질문의 사실 72개 중 72개 유지 |

**확장 0.1.1** (2026-12-22): 닫히지 않은 세부정보 창 때문에 이미 읽은 전문을 버리던 문제를 고쳤다. 읽지 못한 질문은 한 번 더 시도한다. 앞부분이 같은 다른 질문의 창을 잘못 읽지 않도록, 새로 열렸거나 내용이 바뀐 창만 인정한다.

---

## 9. P4 — 운영

- **배포**: CI와 같은 워크플로의 `deploy` job이 `test`·`secrets-scan` 뒤에 실행. secret은 `main`만 쓸 수 있는 Environment `production`에 두어 PR 코드가 읽을 수 없음. 실제 설정은 예시 파일의 자리표시자를 채워 생성 → 예시와 운영 설정이 어긋나지 않음. 커밋 SHA를 버전 태그로 넣고 `/health`가 이를 보여 주므로 "새 코드가 실제로 떠 있는지"까지 확인
- **백업 위치 = private GitHub 저장소** (R2 대신): 결제 수단 등록이 필요 없고, 원본과 다른 회사에 보관됨. 워크플로도 private 저장소에서 실행 → deploy key가 필요 없음
- **`wrangler d1 export` 실측 (2026-12-22)**: (1) FTS5 가상 테이블이 있으면 전체 export가 실패 → 테이블을 지정해 데이터만 export하고 스키마는 `migrations/`로 복원. (2) 암호화 전 파일의 1시간짜리 서명 링크를 출력 → 공개 로그에 남으면 유출이므로 출력을 숨김
- **매번 복원 확인**: 암호화 전에 빈 로컬 D1에 복원해 행 수와 FTS 행 수를 비교. 실패하면 백업 파일을 만들지 않음
- **audit log**: 기록 자체는 P0부터 있었음. P4에서 변경과 기록을 `db.batch` 한 트랜잭션으로 묶고, 프로필의 이전 값을 추가하고, 조회 도구 `get_history`를 추가
- **레이트 리밋**: Workers Rate Limiting 바인딩, 토큰 해시당 1분 100회. 토큰 검증 뒤에 세고, 바인딩 장애 시에는 통과시킴(접근 통제가 아니라 폭주 방지가 목적). 운영 실측: 집계가 몇 초 늦게 반영되어 몇 초 안에 몰린 160회는 모두 통과했고, 초당 약 8회로 이어진 요청은 약 10초 뒤부터 대부분(약 75%) 429
- **문서만 바뀐 푸시는 배포 생략** (2026-12-22): 직전 푸시가 아니라 **마지막으로 성공한 배포**와 비교한다. 배포가 실패한 뒤 문서만 푸시해도 빠진 코드가 배포되게 하기 위해서다. 비교 기준을 모르면 배포하는 쪽을 택한다. secret 검사는 항상 실행한다

---

## 10. 확인 기록 (2026-12-22, 문서 v1.0 작성 시점)

| 항목 | 결과 |
|---|---|
| 테스트 | Worker 86개, 확장 9개 통과. 타입 검사 통과 |
| 배포 | `/health`의 커밋이 `main`의 최신 커밋과 같음 |
| Bridge | Notion·Google Docs 동기화와 Gemini 처리 모두 `last_error` 없음. 내용이 같을 때 쓰기를 건너뛰는 것 확인 |
| 백업 | 수동 실행 1회 성공(암호화 파일 약 23KB). **월요일 정기 실행은 아직 한 번도 돌지 않음** |
| GitHub | Secret scanning과 Push protection 켜짐. `main` 브랜치 보호 규칙은 없음 |
| 엣지 | 허용 목록 밖의 경로 403 확인. 레이트 리밋 규칙은 P3에서 측정한 뒤 다시 재지 않음 |

## 11. 결정과 열린 질문

### 결정된 사항 (P3.5까지의 요약)

- Gemini는 **웹/앱** 기준 (CLI 아님). 커스텀 MCP 앱은 미국·영어 한정 → 읽기는 **skill + Google Docs**, 쓰기는 **Chrome 확장 + 내 활동** (P3.5)
- 비 MCP 클라이언트는 저장소 분리: **Gemini → Google Docs(처음에는 Gem, 지금은 skill)**, **Pickle → Notion** (원본은 D1 하나, 공용 renderer)
- Gem 첨부 문서 갱신은 즉시 반영됨 (사용자 확인)
- 초기 데이터는 **Gemini Takeout** → **Claude Code**로 로컬 추출 → 검토 → import
- 도메인: P2까지 `workers.dev`, **P3에서 개인 도메인(`.dev`, Cloudflare Registrar)으로 전환 완료**, `workers.dev` 비활성화
- 리포지토리: **코드만 GitHub public**, 데이터·백업은 비공개

### P5 범위 변경 (2026-12-22)

- 처음 계획은 ADR 정리, 다이어그램, 데모 영상을 Antigravity에 넘기는 것이었다. 결정의 이유와 다이어그램은 [architecture.md](architecture.md) v1.0에 담았고, **데모 영상은 계획에서 뺐다**
- 결과물은 프로젝트 기록과 소개용 PPT 두 개다. 기록은 시작한 이유, 직접 판단한 것, AI에 맡긴 것, 배운 점처럼 코드와 이 문서만으로 알 수 없는 내용을 인터뷰로 남긴다. 기술 설명은 다시 쓰지 않고 이 저장소의 문서를 가리킨다
- 둘 다 **비공개로 보관**하고 이 저장소에 넣지 않는다. 공개할 일이 생기면 그때 다듬는다
- 다른 프로젝트에도 다시 쓸 수 있게 특정 AI에 묶이지 않는 공통 프롬프트로 만든다

### 개발 종료 (2026-12-23)

프로젝트 기록이 완성되고 PPT는 필요할 때 만들기로 해서 **개발을 마치고 운영으로 넘어갔다**. 종료 시점에 Worker 테스트 86개, 확장 테스트 9개, 타입 검사가 통과했고 `/health`가 정상이며 Bridge 3개에 `last_error`가 없었다.

운영하며 볼 것:
- 첫 정기 백업(2026-12-28 03:17 KST)이 성공하는지
- Gemini 사실 추출의 정확도(아래 3번)
- Gemini가 한국 개인 계정에서 커스텀 MCP를 지원하면 임시로 쓰는 Chrome 확장을 직접 연결로 바꾸기

### 열린 질문

1. ~~Gemini가 Inbox에 쓸 수 있는 경로~~ → P3.5에서 결정: Chrome 확장 + 내 활동 ([8.4절](#84-gemini-쓰기-경로-검증한-후보))
2. ~~Pickle이 Notion 데이터베이스에 정해진 형식(내용·카테고리·상태)으로 안정적으로 기록하는지?~~ → 실사용에서 정상 동작을 사용자가 확인(2026-12-22). 그 전까지의 기록: 수집 경로는 테스트 행으로 확인(2026-11-24). 그 뒤 11-25~11-30에 `source=pickle` 기억 5개가 더 저장됐지만, Pickle이 직접 쓴 행인지 사람이 넣은 행인지는 DB만으로 구분할 수 없었음
3. Gemini 질문의 사실 추출 정확도 — 실제 질문 70개와 지어낸 예문으로 조정(2026-12-22). 운영하며 저장된 `source=gemini` 기억을 보고 계속 조정
4. 화면 사진만 첨부한 Gemini 질문은 내용을 읽을 수 없음 (확장은 글자만 수집)

## 12. 참고 자료

- Pickle: [What is Pickle?](https://www.pickle.com/help/start/what-is-pickle), [Help](https://www.pickle.com/help)
- Gemini 커스텀 MCP: [docstash.ai](https://docstash.ai/blog/gemini-custom-mcp-connectors), [usecarly.com](https://www.usecarly.com/blog/gemini-mcp/), [Medium (Google Cloud)](https://medium.com/google-cloud/supercharging-the-gemini-app-with-custom-mcp-connectors-skills-and-live-github-access-d82c6cca5d85) — 서드파티 자료, 공식 도움말로 재확인 필요
- Gemini 연결 앱 목록(Notion 없음): [usecarly.com – Gemini Connectors](https://www.usecarly.com/blog/gemini-connectors/)
- Gemini 데이터 내보내기: [Download your Gemini Apps data (Google)](https://support.google.com/gemini/answer/16920332)
- Cloudflare 도메인: [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
