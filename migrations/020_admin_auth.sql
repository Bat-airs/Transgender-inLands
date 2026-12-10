-- 后台独立账号：和站内用户（users）完全分开，后台只认这里的账号。
-- 首次打开 /admin/login 时若表里没有账号，会让创建一个（可选 ADMIN_SETUP_TOKEN 口令保护）。
CREATE TABLE IF NOT EXISTS admins (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  pass_hash     TEXT NOT NULL,              -- pbkdf2$迭代次数$盐(base64)$哈希(base64)
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER
);

-- 后台会话：cookie 里只放随机 token，库里存 sha256。
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash   TEXT PRIMARY KEY,
  admin_id     TEXT NOT NULL,
  expires_at   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER,
  ip_hash      TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);

-- 登录失败记录：按 IP / 账号统计，防爆破。成功也记一条，便于看异常。
CREATE TABLE IF NOT EXISTS admin_login_attempts (
  id         TEXT PRIMARY KEY,
  ip_hash    TEXT,
  username   TEXT,
  ok         INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_attempts_time ON admin_login_attempts(created_at);
