# 安全审计修复记录（2026-12-13）

> 对应报告：`C:\dsh\_audit\Transgender-inLands-vulnerability-report.md`
> 修复对象：`C:\dsh\transgender-inlands-v1`（dev 工作树）
> 原则：能结构性消除的不打补丁；会改变可见产品行为的（审核流、地区隐私）单独拍板。

## 已修

| 报告项 | 结论 | 落点 / 证据 |
| --- | --- | --- |
| §1/§2 存储型 XSS（`InlineHtmlBlock` 清洗绕过） | **结构性消除**：用户 HTML 不再内联进站点 DOM，` ```html ` 与 ` ```sandbox/```js ` 一律走沙盒 iframe（`sandbox="allow-scripts allow-popups allow-forms"`，无 `allow-same-origin`）。内联组件与 DOMPurify 依赖已删除 | `app/components/MarkdownView.tsx`、`app/lib/markdown-fence.ts`；`tests/markdown-fence.test.ts`（14 项）；`tests/verify-sandbox-home.mjs` 真浏览器验证：脚本改父页面标题失败 |
| §3 管理 chunk 路径规范化绕过 | 先 `path.posix.normalize`（含反斜杠、重复斜杠、`..`）再判鉴权 | `server/path-guard.mjs` + `tests/server-path-guard.test.ts`（7 项）；线上实测 `/assets/./Protected…`、`//assets/…`、`…/sub/../…`、`%2f.%2f` 全部 404 |
| §5 Android 壳 | Intent `url` 只放行「https + 本站域名」或回环调试地址；`allowBackup=false`；明文只允许回环（`networkSecurityConfig`）；`MIXED_CONTENT_NEVER_ALLOW`；证书错误一律取消；关闭文件/内容访问与 universal access；关闭定位 | `android/.../MainActivity.kt`、`res/xml/network_security_config.xml`、`AndroidManifest.xml` |
| §6 RBAC 层级 | reviewer 收敛为「后台访问 + 审核 + 内容」，不再与 admin 同权；`PatchUser` 禁止操作同级/更高级管理员；角色权限以代码矩阵为准（启动时重置系统角色权限） | `backend/internal/rbac/rbac.go`、`backend/internal/domain/admin/handler.go` |
| §7 端口暴露 / 弱口令 / Redis 无鉴权 | mysql/redis/web/backend/mailsink 全部绑 `127.0.0.1`；Redis 加 `requirepass`；MySQL 口令改为 48 位随机并已在库内轮换；compose 不再提供弱默认值；`AUTH_TRUST_HOST` 默认 false | `docker-compose.yml`、`.env`（不提交）、`tools/rotate-mysql-secrets.sh` |
| §8 准入答题答案泄漏 | 提交回执只给「对不对/得分」，正确答案与解析仅在**通过后**下发；前端同步提示 | `backend/internal/domain/community/quiz.go`、`app/routes/gate.tsx` |
| §9 SSR 内联 token 无 `no-store` | 所有文档与 `.data` 响应加 `Cache-Control: private, no-store` + `Vary: Cookie` | `server/prod.mjs` |
| §10 写接口无限流 | 工单 5/时、私信 30/分、好友申请 10/天、举报 30/天、上传 200/天；超限 429 + `Retry-After` | `backend/internal/ratelimit`、`backend/internal/httpx/ratelimit.go` |
| §12 安全响应头 | CSP（`connect-src 'self'` 阻断外带）、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy`；https 时加 HSTS | `server/prod.mjs` |
| §14 低危 | `AUTH_SECRET` 最短 32；HTTP `ReadTimeout/IdleTimeout`；上传代理上限与后端一致（16MB）；已删帖的评论不再公开列出 | `config.go`、`cmd/server/main.go`、`app/routes/backend-api.$.ts`、`posts/handler.go` |

## 复验（第二位审计者）后的追加修复

| 复验项 | 结论 | 落点 / 证据 |
| --- | --- | --- |
| 二-1 邮件验证码 IP 限流可被伪造 `X-Forwarded-For` 绕过 | **已修**：Node 入口用 TCP 对端地址**覆盖** XFF/`X-Real-IP`（`rawHeaders` 与 `headers` 同时改，因为适配器从 `rawHeaders` 建 `Headers`）；Go 侧 `SetTrustedProxies(容器网段)` 后只认 `c.ClientIP()`，不再自行读头 | `server/prod.mjs`、`backend/internal/router/router.go`、`domain/auth/email.go`；`tests/xff-ratelimit.mjs` |
| 二-3 `backend-api/native/email/login` 是未注册的死路由 | 删除该文件（Android 已定案走 WebView 壳，不再需要原生 token 登录） | `app/routes/backend-api.native.email.login.ts`（已删） |
| 二-4 `onCreateWindow` 探针 WebView 无 URL 白名单 | 探针同样只允许站内地址在壳内打开，外站一律交系统浏览器（露出 URL，避免无地址栏钓鱼） | `android/.../MainActivity.kt` |
| 二-5 TOTP 密钥明文入库 | **已修**：`users.totp_secret` 改为 `AUTH_SECRET` 经 HKDF 派生的 AES-256-GCM 密文（`v1:` 前缀）；读取兼容历史明文，下次确认开启时自动转密文 | `backend/internal/auth/secretbox.go`、`domain/auth/totp.go` |
| 二-6 CSP 含 `unsafe-inline` | 保留（React Router SSR 会内联 hydration 数据，改 nonce 需要框架层支持）；XSS 入口已结构性移除 | — |

## 未做 / 待拍板

1. **§4 自审通过**：当前保存资料/主页仍自动 `reviewed=1`、`home_reviewed=1`。若强制「先审后发」，现有成员的公开名录与主页会在无人审核时集体不可见（后台暂无审核 UI）。
2. **§11 城市/地区强制公开**：需要新增 `region_vis` 开关与名录展示策略，属产品行为变更。
3. **§13 legacy `sanitizeHtml`**：`legacy-workers/` 是归档代码，`dev` 不再使用；若 `main` 仍在线，需在那边单独修。
4. **§16 密码学**：密钥轮换（kid 双密钥）、Argon2id、TLS 1.3 + X25519MLKEM768、静态加密属部署与长期项，未动。
5. **§14-1 `listSupportAdminIDs` 角色名不匹配**：工单通知对象仍靠 `users.is_admin` 兜底，未改。
6. **功能矩阵差异（复验二-2）**：复验方对比的「原包」比本工作树多出通知中心、申诉、封禁状态机、评论点赞、@提及、会话归档、关闭工单等模块；`git log`/远端 `origin/dev` 均无这些文件的历史，说明原包来自另一份更新的工作副本。要把它们并进来需要按模块 cherry-pick + 迁移 + 回归，属独立任务。

## 部署注意（与二-1 相关）

现在的 IP 限流键是「TCP 对端地址」。本机通过 `docker-proxy` 访问时，对端恒为网桥网关，所有访客共用同一个 IP 桶（安全但粒度粗）。
上公网时应在前面放 Nginx/Caddy 终止 TLS，由反代**覆盖写入** `X-Forwarded-For`，并把 web 容器的 `TRUST_PROXY=1` 打开，否则不要开。

## 验证命令

```bash
# 后端
cd backend && go test ./... && go vet ./...
# 前端
pnpm exec vitest run            # contracts 12 + fence 14 + path-guard 7
pnpm run typecheck
# 端到端（需 docker compose 全栈）
node tests/email-auth-flow.mjs
node tests/totp-2fa.mjs
node tests/verify-sandbox-home.mjs
```
