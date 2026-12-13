-- App 两步验证（TOTP）恢复码。
-- users.totp_secret / totp_enabled / totp_confirmed_at 与 auth_sessions.totp_verified_at
-- 由 store.ensureTotpUpgrade 用幂等的 ensureColumn 添加。
CREATE TABLE IF NOT EXISTS user_totp_recovery (
  code_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  used_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_totp_recovery_user (user_id, used_at),
  CONSTRAINT fk_totp_recovery_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
