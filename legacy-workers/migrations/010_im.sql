-- 站内私信（原生聊天）：文字保留 30 天、图片 3 天、语音 7 天，服务端读写时顺带清理
CREATE TABLE IF NOT EXISTS im_threads (
  id         TEXT PRIMARY KEY,
  a_id       TEXT NOT NULL,
  b_id       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_at    INTEGER NOT NULL,
  UNIQUE(a_id, b_id)
);
CREATE INDEX IF NOT EXISTS idx_im_threads_a ON im_threads(a_id, last_at DESC);
CREATE INDEX IF NOT EXISTS idx_im_threads_b ON im_threads(b_id, last_at DESC);

CREATE TABLE IF NOT EXISTS im_messages (
  id         TEXT PRIMARY KEY,
  thread_id  TEXT NOT NULL,
  from_id    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'text',
  body       TEXT NOT NULL DEFAULT '',
  mime       TEXT NOT NULL DEFAULT '',
  b64        TEXT NOT NULL DEFAULT '',
  dur_ms     INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_im_messages_thread ON im_messages(thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_im_messages_unread ON im_messages(thread_id, read_at);
CREATE INDEX IF NOT EXISTS idx_im_messages_created ON im_messages(created_at);
