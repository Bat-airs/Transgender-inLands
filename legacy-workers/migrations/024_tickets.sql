-- 工单：用户在前台「工单」页提交（反馈 / 故障 / 申诉 / 建议 / 其他），
-- 管理员在后台回复、推进状态。每张工单是一条消息流（ticket_messages）。
CREATE TABLE IF NOT EXISTS tickets (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'feedback',  -- feedback / bug / appeal / suggest / other
  title        TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open',      -- open / working / resolved / closed
  user_read_n  INTEGER NOT NULL DEFAULT 0,       -- 用户已经看过的管理员回复条数（未读 = 管理员条数 - 这个）
  handled_by   TEXT,                              -- 最后处理的管理员
  handled_at   INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_user   ON tickets(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id          TEXT PRIMARY KEY,
  ticket_id   TEXT NOT NULL,
  author_type TEXT NOT NULL,      -- user / admin
  author_id   TEXT NOT NULL,      -- user_id 或管理员标识（admin:username）
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs ON ticket_messages(ticket_id, created_at);
