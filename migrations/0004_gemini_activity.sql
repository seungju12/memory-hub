-- P3.5: prompts the user typed into Gemini (sent by the browser extension) and the facts found in them.
CREATE TABLE gemini_prompts (
  id            TEXT PRIMARY KEY,            -- sha-256 of date + time + text, so re-sends are ignored
  said_on       TEXT NOT NULL,               -- YYYY-MM-DD
  text          TEXT,                        -- NULL once expired (7 days) or refused as sensitive
  received_at   TEXT NOT NULL,
  extracted_at  TEXT,                        -- NULL = still to be read by the model
  attempts      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_gemini_prompts_pending ON gemini_prompts(attempts, received_at) WHERE extracted_at IS NULL;

CREATE TABLE gemini_facts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt_id  TEXT NOT NULL,
  category   TEXT NOT NULL,
  content    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT '대기',   -- 대기 → 처리됨 | 중복 | 확인 필요 | 거부
  note       TEXT,
  at         TEXT NOT NULL
);
CREATE INDEX idx_gemini_facts_pending ON gemini_facts(id) WHERE status = '대기';
