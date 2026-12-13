# 项目协作规则

## 认证系统

- Web、移动端、管理后台和测试环境只能通过 MTF Auth 登录。唯一的 OIDC 发行方是 `https://auth.mtf.mom/realms/prod`。Auth.js 只注册 `mtf`，应用账号按发行方和 `sub` 关联。禁止接入其他认证系统、站内密码、邮箱验证码、Credentials Provider 或绕过 MTF Auth 的登录接口。
- DEV 环境（`DEV_MODE=1` 或 `NODE_ENV=development`）固定使用公开客户端 `app_T9DdP4daOW0VbgzDfnQ2`。授权码交换和刷新使用 `client_id`，客户端认证方式为 `none`，不使用或发送 client secret。保留 PKCE S256、state 和 nonce 校验。项目自身的 `AUTH_SECRET` 仍用于会话和内部签名。
- DEV 支持 `http://localhost:<任意端口>/api/auth/callback/mtf` 和 `http://127.0.0.1:<任意端口>/api/auth/callback/mtf`，回调地址使用实际访问的主机和端口。客户端选择由服务端环境决定。
- 生产使用 MTF Auth 生产客户端配置。Web 与 Go 后端使用一致的客户端身份，角色校验、资料刷新和反向通道注销均遵循该约定。

## 后端 URL

- 所有后端 API 路径必须使用 `/backend-api/*` 命名空间，即路径以 `/backend-api/` 开头；不得在该前缀之外新增后端 API 路由。
- `/api/auth/*` 为 Auth.js（NextAuth）专属默认鉴权命名空间（登录、回调、`/api/auth/session`、登出），不承载普通业务接口。
- 客户端请求、React Router 服务端路由定义、代理配置和 Go 后端必须使用同一 `/backend-api/*` 前缀，避免同一接口出现不同路径形式。
- React Router 服务端 `loader` 直接调用 server-only gateway 访问 Go 后端内网，不得回环请求自身 `/backend-api/*` 代理路由。

## Backend API 错误返回格式

- `/backend-api/*` 的 JSON 错误响应使用以下两种结构。HTTP 状态码必须表达实际错误；结构化错误体中的 `status` 必须与 HTTP 状态码一致。
- 前端与 Go 后端必须保持完全相同的错误约定，客户端必须兼容两种结构。

### 鉴权及认证流程错误

Token 无效或过期、scope 不足、会话撤销等错误使用结构化 `error` 对象。例如 HTTP `401`：

```json
{
  "error": {
    "message": "Invalid or expired authentication token",
    "type": null,
    "code": "invalid_token",
    "param": null
  },
  "status": 401
}
```

- `error.message` 是可读错误说明，`error.code` 是机器可读错误码；`error.type` 和 `error.param` 当前固定为 `null`。
- 常见鉴权错误：Token 无效或过期为 HTTP `401` / `invalid_token`，scope 不足为 HTTP `403` / `insufficient_scope`，会话或 Token 已撤销为 HTTP `401` / `token_revoked`。

### 业务及通用错误

业务校验、资源不存在、权限不足、请求格式错误、服务不可用等错误统一使用结构化 `error` 对象。例如资源不存在返回 HTTP `404`：

```json
{
  "error": {
    "message": "The requested resource was not found.",
    "type": "not_found_error",
    "param": null,
    "code": "not_found"
  }
}
```

- `error.message` 是人类可读的错误文案，不得直接返回内部堆栈信息；
- `error.type` 标识错误类别（如 `invalid_request_error`、`authentication_error`、`permission_error`、`not_found_error`、`conflict_error`、`rate_limit_error`、`api_error`）；
- `error.param` 指出出错的参数字段名，无具体字段时为 `null`；HTTP `422` 多字段校验错误可额外附带 `errors` 数组；
- `error.code` 为机器可读业务错误码（如 `not_found`、`gate_required`、`forbidden`、`invalid_request` 等）；
- 缺少必需 Token 返回 HTTP `401` 与 `{ "error": { "message": "Unauthorized", "type": "authentication_error", "param": null, "code": "unauthorized" } }`。

## 标识符与 Prefix Registry

本节是项目数据标识符的规范。所有新代码以及修改过的代码都必须遵守。

### 强制格式

