# 合并 dev（MTF Auth 版）到安全修复线

日期：2026-12-13 · 分支：`merge/security-features`

## 提交

| 提交 | 内容 |
| --- | --- |
| `49f7c2c` | 合并 dev（`fe5ebd9`）到安全线（`3cbe001`） |
| `0fc5aa1` | 登录页 CSRF 令牌改为服务端渲染 |
| `4695f7b` | 本文档 |
| `f388b1e` | CSP `form-action` 放行 MTF Auth 来源 |

## 并入与保留

- **认证**：只用 MTF Auth（OIDC + PKCE，服务端换 token）。邮箱验证码登录整链移除：`credentials` provider、`consumeEmailCode`、`auth/email/send-code`、`auth:email` scope、compose 的 SMTP 与 `BOOTSTRAP_ADMIN_EMAIL`。
- **TOTP 两步验证保留**：`VerifyLogin` 按 dev 版 `createSessionRow` 事务签名重写，先发 pending、校验后建会话。
- **中间件顺序**：security 链 → RefreshSession → RequireAdmin → RequireAuth → RequireConsented → RequireNotSuspended（含申诉门）→ RequireTOTP。封禁/申诉先于二验。
- **管理端层级保护**：`/admin/roles|users|rbac` 仅 rootadmin / elevated。
- **并入的 dev 功能**：申诉状态机、通知中心、评论点赞、@提及、会话归档、工单关闭。
- **迁移**：`006_suspensions` 先于 `006_totp_columns`；TOTP 密文列在 `ensureTotpUpgrade` 内幂等放宽到 VARCHAR(160)。

## 测试口径

- `tests/totp-2fa.mjs` 删除（依赖已移除的邮箱验证码链路）。
- `suspension_test.go` 的 `router.New()` 补传 `*config.Config`。
- backend `go test ./...` 通过；`vitest` 64/64；`tsc --noEmit` 通过。

## 部署注意

- 本机 `docker compose`（archlinux WSL）：8787 web / 14000 backend。
- 现网登录是 `DEV_MODE=1` 的公开 dev client `app_T9DdP4daOW0VbgzDfnQ2`（PKCE）；正式环境换真实 client 并登记回调白名单。
- IP 限流键为 TCP 对端地址；上公网需在反代覆盖 XFF，并给 web 设 `TRUST_PROXY=1`。
