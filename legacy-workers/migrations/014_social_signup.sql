-- 社交账号注册暂存：第三方授权成功、但还没建本站账号。
-- 「继续注册」页会问一次邮箱（可选），用户在 30 分钟内完成或放弃；用后即删。
CREATE TABLE IF NOT EXISTS social_signups (
  ticket       TEXT PRIMARY KEY,
  provider     TEXT NOT NULL,
  provider_uid TEXT NOT NULL,
  name         TEXT NOT NULL DEFAULT '',
  email        TEXT NOT NULL DEFAULT '',   -- 平台返回且已验证的邮箱（可为空）
  invite       TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_signups_created ON social_signups(created_at);
