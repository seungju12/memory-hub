# 운영 가이드 (P4)

## 1. 자동 배포

`main` 푸시 → `test`·`secrets-scan` 통과 → D1 마이그레이션 → `wrangler deploy --tag <commit>` → 스모크 테스트 (`.github/workflows/ci.yml`).

- 문서만 바뀐 푸시(`docs/`, `clients/`, `*.md`, `LICENSE`)는 `secrets-scan`만 돌고 테스트와 배포를 건너뛴다. 비교 기준은 마지막으로 **성공한 배포**의 커밋이라서, 코드 배포가 실패한 뒤 문서만 푸시해도 빠진 코드가 배포된다. 코드 변경 없이 다시 배포하려면 빈 커밋을 푸시한다(`git commit --allow-empty`).
- 스모크 테스트는 `/health`의 `commit`이 방금 푸시한 커밋인지, 토큰 없는 `/mcp`가 401인지 확인한다.
- 배포 설정은 `wrangler.example.jsonc`의 자리표시자를 채워 만든다(`scripts/render-config.mjs`). **설정을 바꿀 때는 예시 파일을 고쳐야 배포에 반영된다.** 로컬 `wrangler.jsonc`만 고치면 다음 배포에서 사라진다.
- 마이그레이션이 코드보다 먼저 적용되므로, 실행 중인 이전 버전이 깨지지 않게 작성한다(추가 먼저, 삭제는 다음 배포에서).
- Worker secret(`wrangler secret put`)은 배포해도 유지된다.

GitHub Environment `production`(`main` 브랜치만 사용 가능)의 secret:

| 이름 | 값 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | API 토큰. 템플릿 "Edit Cloudflare Workers" + Account · D1 · Edit |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID |
| `MCP_DOMAIN` | `mcp.<도메인>` |
| `D1_DATABASE_ID`, `KV_NAMESPACE_ID` | `wrangler.jsonc`의 값 |

ID와 도메인은 비밀은 아니지만, secret으로 두면 공개 로그에서 가려진다.

**롤백**: `npx wrangler rollback` (코드만 되돌아가고 D1은 그대로다). 이후 `main`에서 해당 커밋을 revert해야 다음 배포에서 다시 나가지 않는다.

## 2. 백업

매주 월요일 03:17(KST)에 **private 저장소**의 Actions가 실행한다. 순서: D1 export → 빈 로컬 D1에 복원해 행 수와 검색 색인 확인 → gzip → age 암호화 → 커밋.

- **public 저장소에서 실행하지 않는 이유**: `wrangler d1 export`는 암호화 전 파일을 받을 수 있는 1시간짜리 링크를 출력한다. 스크립트는 이 출력을 숨기고, 실행 위치도 비공개로 둔다.
- **대상**: `memories`, `profile`, `audit_log`. FTS5 가상 테이블은 D1이 export하지 못하며 복원 시 트리거가 다시 만든다. Gemini 질문 원문은 7일 보관 원칙 때문에 제외한다.
- **키**: 암호화용 공개 키만 GitHub에 있다. 비밀 키를 잃으면 백업을 열 수 없으므로 비밀번호 관리자에도 보관한다.
- `forget`으로 지운 기억도 이전 백업에는 남는다.

설정:

```bash
node scripts/backup/keygen.mjs ~/.config/memory-hub/backup-key.txt   # 공개 키 출력
gh repo create <you>/memory-hub-backup --private
# scripts/backup/private-repo/의 내용을 그 저장소에 푸시한 뒤
gh variable set SOURCE_REPOSITORY -R <you>/memory-hub-backup -b <you>/memory-hub
gh variable set AGE_RECIPIENT     -R <you>/memory-hub-backup -b <공개 키>
gh secret set D1_DATABASE_ID        -R <you>/memory-hub-backup
gh secret set CLOUDFLARE_ACCOUNT_ID -R <you>/memory-hub-backup
gh secret set CLOUDFLARE_API_TOKEN  -R <you>/memory-hub-backup   # Account · D1 · Edit만 있는 별도 토큰
gh workflow run Backup -R <you>/memory-hub-backup                # 바로 한 번 실행
```

### 복구

```bash
node scripts/backup/restore.mjs <백업 파일>.sql.gz.age ~/.config/memory-hub/backup-key.txt restored.sql
npx wrangler d1 create memory-hub-restored      # 출력된 ID를 wrangler.jsonc에 입력
npx wrangler d1 migrations apply memory-hub-restored --remote
npx wrangler d1 execute memory-hub-restored --remote --file restored.sql
rm restored.sql                                 # 암호화되지 않은 파일
```

그다음 `production`과 백업 저장소의 `D1_DATABASE_ID`를 새 ID로 바꾸고, `wrangler.example.jsonc`의 `database_name`을 맞춰 배포한다. 벡터는 백업하지 않으며 30분 cron이 다시 색인한다(1회 50개).

최근 며칠 안의 실수는 백업 없이 D1 Time Travel로 되돌리는 편이 빠르다: `npx wrangler d1 time-travel info memory-hub`.

## 3. 변경 이력 (audit log)

모든 변경은 같은 트랜잭션에서 `audit_log`에 기록된다. 기록에 실패하면 변경도 취소된다.

- AI에게 묻기: `get_history` 도구 (`memory_id`, `profile_key`, `since`, `limit`). 지운 기억의 내용도 보인다.
- 터미널: `npm run audit:log -- 50`

## 4. 레이트 리밋

`/mcp`와 `/ingest/gemini`는 토큰당 1분 100회. 넘으면 `429`와 `Retry-After: 60`을 반환하고 로그에 `[rate-limit] 429`를 남긴다. 값은 `wrangler.example.jsonc`의 `ratelimits`에서 바꾼다. Cloudflare 위치별로 세고 몇 초 늦게 반영되는 근사치라서, 짧게 몰린 요청은 100회를 넘어도 통과할 수 있다. 정확한 할당량이 아니라 계속되는 폭주를 막는 용도다. 인증 경로의 IP 기준 제한은 엣지 규칙이 맡는다.
