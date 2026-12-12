-- 给每个用户分配 8 位数字 UID：加好友、按号找人时用。
-- 老用户由 scripts/backfill-uids.mjs 回填；新用户在注册时直接分配。
ALTER TABLE users ADD COLUMN uid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_uid ON users(uid);
