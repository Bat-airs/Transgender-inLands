-- 紧急求助：自杀/自伤相关内容发帖时落一条告警，管理员后台看到并标记处理
CREATE TABLE IF NOT EXISTS crisis_alerts (
  id         TEXT PRIMARY KEY,
  post_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'board',   -- board = 发在「紧急求助」版；keyword = 别的版命中关键词
  state      TEXT NOT NULL DEFAULT 'open',    -- open 待处理 / handled 已处理
  note       TEXT,                            -- 管理员处理备注
  handled_by TEXT,                            -- 处理的管理员
  handled_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crisis_state ON crisis_alerts(state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crisis_post ON crisis_alerts(post_id);
