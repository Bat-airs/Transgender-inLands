-- 个人主页：每个用户一份，保存后进审核，通过后其他人才能看到
CREATE TABLE IF NOT EXISTS user_home (
  user_id     TEXT PRIMARY KEY,
  md          TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending / approved / rejected / hidden
  reason      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by TEXT
);

-- 个人主页图片（base64 存 D1，单图 ≤ 500KB）
CREATE TABLE IF NOT EXISTS user_home_images (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_home_images_user ON user_home_images(user_id);
