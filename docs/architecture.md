# Memory Hub — 아키텍처 (v1.0)

> 여러 AI 클라이언트(Claude, Claude Code, Antigravity, Gemini 웹/앱, Pickle)가 **"나에 대한 정보"를 하나의 저장소에서 공유**하게 하는 개인용 메모리 시스템이다. 중심은 Cloudflare에서 도는 원격 MCP 서버 하나다.

- 기준일: 2026-12-22, 운영 중인 구조(P0~P4 완료)를 설명한다
- 구현 과정, 실측값, 버린 안: [build-log.md](build-log.md)
- 배포·백업·복구 절차: [operations.md](operations.md)
- 클라이언트별 설정 방법: [clients/](../clients/)

---

## 1. 목표와 비목표

AI 서비스마다 기억이 따로 쌓이면 같은 설명을 반복해야 하고, 서비스끼리 아는 내용이 어긋난다. Memory Hub는 기억을 서비스 밖의 한곳에 두고 모두가 그것을 읽고 쓰게 한다.

### 목표
1. **원본은 하나**: 프로필, 선호, 진행 중인 일, 결정을 D1 데이터베이스 한곳에 저장한다
2. **클라이언트 무관**: MCP(AI가 외부 도구를 쓰는 표준 프로토콜)를 지원하면 직접 연결하고, 지원하지 않으면 **Bridge**가 그 클라이언트가 읽을 수 있는 문서로 연결한다
3. **무료 운영**: Cloudflare 무료 플랜의 한도 안에서 동작하도록 설계한다. 비용은 도메인뿐이다
4. **본인만 접근**: 개인 정보이므로 허용된 한 사람만 통과시킨다
5. **공개 가능한 코드**: 코드는 public, 데이터와 백업은 비공개로 분리한다

