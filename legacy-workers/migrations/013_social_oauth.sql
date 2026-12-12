-- 社交账号登录（GitHub / Google / X）：第三方身份 → 本站用户 的映射
-- 一个用户可以有多个第三方身份；provider_uid 是平台侧稳定 id（GitHub 数字 id、Google sub、X id）
CREATE TABLE IF NOT EXISTS oauth_identities (
  provider     TEXT NOT NULL,
  provider_uid TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  email        TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_uid)
);
CREATE INDEX IF NOT EXISTS idx_oauth_identities_user ON oauth_identities(user_id);

-- 授权码流程的一次性 state（5 分钟，用后即删）；verifier 为空表示该平台不走 PKCE
CREATE TABLE IF NOT EXISTS oauth_social_states (
  state      TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  verifier   TEXT NOT NULL DEFAULT '',
  invite     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
