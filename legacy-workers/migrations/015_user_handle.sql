-- 用户名（handle）：类似推特的 @ 名，英文开头、区分大小写、全站唯一。
-- 昵称 nickname 仍是展示名（允许数字开头、符号、表情）。空串 = 还没设置。
ALTER TABLE users ADD COLUMN handle TEXT NOT NULL DEFAULT '';

-- 只对已设置的值做唯一约束；空串不参与
-- （SQLite 默认 BINARY 比较，即区分大小写：Bat 和 bat 是两个不同的用户名）
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_handle ON users(handle) WHERE handle <> '';