### 비목표
- 다중 사용자, SaaS화
- 자체 웹 UI
- **대화 기록 보관소**: 오래 남기는 것은 "나에 대한 사실"뿐이다. 예외로 Gemini 질문은 사실을 뽑기 위해 원문을 자동 수집하지만, 최대 7일만 보관하고 지운다([3.3절](#33-gemini-쓰기-경로))

---

## 2. 전체 구조

```mermaid
flowchart LR
    subgraph Native["MCP 직접 연결 (읽기·쓰기)"]
        C1["Claude<br/>웹·데스크톱·모바일"]
        C2["Claude Code"]
        C3["Antigravity"]
    end

    subgraph NonMCP["MCP 미지원 (Bridge 경유)"]
        C4["Gemini 웹/앱"]
        EXT["Chrome 확장<br/>하루 1회"]
        C5["Pickle"]
    end

    EDGE["엣지 WAF<br/>허용 경로 외 차단<br/>인증 경로 IP 제한"]
    GH["GitHub 로그인<br/>본인 ID만 허용"]

    subgraph CF["Cloudflare Worker (하나)"]
        AUTH["OAuth 2.1 / Bearer 검증<br/>+ 토큰별 레이트 리밋"]
        MCP["/mcp<br/>stateless MCP 서버<br/>도구 9개"]
        ING["/ingest/gemini<br/>쓰기 전용"]
        CRON["cron 4개<br/>스냅샷·Inbox<br/>Gemini·색인"]
        CORE["core 서비스 계층<br/>검증·중복 검사·이력"]
    end

    subgraph DATA["Cloudflare 데이터·AI"]
        D1[("D1<br/>원본 + 전문 검색")]
        VEC[("Vectorize<br/>벡터 색인")]
        AI["Workers AI<br/>bge-m3 임베딩<br/>gemma-4-26b<br/>사실 추출"]
        KV[("KV<br/>OAuth 토큰")]
    end

    subgraph EXTN["외부 저장소 (파생 사본·대기열)"]
        GDOC["Google Docs<br/>About Me"]
        ACT["Google 내 활동<br/>Gemini 질문 기록"]
        NPAGE["Notion<br/>About Me 페이지"]
        NINBOX["Notion<br/>Memory Inbox"]
    end

    C1 & C2 & C3 --> EDGE --> AUTH
    AUTH <--> GH
    AUTH --- KV
    AUTH --> MCP --> CORE
    CORE <--> D1
    CORE <--> VEC
    CORE --> AI

    CRON --> CORE
    CRON --> AI
    CRON -->|스냅샷| GDOC
    CRON -->|스냅샷| NPAGE
    NINBOX -->|수집| CRON

    GDOC -->|읽기| C4
    C4 -->|자동 기록| ACT
    ACT --> EXT --> EDGE
    AUTH --> ING --> D1
    NPAGE -->|읽기| C5
    C5 -->|쓰기| NINBOX
```

구조를 이해하는 데 필요한 원칙은 세 가지다.

1. **원본은 D1뿐이다.** Google Docs와 Notion의 `About Me`는 D1에서 만들어 낸 사본이고, Vectorize는 다시 만들 수 있는 색인이다. 외부 저장소가 늘어도 원본은 갈라지지 않는다.
2. **기억을 저장하는 길은 하나다.** MCP 도구, Notion Inbox, Gemini 사실 추출, 초기 데이터 이전이 모두 `src/core/memory.ts`의 `remember`를 거친다. 그래서 민감 정보 검사, 중복 검사, 변경 이력이 어디서나 똑같이 적용된다.
3. **AI 기능이 멈춰도 저장과 검색은 된다.** 임베딩이나 벡터 검색이 실패하면 키워드 검색으로 대체하고, 빠진 색인은 cron이 나중에 채운다.

### 핵심 결정과 이유

| 결정 | 이유 | 대가 |
|---|---|---|
| **Cloudflare Workers + D1 + Vectorize + Workers AI** | 서버, DB, 벡터, 임베딩, cron을 한 곳에서 무료 플랜으로 쓸 수 있다. 콜드 스타트가 거의 없고 MCP·OAuth 라이브러리가 있다 | 벤더 종속. 무료 플랜은 실행 1회당 서브요청 50개로 제한된다 |
| **Stateless MCP 서버** (Durable Object 없음) | 요청마다 서버를 새로 만들어도 충분하다. 모든 상태가 D1에 있다 | 세션이 필요한 MCP 기능은 쓰지 않는다 |
| **MCP를 못 쓰는 클라이언트는 문서로 연결** | Gemini와 Pickle이 이미 읽을 수 있는 저장소를 쓰면 클라이언트를 바꿀 필요가 없다 | 스냅샷에 든 내용만 알고, 반영이 몇 분 늦다 |
| **개인 도메인** | 호스팅을 옮겨도 URL이 유지되고, 엣지 WAF와 레이트 리밋 규칙을 쓸 수 있다 | 연간 도메인 비용, 만료 관리 |
| **백업을 별도 private GitHub 저장소에** | 원본과 다른 회사에 보관되고, 결제 수단 등록이 필요 없다 | 주 1회라 최근 변경은 D1 Time Travel에 의존한다 |

호스팅 후보 비교는 [build-log 2절](build-log.md#2-p0--뼈대), 도메인 비교는 [build-log 6절](build-log.md#6-도메인-선택-workersdev와-개인-도메인-비교)에 있다.

---

## 3. 클라이언트 연결

| 클라이언트 | 연결 방법 | 인증 | 읽기 | 쓰기 |
|---|---|---|---|---|
| Claude (웹·데스크톱·모바일) | Custom connector에 `/mcp` 등록 | OAuth 2.1 | MCP | MCP |
| Claude Code | `claude mcp add --transport http` | OAuth 또는 Bearer | MCP | MCP |
| Antigravity | `mcp_config.json`의 `url` + `headers` | Bearer | MCP | MCP |
| Gemini 웹/앱 | skill에 `About Me` 문서 첨부, Chrome 확장 | Google 계정 / 쓰기 전용 토큰 | Google Docs | 내 활동 → 확장 → `/ingest/gemini` |
| Pickle | Notion 연결 | Notion 계정 | Notion 페이지 | Notion `Memory Inbox` |

### 3.1 저장소를 클라이언트별로 나눈 이유

Gemini와 Pickle을 저장소 하나로 묶지 않고 **각자 기본으로 지원하는 저장소**에 연결했다.

- **Gemini는 Google Docs**: 확인 당시 Gemini의 연결 앱 목록에 Notion이 없었고, Drive 문서는 기본으로 첨부할 수 있다. Gemini의 커스텀 MCP 앱은 미국·영어 개인 계정에서만 쓸 수 있다.
- **Pickle은 Notion**: Pickle이 공식으로 지원한다. 데이터베이스를 쓸 수 있어 내용, 카테고리, 처리 상태를 나눠 기록하기 좋다.

외부 저장소는 사본이나 대기열일 뿐이라 둘로 나눠도 원본은 갈라지지 않는다. 늘어나는 것은 저장소별 연결 코드와 인증 정보다. 스냅샷을 만드는 코드는 함께 쓴다.

### 3.2 Bridge 설계

Bridge는 Worker의 cron으로 돌며 MCP 요청을 처리하는 경로에는 끼지 않는다.

| cron (UTC) | 하는 일 | 1회 처리량 |
|---|---|---|
| `*/5 * * * *` | `About Me` 스냅샷을 Google Docs와 Notion에 쓰기 | 내용이 바뀐 경우만 |
| `*/10 * * * *` | Notion `Memory Inbox`의 새 행을 기억으로 저장 | 3행 |
| `5,15,25,35,45,55 * * * *` | Gemini 질문에서 사실 추출, 또는 추출된 사실 저장 | 질문 10개 또는 사실 3개 |
| `*/30 * * * *` | 벡터가 없는 기억을 다시 색인 | 50개 |

cron을 나눈 이유는 **실행 하나마다 서브요청 한도(D1 호출 포함 50개)를 따로 쓰기 때문**이다. 처리량이 작은 것도 같은 이유다.

**스냅샷 (D1 → 외부)**

- **담는 내용**: 프로필 전체, 그리고 중요도 4 이상이거나 카테고리가 `profile`·`preference`인 기억. 외부 서비스에 복제되는 정보를 줄이기 위한 기준이다.
- **분량**: 약 4,500자. 중요도, 최신순으로 채우고 넘친 개수는 문서 끝에 "생략됨, 추측하지 말 것"으로 알린다. 문서가 길면 응답 품질과 속도가 떨어지기 때문이다.
- **바뀐 경우만 쓰기**: 내용으로 만든 hash가 지난번과 같으면 건너뛴다. 안전망으로 하루 1회 전체 재생성한다.
- **쓰기 방식**: Google Docs는 Markdown 업로드 한 번으로 문서 전체를 바꾼다. Notion은 새 블록을 먼저 추가하고 옛 블록을 지워, 빈 페이지가 보이는 순간이 없다.
- **장애 격리**: 한쪽이 실패해도 다른 쪽은 계속한다. 오류는 `bridge_state.last_error`에 남고 다음 cron이 다시 시도한다.

"쓰기 직후 5분 대기(디바운스)" 대신 5분 cron을 쓴다. Workers에서 디바운스를 하려면 Durable Object나 Queue가 필요한데, 반영 지연은 어느 쪽이든 약 5분으로 같다.

**Inbox (외부 → D1)**

Pickle이 Notion에 행을 추가하면 cron이 `remember`로 저장하고 결과를 행의 `상태`에 적는다.

| 상태 | 뜻 |
|---|---|
| `대기` 또는 비어 있음 | 아직 처리하지 않음 |
| `처리됨` | 기억으로 저장됨 |
| `중복` | 같은 기억이 이미 있음 |
| `확인 필요` | 의미가 비슷한 기억이 있어 보류. 다른 사실이면 사람이 Claude 등에서 저장 |
| `거부` | 비어 있거나 민감 정보로 판단됨 |

Gemini에서 추출한 사실도 같은 코드(`src/bridge/inbox.ts`)와 같은 상태값을 쓴다. MCP 클라이언트라면 모델이 그 자리에서 병합 여부를 정하지만, cron에는 판단할 상대가 없으므로 비슷한 기억은 저장하지 않고 보류한다.

### 3.3 Gemini 쓰기 경로

Gemini에는 "저장할 만한 것만 골라 보내게" 할 믿을 만한 방법이 없었다. 지침을 줘도 주제에 따라 적용되지 않았고, 이전 대화를 스스로 찾게 하면 빠뜨렸다. 그래서 Google이 자동으로 남기는 **내 활동의 질문 원본**을 읽는다.

```mermaid
sequenceDiagram
    participant A as Google 내 활동
    participant E as Chrome 확장
    participant W as Worker /ingest/gemini
    participant D as D1
    participant J as cron (10분)
    participant M as Workers AI (gemma-4-26b)

    E->>A: 하루 1회 질문 읽기
    Note over E: 제외 키워드가 든 질문,<br/>자동 생성 항목 제거
    E->>W: 질문 전송 (쓰기 전용 토큰)
    W->>D: gemini_prompts에 저장
    Note over W,D: 이미 받은 질문은 무시<br/>민감 정보가 있으면 원문을 남기지 않음
    J->>D: 읽지 않은 질문 최대 10개
    J->>M: 사용자에 대한 사실만 추출
    M-->>J: 질문별 결과 (JSON)
    J->>D: gemini_facts에 대기 상태로 저장
    J->>D: 다음 실행에서 3개씩 remember로 저장
    Note over J,D: 질문 원문은 받은 지 7일이 지나면 삭제
```

- **빠뜨리지 않는 것이 우선이다.** 확장은 끝까지 읽지 못한 실행을 성공으로 치지 않고, 다음에 같은 기간을 다시 읽는다. 추출 결과에 빠진 질문이 하나라도 있으면 답 전체를 버리고 재시도한다.
- **한 질문이 전체를 막지 않는다.** 추출이 실패한 질문은 하나씩 다시 시도하고, 5번 실패하면 더 시도하지 않는다.
- **비공식 방식이다.** Google이 페이지를 바꾸면 멈추며, 이때 확장이 Chrome 알림을 띄운다. 커스텀 MCP 앱을 쓸 수 있게 되면 직접 연결로 바꾸는 것이 낫다.

검토했지만 쓰지 않은 방법과 모델 비교는 [build-log 8절](build-log.md#8-p35--bridge-gemini와-pickle)에 있다.

---

## 4. 데이터 모델 (D1)

스키마의 원본은 [`migrations/`](../migrations/)다.

| 테이블 | 역할 | 주요 열 |
|---|---|---|
| `memories` | 기억 한 건 = 사실 하나 | `id`(ULID), `content`(최대 2,000자), `category`, `tags`(JSON, 최대 10개), `source`, `importance`(1~5, 기본 3), `created_at`, `updated_at`, `deleted_at`, `embedded_at` |
| `profile` | 이름, 언어처럼 잘 바뀌지 않는 정보 (key-value) | `key`, `value`, `updated_at` |
| `memories_fts` | 키워드 검색용 FTS5 가상 테이블. 트리거가 `memories`와 맞춘다 | `content`, `tags` |
| `audit_log` | 모든 기억·프로필 변경 이력 | `memory_id`, `action`, `source`, `diff`(JSON), `at` |
| `bridge_state` | Bridge 작업별 상태 (`notion`, `google-docs`, `gemini-activity`) | `sink`, `hash`, `synced_at`, `checked_at`, `last_error` |
| `gemini_prompts` | Gemini 질문 대기열 | `id`(내용의 hash), `said_on`, `text`(7일 뒤 `NULL`), `received_at`, `extracted_at`, `attempts` |
| `gemini_facts` | 질문에서 뽑은 사실과 처리 결과 | `prompt_id`, `category`, `content`, `status`, `note`, `at` |

- **카테고리**: `profile`, `preference`, `project`, `decision`, `knowledge`, `todo`
- **`source`**: 어느 클라이언트가 썼는지(`claude`, `claude-code`, `antigravity`, `gemini`, `pickle`, `import:gemini-takeout` 등). 도구 인자가 우선이고, 없으면 OAuth 클라이언트 이름을 쓴다. Bearer 연결은 이름이 없어서 클라이언트 규칙으로 직접 지정하게 한다.
- **`deleted_at`**: 지우기는 소프트 삭제다. 검색에서는 빠지지만 내용과 이력은 남는다.
- **`embedded_at`**: `NULL`이면 벡터가 없거나 오래됐다는 뜻이고, 30분 cron이 다시 색인한다.
- **변경과 이력은 한 트랜잭션**: `db.batch`로 묶어, 이력 기록에 실패하면 변경도 취소된다.

D1 밖의 상태는 두 가지다. **Vectorize**에는 기억 ID, 1024차원 벡터, `category`만 있고, **KV**에는 OAuth 클라이언트, 승인, 토큰이 있다.

---

## 5. MCP 인터페이스

엔드포인트는 `/mcp`(Streamable HTTP) 하나이고, **도구 9개**만 제공한다. Resources와 Prompts는 없다. 도구 설명은 모델 호환성을 위해 영어로, 기억 내용은 한국어로 쓴다.

| 도구 | 하는 일 | 파라미터 |
|---|---|---|
| `get_context` | 대화 시작용 묶음: 프로필, 중요 기억(중요도 4 이상, 최대 20개), 최근 기억(최대 10개), 주제 관련 기억(최대 10개) | `topic?` |
| `recall` | 하이브리드 검색 | `query`, `category?`, `limit?` |
| `remember` | 기억 저장. 중복이나 비슷한 기억이 있으면 저장하지 않고 알려 줌 | `content`, `category`, `tags?`, `importance?`, `source?`, `allow_similar?` |
| `update_memory` | 기존 기억 수정 (준 항목만) | `id`, `content?`, `category?`, `tags?`, `importance?`, `source?` |
| `forget` | 소프트 삭제 | `id`, `reason?`, `source?` |
| `list_memories` | 최신순 목록 | `category?`, `since?`, `limit?` |
| `get_profile` | 프로필 조회 | 없음 |
| `set_profile` | 프로필 설정, `null`이면 삭제 | `key`, `value`, `source?` |
| `get_history` | 변경 이력 조회 (지운 기억 포함) | `memory_id?`, `profile_key?`, `since?`, `limit?` |

---

## 6. 클라이언트 행동 규칙

서버가 있어도 AI가 부르지 않으면 소용이 없다. 그래서 같은 규칙을 두 곳에 둔다.

- **서버의 MCP instructions** (`src/mcp/server.ts`): 연결한 클라이언트에 자동으로 전달된다
- **클라이언트의 전역 지침**: 원본은 [`clients/rules.md`](../clients/rules.md)이고, 각 클라이언트의 지침 위치에 붙여 넣는다

핵심은 네 가지다. 대화를 시작할 때 `get_context`를 부른다. 오래 남을 사실을 알게 되면 `remember`로 저장한다. 기존 기억과 모순되면 새로 만들지 말고 `update_memory`로 고친다. 비밀번호나 API 키 같은 민감 정보는 저장하지 않는다.

Gemini skill의 지침은 [`clients/gemini.md`](../clients/gemini.md), Pickle의 지침은 [`clients/pickle.md`](../clients/pickle.md)에 있다.

---

## 7. 검색과 중복 처리

### 하이브리드 검색 (`recall`)

키워드 검색은 고유 명사에 강하지만 다르게 표현한 문장을 놓치고, 의미 검색은 그 반대다. 둘을 함께 쓴다.

1. **키워드**: 검색어를 나누고 한국어 조사(을, 를, 에서 등)를 뗀 형태도 더해, 부분 일치한 검색어 수로 점수를 매긴다. FTS5 `trigram` 색인을 쓰므로 형태소 분석기가 필요 없다.
2. **의미**: 검색어를 `bge-m3`로 임베딩해 Vectorize에서 찾는다. 유사도 0.5 미만은 버린다.
3. **병합**: 두 결과를 RRF(순위의 역수를 더하는 방식, k=60)로 합친다. 서로 단위가 다른 점수를 직접 비교하지 않아도 된다.

### 중복 처리 (`remember`)

1. **완전 일치**: 같은 카테고리에 대소문자와 공백만 다른 기억이 있으면 `duplicate`를 반환한다.
2. **의미 유사**: 카테고리와 관계없이 유사도 0.7 이상인 기억이 있으면 저장하지 않고 `similar`와 후보를 반환한다.
3. **판단은 모델이 한다**: 같은 사실이면 `update_memory`로 합치고, 다른 사실이면 `allow_similar: true`로 다시 저장한다.

자동으로 합치지 않는 이유는 비슷한 문장이 서로 다른 사실일 수 있어서다. 기준값은 한국어 기억으로 실측해 정했다.

| 비교 대상 | `bge-m3` 유사도 |
|---|---|
| 같은 사실의 다른 표현 | 약 0.75 |
| 관련 있지만 다른 사실 | 약 0.54~0.61 |
| 관련 검색어와 기억 | 약 0.53~0.60 |
| 무관한 검색어의 최고점 | 약 0.47 |

새 벡터가 검색에 반영되기까지 1~3분이 걸린다. 그 사이에는 키워드 검색과 완전 일치 검사만 새 기억을 찾는다.

---

## 8. 배포와 백업

```mermaid
flowchart LR
    subgraph PUB["public 저장소 (코드)"]
        PUSH["main 푸시"] --> SCAN["secrets-scan<br/>항상 실행"]
        PUSH --> CHG{"문서 외<br/>변경 있음?"}
        CHG -->|예| TEST["타입 검사·테스트"]
        CHG -->|아니오| SKIP["배포 생략"]
        SCAN & TEST --> DEP["D1 마이그레이션<br/>→ 배포<br/>→ 스모크 테스트"]
    end
    subgraph PRIV["private 저장소 (백업)"]
        WEEK["매주 월요일 03:17 KST"] --> EXP["D1 export"]
        EXP --> REH["빈 로컬 D1에<br/>복원해 확인"]
        REH --> ENC["gzip + age 암호화<br/>→ 커밋"]
    end
    DEP --> CF["Cloudflare"]
    CF --> EXP
```

- **배포 확인까지 자동이다.** 스모크 테스트는 `/health`가 방금 푸시한 커밋을 보여 주는지, 토큰 없는 `/mcp`가 401인지 확인한다.
- **설정의 원본은 `wrangler.example.jsonc` 하나다.** 배포할 때 자리표시자를 GitHub secret의 실제 값으로 채우므로, 공개된 예시와 운영 설정이 어긋나지 않는다.
- **마이그레이션이 코드보다 먼저 적용된다.** 그래서 실행 중인 이전 버전이 깨지지 않게 "추가 먼저, 삭제는 다음 배포" 순서로 쓴다.
- **복원되는 백업만 남긴다.** 암호화 전에 복원해 보고, 비어 있거나 검색 색인 수가 맞지 않으면 파일을 만들지 않는다.
- **백업 대상은 `memories`, `profile`, `audit_log`다.** 검색 색인과 벡터는 다시 만들 수 있고, Gemini 질문은 7일 보관 원칙 때문에 제외한다.

---

## 9. 보안

### 인증

```mermaid
sequenceDiagram
    participant C as MCP 클라이언트
    participant W as Memory Hub
    participant U as 사용자 브라우저
    participant G as GitHub

    C->>W: 클라이언트 등록 (DCR 또는 CIMD)
    C->>U: 로그인 페이지 열기
    U->>W: GET /authorize
    W-->>U: 승인 페이지 (앱 이름, 권한을 받을 곳)
    U->>W: 허용
    W-->>U: GitHub로 이동 (PKCE, scope 없음)
    U->>G: 로그인
    G-->>U: /callback으로 이동
    U->>W: 인증 코드
    W->>G: 토큰 교환 후 사용자 ID 조회
    Note over W: 허용된 숫자 ID인지 확인<br/>GitHub 토큰은 저장하지 않음
    W-->>C: Memory Hub의 인증 코드 (브라우저 경유)
    C->>W: 토큰 발급 (/token)
    C->>W: /mcp 호출
```

- **승인 페이지를 항상 거친다.** 누구나 클라이언트를 등록할 수 있으므로, 승인 없이 GitHub로 넘기면 공격자의 클라이언트가 사용자의 로그인 상태를 이용할 수 있다(confused deputy).
- **숫자 ID로 판정한다.** GitHub 사용자 이름은 바뀔 수 있다.
- **토큰 수명**: access 1시간, refresh 30일(쓰면 연장). KV에는 토큰이 hash로만 저장된다.

토큰은 용도별로 나눈다.

| 토큰 | 할 수 있는 일 | 보관과 검증 |
|---|---|---|
| OAuth access token | `/mcp` 전체 | KV에 hash로 저장 |
| `MCP_TOKEN` (CLI용 대안) | `/mcp` 전체 | Worker secret. 양쪽을 hash한 뒤 상수 시간으로 비교. 없거나 16자 미만이면 이 경로는 닫힌다 |
| `INGEST_TOKEN` (Chrome 확장) | `/ingest/gemini`에 질문 보내기만 | 위와 같은 방식으로 비교. 32자 미만이면 닫힌다 |

### 방어 계층

| 계층 | 조치 |
|---|---|
| 엣지 (Cloudflare 존 설정) | 허용 목록 밖의 경로 차단, 인증 경로는 IP당 10초 20회 제한. `workers.dev` 주소를 꺼서 우회 경로를 없앰 |
| 앱 | 토큰당 1분 100회. `/mcp`는 IP로 제한하지 않는데, claude.ai의 요청이 공용 IP에서 오기 때문이다. 근사치로 세며, 제한 기능이 고장 나면 통과시킨다(접근 통제가 아니라 폭주 방지용) |
| 입력 | 기억 내용과 프로필 값에서 API 키, 토큰, 개인 키, 카드번호, 주민등록번호, 비밀번호 패턴을 찾으면 저장 거부 |
| 외부 권한 | Google은 앱이 만든 파일만 접근하는 `drive.file`, Notion은 연결을 허용한 페이지와 데이터베이스만, GitHub는 scope 없음 |
| 외부 복제 | 스냅샷에는 [3.2절](#32-bridge-설계)의 기준을 넘은 기억만 담음 |
| 비밀 관리 | 운영 값은 Worker secret, 배포 값은 `main`만 쓸 수 있는 GitHub Environment `production` |

엣지 규칙은 Cloudflare 대시보드에만 있고 이 저장소의 코드로 관리하지 않는다. 경로를 새로 만들면 허용 목록에도 추가해야 한다.

### public 저장소 정책

- **커밋하지 않는 것**: `wrangler.jsonc`, `.dev.vars`, `.env*`, `data/`, `backups/`. `wrangler.jsonc`의 D1·KV ID는 비밀은 아니지만 공개할 이유가 없어 예시 파일만 커밋한다
- **비밀 유출 방지**: GitHub Secret scanning과 Push protection, CI의 `gitleaks`
- **개인 식별 정보**: 허용 사용자 ID, 도메인 등은 코드가 아니라 secret으로 넣는다
- **테스트 데이터**: 실제 기억이 아닌 가짜 데이터만 쓴다
- **비밀을 실수로 커밋하면**: 이력 수정보다 키 폐기와 재발급이 먼저다

데이터 처리 방침은 [PRIVACY.md](../PRIVACY.md)에 있다.

---

## 10. 저장소 구조와 기술 스택

```
memory-hub/
├── src/
│   ├── index.ts            # 진입점: 라우팅, OAuth 설정, cron 분배
│   ├── auth/               # GitHub 로그인·승인 페이지, Bearer 비교, 레이트 리밋
│   ├── mcp/server.ts       # MCP 도구 9개
│   ├── core/               # 저장·검색·이력 서비스 계층, 민감 정보 검사, ULID
│   ├── search/semantic.ts  # 임베딩, 벡터 검색, RRF, 기준값
│   ├── bridge/             # 스냅샷 생성(renderer)·동기화(sync), Google Docs, Notion, 공용 Inbox
│   └── gemini/             # 질문 수신, 사실 추출(모델·프롬프트)
├── extension/              # Gemini 질문을 모으는 Chrome 확장
├── migrations/             # D1 스키마
├── scripts/                # 배포 설정 생성, 스모크 테스트, Google 설정, 이력 조회
│   ├── backup/             # 백업·복구, private 저장소용 워크플로
│   └── import-gemini/      # Takeout 초기 데이터 이전 (로컬 실행)
├── clients/                # 클라이언트별 설정 방법과 공통 규칙
├── tests/                  # Worker 테스트
├── docs/                   # 이 문서, 구축 기록, 운영 가이드
├── .github/workflows/      # CI/CD
└── wrangler.example.jsonc  # Worker 설정의 원본
```

- **언어·런타임**: TypeScript, Cloudflare Workers
- **MCP·인증**: `@modelcontextprotocol/server` v2, `agents`의 `createMcpHandler`, `@cloudflare/workers-oauth-provider`, Zod
- **데이터·AI**: D1(FTS5), Vectorize, KV, Workers AI(`bge-m3`, `gemma-4-26b`)
- **외부 API**: Google Drive, Notion, GitHub OAuth
- **테스트·배포**: Vitest, Node 테스트 러너(확장), GitHub Actions, age(백업 암호화)

AI와 Vectorize는 로컬에서 실행할 수 없다. 그래서 core는 `SemanticIndex` 인터페이스만 알고, 테스트는 메모리 안의 가짜 구현을 끼워 의미 검색까지 검증한다.

---

## 11. 알려진 한계

- **스냅샷 클라이언트는 전체 기억을 모른다.** Gemini와 Pickle은 `recall`을 쓸 수 없다. Gemini에서 추출한 사실은 중요도 3으로 저장되므로, `profile`·`preference`가 아니면 중요도를 올리기 전까지 스냅샷에 나오지 않는다.
- **Gemini 사실 추출은 틀릴 수 있다.** 저장된 `source=gemini` 기억을 보며 계속 조정한다. 사진만 첨부한 질문은 내용을 읽을 수 없다.
- **Pickle이 Inbox를 형식에 맞게 쓰는지는 실사용으로 확인하는 중이다.** 수집 경로 자체는 테스트 행으로 확인했다.
- **지워도 흔적이 남는다.** `forget`한 내용은 변경 이력과 이전 백업에 남는다. Gemini에서 뽑은 사실 문장도 `gemini_facts`에 기한 없이 남는다.
- **민감 정보 검사는 패턴 방식이다.** 정해진 형식만 잡고, 태그와 삭제 사유는 검사하지 않는다.
- **주간 정기 백업은 아직 첫 실행 전이다.** 수동 실행으로 export, 복원 확인, 암호화까지는 확인했다(2026-12-22).
