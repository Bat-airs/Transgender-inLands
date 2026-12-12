-- Keycloak（跨岛账号）接入：认证交给 auth.mtf.mom，本地 users 用 keycloak_sub 绑定
ALTER TABLE users ADD COLUMN keycloak_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_keycloak_sub ON users(keycloak_sub);

-- OIDC 授权码流程的一次性 state/PKCE 暂存（5 分钟过期，用后即删）
-- invite：首次注册时透传的邀请码，回调解出后按现有 invites 逻辑校验并消耗
CREATE TABLE IF NOT EXISTS oidc_states (
  state      TEXT PRIMARY KEY,
  verifier   TEXT NOT NULL,
  invite     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
