-- MTF Auth OIDC：保存一次性 nonce，用于在回调时校验 RS256 / ES384 签发的 ID Token
ALTER TABLE oidc_states ADD COLUMN nonce TEXT NOT NULL DEFAULT '';
