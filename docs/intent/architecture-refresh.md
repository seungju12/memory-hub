# 의도: 아키텍처 문서 최신화

확정일: 2026-12-22 (사용자 확인 완료). 새 세션은 이 파일을 읽고 작업한다.

> **완료 (2026-12-22)**: v1.0과 build-log를 `main`에 반영했다. 아래는 작업 전에 확정한 원문이며, 그 뒤 두 가지가 달라졌다.
> - 문서만 바뀐 푸시는 이제 `secrets-scan`만 실행하고 테스트와 운영 배포를 건너뛴다
> - P5에서 데모 영상을 뺐다. 바뀐 범위는 [build-log 11절](../build-log.md#11-결정과-열린-질문)에 있다

## 확정된 의도

- **결과물**
  - `docs/architecture.md` v1.0: 지금 운영 중인 구조와 핵심 결정의 이유. 다이어그램, 클라이언트 연결, Bridge, 데이터 모델, 검색, 보안, 배포·백업
  - `docs/build-log.md` (신규): P0~P4 구현 메모, 실측값, 버린 안, 문제 해결 과정
- **독자**: 평소에는 본인. P5에서 Antigravity가 포트폴리오의 근거로 사용. 필요하면 지원서에 본문을 그대로 첨부
- **지금 하는 이유**: P4까지 끝나 구조가 안정됐고, P5의 원본이 될 문서가 설계 초안(v0.4) 상태로 남아 있음
- **성공 기준**
  - 본문의 모든 서술이 현재 코드·설정과 일치한다
  - 처음 보는 사람도 본문만으로 구조와 결정 이유를 이해할 수 있다
  - 기존 문서의 실측값과 결정 근거가 하나도 사라지지 않는다
- **제약**
  - public 저장소: 실제 도메인, 리소스 ID, 이름, 회사·고객사명을 넣지 않는다
  - 한국어로 작성한다
  - 확인하지 못한 내용은 확인된 것처럼 쓰지 않는다
- **하지 않는 것**: 코드·설정 변경, 정식 ADR 문서, 포트폴리오 글·데모 영상(P5), `clients/` 개편. README는 새 문서 링크만 추가
- **커밋·푸시**: 결과를 사용자에게 보여 주고 확인받은 뒤에 한다. 문서만 바꿔도 `main` 푸시는 운영 배포를 실행한다

## 이미 찾은 불일치 (`docs/architecture.md`)

전부가 아니라 출발점이다. 작업할 때 코드와 처음부터 대조한다.

| 위치 | 문서 내용 | 현재 상태 |
|---|---|---|
| 머리말 | "초안 (v0.4)", "Draft (설계 검토 중)" | P0~P4 운영 중 |
| 2절 다이어그램 | `McpAgent` | Stateless `createMcpHandler`, Durable Object 없음 |
| 2·3·6절, 12절 | Gemini 전용 Gem | skill + Google Docs(읽기), Chrome 확장 + 내 활동(쓰기) |
| 2절 다이어그램 | 없음 | GitHub Actions 배포, private 백업 저장소, 레이트 리밋, 엣지 WAF, 사실 추출 모델(`gemma-4-26b`) |
| 2절 | `docs/adr/0001` 참조 | 파일이 없음 (ADR은 P5) |
| 3절 표 | Antigravity `serverUrl` | 현재 키는 `url` |
| 3.2·3.3절 | 쓰기 이벤트 후 5분 디바운스, Inbox 30분 수집, `ctx.waitUntil` | 스냅샷 5분 cron(hash가 같으면 건너뜀), Inbox 10분 cron |
| 3.2절 | Inbox 상태 대기/처리됨/거부 | `중복`, `확인 필요` 추가 |
| 3.4절 | 검증할 후보 목록 | 결정 완료 → 과정은 build-log로 |
| 4절 | `sync_state` 테이블 | 실제는 `bridge_state`. `gemini_prompts`, `gemini_facts`, `memories.embedded_at`도 빠짐 |
| 5절 | Resources(`memory://…`), Prompt(`load_me`) | `src/mcp/server.ts`는 도구 9개만 등록 |
| 9절 | CLI 토큰 "해시만 저장" | Worker secret 값과 해시로 상수 시간 비교 |
| 9.1절 | pre-commit `gitleaks`, Secret scanning·Push protection | CI의 gitleaks만 확인됨. 나머지는 확인 필요 |
| 10절 | "(예정)" 구조, `sinks/`, `inbox/gtasks`, `docs/adr/` | 실제 폴더와 다름. `src/gemini/`, `extension/`, `scripts/backup/` 등 빠짐 |
| 10절 기술 스택 | `McpAgent`, `@modelcontextprotocol/sdk`, Docs·Tasks API | `@modelcontextprotocol/server` v2, Drive API만 사용 |
| 1절 비목표 | "대화 원문 전체 자동 수집" 제외 | Gemini 질문은 자동 수집해 최대 7일 보관 → 현재 원칙으로 다시 서술 |

7절(초기 데이터 이전), 8절(도메인 비교), 11절의 단계별 구현 메모는 완료된 일의 기록이므로 주로 build-log로 옮기고, 본문에는 결론과 이유만 남긴다.

## 참고할 원본

`src/`, `migrations/`, `wrangler.example.jsonc`, `.github/workflows/ci.yml`, `scripts/backup/`, `extension/`, `clients/`, `docs/operations.md`, `PRIVACY.md`

## 검증

- 본문에 나온 도구, 테이블, cron, 바인딩, 경로를 코드와 대조
- 이전 문서(`git show HEAD:docs/architecture.md`)의 실측값·결정이 두 문서 중 하나에 있는지 대조
- Mermaid 다이어그램이 실제로 렌더링되는지 확인
- 개인정보 검사는 단독 단계로 실행하고, 일치하는 것이 있으면 커밋하지 않음
