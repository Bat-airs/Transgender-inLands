# 合并 `dev`（MTF Auth 版）到安全修复线

日期：2026-12-13 · 分支：`merge/security-features` · 提交：`2f83a63` / `5eb6a0e`

## 范围

把 origin/dev（`fe5ebd9`，2026-12-13 19:04）合入本地安全修复线（`1960b18` → `3cbe001`）。
冲突 96 个文件，按「认证栈用 dev 版、安全语义全部保留」处理。

## 关键取舍

1. **邮箱验证码登录整体删除**（按产品决定）：`auth.server.ts` 的 `credentials` provider、
   `auth-backend.server.ts` 的 `consumeEmailCode`、`backend-api` 的 `auth/email/send-code`
   分块、`auth:email` token scope、compose 里的 SMTP/`BOOTSTRAP_ADMIN_EMAIL` 全部移除。
   登录只保留 MTF Auth（dev 版 OIDC，PKCE + 服务端 token 交换）。
2. **TOTP 保留**：按 dev 版 `createSessionRow(ctx, ...)` 的事务签名重写 `VerifyLogin` 的
   TOTP 两段式（无密码/有 TOTP 时先发 pending，校验后再建会话），不再自建 SQL。
3. **中间件顺序**：security 链 → RefreshSession → RequireAdmin（/admin 子树）→ RequireAuth
   → RequireConsented → **RequireNotSuspended**（含申诉门）→ **RequireTOTP**。
   即封禁/申诉先于 TOTP，被暂停用户不会先被要求二验。
4. **管理端层级保护**（`/admin/roles|users|rbac` 仅 rootadmin / elevated）与 dev 版申诉
   状态机、通知中心、评论点赞、@提及、会话归档、工单关闭全部并入。
5. **迁移合并**：`006_suspensions` + `006_totp_columns` 都在，顺序=suspensions 先；
   TOTP 密文列放宽在 `ensureTotpUpgrade` 内幂等执行（VARCHAR(160)）。
6. **登录页 CSRF 竞态修复**（`5eb6a0e`）：登录页 loader 在服务端取 `/api/auth/csrf`
   并渲染 hidden input，按钮改为原生 POST，不再依赖 hydrate 后的客户端 fetch。
   线上曾有 `[auth][error] MissingCSRF`，修复后模拟原生提交 302 直达 Keycloak。

## 测试口径调整

- `tests/totp-2fa.mjs` 删除（依赖已删的邮箱验证码链路）。
- `suspension_test.go` 的 `router.New()` 补传 `*config.Config`（dev 版新签名）。
- backend 全包 `go test` 通过；`vitest` 64/64；`tsc --noEmit` 通过。

## 部署注意（沿用）

- 本机 `docker compose` 起栈（archlinux WSL），8787 web / 14000 backend。
- 现网登录用 `DEV_MODE=1` 的公开 dev client `app_T9DdP4daOW0VbgzDfnQ2`（PKCE），
  正式环境需换成真实 client 并登记回调白名单。
- IP 限流键为 TCP 对端地址；上公网要在反代覆盖 XFF 并给 web 设 `TRUST_PROXY=1`。
