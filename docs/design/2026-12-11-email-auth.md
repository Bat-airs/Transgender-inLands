# 设计：邮箱验证码登录 + 本地临时邮件通道

- 日期：2026-12-11
- 状态：**已拍板**（2026-12-11 用户指示「根据交接文档编写网站」，按本方案实现）
- 涉及模块：Go 后端（auth/config/router）、React Router 前端（login 路由、Auth.js 配置）、docker-compose、.env

## 1. 背景与根因

当前唯一登录入口是 MTF Auth（`https://auth.mtf.mom/realms/prod`，Keycloak），客户端 `app_JHQwKlsILxN1Y9hnZ6Rf`。

**根因**：该客户端的 `redirect_uri` 白名单登记在对方服务器上。本站的 `APP_URL=http://127.0.0.1:8787` 不在白名单里，授权环节直接被对方拒绝，本站代码无论怎么改都救不回来。所以这不是配置错误，是**控制权不在我们手上**。

结论：必须在本站内部实现一套可自主控制的身份验证，OIDC 降级为「可选的第二通道」。

## 2. 目标与非目标

**目标**

1. 用邮箱验证码完成登录与注册，全链路不依赖 `auth.mtf.mom`。
2. 搭一条本地临时邮件通道：SMTP 收信可被捕获，网页可查看验证码。
3. 复用现有会话、RBAC、准入门禁逻辑，不重写鉴权骨架。
4. 保留 OIDC 代码路径，将来对方配好白名单可一键恢复。

**非目标**

- 不做密码登录（第一版）。
- 不做跨身份合并（同一邮箱的 OIDC 账号与 local 账号视为两个账号）。
- 不接真实邮件服务商（临时通道即可，配置项预留）。

## 3. 关键设计决策

### 3.1 用「合成身份」复用现有 users 表，零结构改动

现有 `users` 表 `oidc_issuer` / `oidc_subject` 均 `NOT NULL`，且有 `UNIQUE KEY uq_users_oidc (oidc_issuer, oidc_subject)`。

邮箱用户这样映射：

```
oidc_issuer  = "local"
oidc_subject = "email:" + lower(trim(email))
```

好处：唯一键天然保证「一个邮箱一个 local 账号」，`auth_sessions`、`EnsureInitialRoles`、`middleware`、`backchannel logout` 全部无需改逻辑。代价是字段名语义有点歪，`AGENT.md` 里补一句说明即可。

### 3.2 验证码存 Redis，不建表

| 项 | 值 |
| --- | --- |
| key | `{prefix}email:code:{sha256(lower(email))[:32]}` |
| value | `sha256(code + ":" + AUTH_SECRET)`（库内不存明文） |
| TTL | 10 分钟 |
| 一次性 | 校验成功后立即 `DEL` |
| 限流 1 | 同邮箱 60 秒只能发一次 |
| 限流 2 | 同邮箱 1 小时最多 5 次 |
| 限流 3 | 同 IP 1 小时最多 20 次 |
| 试错 | 同码连续错 5 次即作废，需重新获取 |

### 3.3 临时邮件通道 = Mailpit 容器

`axllent/mailpit`：SMTP 监听 `1025`，Web UI 监听 `8025`。

- 后端用标准库 `net/smtp` 发信，配置项 `SMTP_ADDR` / `SMTP_FROM`。
- 开发时所有邮件被 Mailpit 吞掉，打开 `http://127.0.0.1:8025` 直接看验证码。
- 将来换真实 SMTP 只改 `.env`，代码零改动。
- **安全**：Mailpit 只绑 `127.0.0.1`，不对外网开放。

### 3.4 登录流程（Auth.js Credentials provider）

```
[浏览器] /login 输入邮箱
   │  POST /backend-api/auth/email/send-code  {email}
   ▼
[Go] 生成 6 位码 → Redis → SMTP 发信 → 200 {sent:true, retry_after_ms}
   │
[浏览器] 输入 6 位码
   │  POST /api/auth/callback/credentials  {email, code, csrfToken}
   ▼
[Auth.js] authorize() → POST /backend-api/auth/email/consume (svc scope)
   ▼
[Go] 校验 Redis → 查/建 users（local / email:*）→ 建 auth_sessions → 返回 user+session
   ▼
[Auth.js] jwt callback: account.provider === "credentials" 分支写 token
   ▼
[浏览器] 302 → /account（或 callbackUrl）
```

### 3.5 首个管理员必须能进后台 —— 用环境变量引导

现在 `rootadmin` 只在 OIDC 携带 admin claim 时授予。邮箱注册的用户全是 `pending_gate`，装好之后**没人能进管理后台**。这是必须解决的实问题。

方案：`BOOTSTRAP_ADMIN_EMAIL` 环境变量。

- 注册时若 `lower(email) == BOOTSTRAP_ADMIN_EMAIL`，直接授予 `rootadmin` + `member`，`gate_passed=1`。
- 只在库内尚无任何 rootadmin 时生效，避免重复提权。
- 不设该变量时行为不变。

### 3.6 界面处理