- 业务层不得暴露无语义的纯数字递增 ID 或不带前缀的纯 UUID。业务层包括领域模型、应用服务、API DTO、URL 路由和参数，以及客户端状态和持久化状态。
- 项目生成或传递的对外标识符必须完整匹配以下格式；不得有空格、前后缀或换行：

  ```regexp
  ^[a-z]{2,8}_[0-9a-zA-Z]{16,32}$
  ```

- 前缀必须来自下方 Prefix Registry。前缀标明标识符所属的语义类型；后缀是不透明值，业务代码不得从中推导业务含义。
- 新增标识符类型前，先在 Prefix Registry 登记唯一前缀及其语义，再实现生成、解析和校验。不得自行临时拼接前缀，也不得复用或改变已登记前缀的含义。
- 数据库自增主键或内部 UUID 如因存储需要而保留，只能封装在持久化适配层内；进入领域模型、应用服务、API、URL 或客户端状态前，必须映射为符合本规范的标识符。
- 在输入边界校验格式和类型前缀；拒绝纯数字、裸 UUID、未知前缀、格式错误或资源类型不匹配的值。
- 生成后缀时使用加密安全随机源（如 `crypto/rand` / `node:crypto` `randomBytes`）；标识符一经分配保持稳定，删除后不得复用。
- 标识符代表资源身份，不代表授权。每次访问仍须执行正常的身份验证和资源级权限检查。

### Prefix Registry

| 前缀 | 资源类型 | 用途 |
| --- | --- | --- |
| `user` | 用户 | 用户公开标识符（`user_id`），映射 MTF Auth `sub` |
| `susp` | 账号暂停 | 一次封禁及其唯一申诉与处理决定 |
| `sess` | 会话 | 登录会话标识符（`session_id`） |
| `svc` | 服务主体 | 服务间授权 JWT 的调用方标识 |
| `jti` | JWT 标识符 | JWT 的唯一 ID；不得作为业务资源 ID 使用 |
| `rt` | Refresh Token | 刷新凭据（按密钥保护，不得写入普通日志） |
| `prof` | 个人主页 | 用户自定义个人主页标识 |
| `file` | 媒体与附件 | 相册图、帖子图、附件、工单图与聊天文件 |
| `post` | 广场帖子 | 广场各板块帖子（含草稿与已发布） |
| `cmt` | 帖子评论 | 帖子下的评论串节点（支持嵌套回复） |
| `tag` | 帖子标签 | 帖子标签（仅在正式发帖后对他人公开可选） |
| `conv` | 聊天会话 | 私信与群聊会话 |
| `msg` | 聊天消息 | 会话内单条消息 |
| `stkr` | 表情包 | 用户收藏表情包 |
| `freq` | 好友申请 | 好友请求记录 |
| `creq` | 联系方式申请 | 联系方式查看申请记录 |
| `btl` | 漂流瓶 | 省市位置瓶与普通漂流瓶 |
| `intn` | 漂流瓶意向 | 捞瓶后的互动/邀约确认记录 |
| `tkt` | 工单 | 用户反馈与申诉工单 |
| `tmsg` | 工单消息 | 工单内对话记录 |
| `qst` | 题库题目 | 准入与练习题库题目 |
| `qatt` | 准入答题卷 | 一次准入测试发卷与作答记录 |
| `rpt` | 举报 | 用户/帖子/漂流瓶举报记录 |
| `crss` | 紧急求助告警 | 危机关键词或 SOS 板块触发告警 |
| `mem` | 纪念墙条目 | 纪念墙公开记录 |
| `txn` | 鱼板币流水 | 鱼板币变动台账 |
| `task` | 鱼板币任务 | 运营任务与奖励领取 |
| `noti` | 通知 | 用户站内互动、社交与系统通知 |
| `aud` | 审计日志 | 前后台关键操作审计事件 |
| `err` | 错误日志 | 服务端异常运维追踪记录 |
| `rcv` | 两步验证恢复码 | App 两步验证（TOTP）的一次性恢复码记录 |

### 示例

```json
{
  "user_id": "user_c1521f53522b60fdd6cc710d47ad1967",
  "session_id": "sess_89f0a213e4b5d6e7a1b2c3d4e5f60718",
  "post_id": "post_908a8e13f2c5d6e71234567890abcdef"
}
```
