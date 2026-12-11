-- 二次验证（TOTP）。新库由 schema.sql 直接建；老库执行一次：
--   npx wrangler d1 execute transgender-inlands --local --file=migrations/003_totp.sql
--   npx wrangler d1 execute transgender-inlands --remote --file=migrations/003_totp.sql
-- IF NOT EXISTS，重复执行安全。
CREATE TABLE IF NOT EXISTS user_totp (
  user_id      TEXT PRIMARY KEY,
  secret       TEXT NOT NULL,
  confirmed    INTEGER NOT NULL DEFAULT 0,
  fails        INTEGER NOT NULL DEFAULT 0,
  last_fail_at INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);