- 登录页主区域改为「邮箱验证码」表单（两段式：输邮箱 → 输码，带 60 秒重发倒计时）。
- 原「MTF Auth 登录 / GitHub / Google」收进折叠区，标注「外部认证暂不可用」。
- 保留 `POST /api/auth/signin/mtf` 路由本身，`tests/e2e-docker.mjs` 那 2 项照旧通过。

## 4. 改动清单

### 后端（Go）

| 文件 | 改动 |
| --- | --- |
| `internal/config/config.go` | 新增 `SMTPAddr`、`SMTPFrom`、`BootstrapAdminEmail`、`EmailCodeTTL` |
| `internal/mail/mail.go` | **新增**：`SendVerifyCode(ctx, to, code)`，`net/smtp` 直发 |
| `internal/domain/auth/email.go` | **新增**：`SendCode`、`ConsumeCode` 两个 handler |
| `internal/domain/auth/handler.go` | `Callback` 支持 `provider=local`；`readOrRefreshProfile` 对 `issuer=local` 跳过 OIDC 刷新 |
| `internal/router/router.go` | 注册两条 svc 路由 + 一条公开路由 |
| `internal/rbac/rbac.go` | 新增 `EnsureBootstrapAdmin(ctx, userID)` |
| `internal/httpx/errors.go` | 新增错误码：`code_expired`、`code_invalid`、`code_rate_limited`、`email_invalid` |

### 前端

| 文件 | 改动 |
| --- | --- |
| `app/routes/login.tsx` | 两段式邮箱表单 + 折叠的第三方登录 |
| `app/routes/api.auth.$.ts` | **不改**（Auth.js 统一入口已够） |
| `app/lib/server/auth.server.ts` | 新增 credentials provider、`authorize()`、jwt callback 分支 |
| `app/lib/server/project-api-token.server.ts` | `BackendServiceScope` 增加 `auth:email` |
| `app/lib/server/auth-backend.server.ts` | 新增 `sendEmailCode`、`consumeEmailCode` |
| `app/routes/backend-api.$.ts` | 白名单加 `auth/email/send-code`（公开、带限流） |

### 部署

| 文件 | 改动 |
| --- | --- |
| `docker-compose.yml` | 新增 `mailpit` 服务（`127.0.0.1:8025` / 内部 `1025`） |
| `.env` / `.env.example` | 新增 SMTP 与 `BOOTSTRAP_ADMIN_EMAIL` |

### 文档

- `AGENT.md`：补一段「local 身份约定」，说明 `oidc_issuer=local` / `oidc_subject=email:*` 的语义，避免后人误判。

## 5. 安全要点

1. 验证码 6 位数字，Redis 存哈希，不落明文日志。
2. 三重限流（邮箱间隔 / 邮箱小时 / IP 小时），防轰炸与撞码。
3. 发送接口对**不存在邮箱与存在邮箱返回同一响应**，防账号枚举。
4. Mailpit 只绑 `127.0.0.1`。
5. `BOOTSTRAP_ADMIN_EMAIL` 只在无 rootadmin 时生效，且写审计日志。
6. 验证码校验失败统一错误码，不泄露「码错」与「码过期」的区别给未登录者之外的信息（对外都回 `code_invalid`，内部日志区分）。

## 6. 验证计划

1. `go build ./...` + `go test ./...` 全绿。
2. `pnpm typecheck` + `pnpm test` 全绿。
3. 起 Mailpit，走完整流程：发码 → 收信 → 登录 → 拿到会话 → 访问 `/account` 200。
4. 限流验证：连发 3 次，第 2、3 次被拦。
5. 撞码验证：错 5 次后码作废。
6. `BOOTSTRAP_ADMIN_EMAIL` 验证：用该邮箱注册后能进 `/admin`。
7. `tests/e2e-docker.mjs` 原有 8 项仍全过。

## 7. 回滚

代码全部走新增文件 + 分支，主链路保留。回滚只需：登录页恢复原样、`.env` 去掉两个新变量、`docker compose` 去掉 mailpit。OIDC 路径从未删改。

## 8. 实施备注（2026-12-11）

- **Mailpit 改为内置 `mailsink`**：本机 Docker 拉取任何新镜像都在同一层报 `tls: bad record MAC`（三个镜像源一致），无法引入 `axllent/mailpit`。改为在 `backend/cmd/mailsink` 实现等价物（SMTP `:1025` + 网页 `:8025` + Mailpit 兼容的 `/api/v1/messages`、`/api/v1/message/{id}`），随后端镜像构建、复用 `alpine:3.21` 基础层，零外网拉取。行为与原方案一致：开发期收信与看码不影响业务代码。
- 其余实现与设计一致；`internal/mail` 仍走标准 `net/smtp`，将来换真实服务商只改 `SMTP_ADDR` / `SMTP_FROM`。
- 未实现 `sendEmailCode` 的服务端封装：发码由浏览器直连 `/backend-api/auth/email/send-code`（公开路由、后端三重限流、代理透传 `X-Forwarded-For`），比再包一层服务端调用更少环节。
