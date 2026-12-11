-- 用户名（handle）升格为注册必填项：注册时和邀请码一起问一次，设定后永久锁定、不可更改。
-- Keycloak 在登录页就把用户名和邀请码一起带进来，先存进一次性 state，回调建号时再用。
ALTER TABLE oidc_states ADD COLUMN handle TEXT NOT NULL DEFAULT '';
