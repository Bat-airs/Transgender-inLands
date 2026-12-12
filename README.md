# MTF群岛（transgender-inlands）

面向中文跨性别社群的同城名录与社区站点。仓库有两个分支：

- **dev** — 当前临时版本
- **main** — 重构旧版 Cloudflare Workers + D1 实现后用（React Router v7 SSR + Go 后端 + MySQL / Redis）实现

还在持续开发，不是成品站。

- **dev** - 更新
- ## 1. 个人主页编辑系统

- **Markdown 块**：支持 Markdown 内容编辑与展示。
- **图片板**：支持图片展示与布局。
- **普通 HTML 块**：
  - 脚本不执行。
  - 通过白名单清洗后渲染。
- **沙盒 HTML/JS 块**：
  - 使用 iframe 隔离运行。
- **媒体嵌入**：
  - 支持 B 站、网易云、YouTube。
  - 按平台 ID 白名单拼接嵌入源。
- **配套教程页**：`/help/home`，提供完整使用教程。

## 2. 主页装饰编辑器

- 路由：`/me/decor`
- 左右各一列装饰区域，每列尺寸：**300 × 1200**
- 支持装饰元素：
  - 铺满图片
  - 音乐播放器
  - 计数牌
  - 留言板
- 元素操作：
  - 拖拽
  - 缩放
  - 旋转
- 公开页展示时随窗口等比缩放。

## 3. 站内头像托管

- 提供裁切弹窗。
- 头像存储于站内文件存储。
- 可从 MTF Auth 同步头像和昵称。

## 4. 登录

登录和注册统一由 MTF Auth 提供。本站使用 OIDC 授权码流程和 PKCE，账号按发行方和 `sub` 关联。

## 5. 鱼板币运营任务

- 支持自定义条件表达式 DSL。
- DSL 变量包括但不限于：
  - `posts_total`
  - `sin_total`
  - `coin_balance`
- 支持比较运算与算术运算。
- 后台发布任务。
- 用户领取任务。

## 6. 帖子与准入题库

- 帖子支持点赞 / 收藏。
- 准入题库扩容至 **205 题**。
- 抽题规则：**10 题抽题**。
- 及格规则：**8 分及格**。

## 7. 管理后台

- 四级 RBAC：
  - `rootadmin`
  - `superadmin`
  - `admin`
  - `review`
- 功能模块：
  - 审核中心
  - 题库管理
  - 邀请码管理
  - 审计日志
  - 错误日志
  - 网页终端

## 8. 客户端

- **Android WebView 壳**。

## 功能

- **名录 / 广场**：同城名录、帖子、评论、收藏、标签
- **消息**：私信（文字 / 图片 / 语音）、群聊、表情包、好友申请
- **互动**：漂流瓶、紧急求助、纪念墙、工单
- **个人主页**：Markdown + 图片板 + 普通 HTML 块（脚本不执行）+ 沙盒 HTML/JS 块（iframe 隔离）+ B站 / 网易云 / YouTube 媒体嵌入；左右装饰列（铺满图片、音乐播放器、计数牌、留言板），可拖拽 / 缩放 / 旋转
- **用户系统**：MTF Auth（OIDC）登录、准入题库、鱼板币与运营任务、UID、资料卡
- **管理后台**：权限分级（rootadmin / superadmin / admin / review）、审核中心、题库、邀请码、审计日志、运维错误、网页终端（与网页 API 同源）

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | React Router v7（SSR）+ TypeScript + MUI 9 + Emotion，Node ≥ 22.9 |
| 后端 | Go 1.25 + Gin |
| 数据 | MySQL 8.4、Redis 7 |
| 部署 | Docker Compose（mysql / redis / backend / web） |

## 快速开始

前置：Docker（Docker Desktop 或 docker engine + compose 插件）。

```bash
git clone https://github.com/Bat-airs/Transgender-inLands.git
cd Transgender-inLands
git checkout dev

cp .env.example .env
# 在 .env 中设置独立随机的 AUTH_SECRET（至少 32 字节），供本站会话和内部签名使用。
# 本地开发请在 .env 中设置 DEV_MODE=1。
docker compose up -d --build
```

打开 http://127.0.0.1:8787 。首次构建镜像要几分钟。

### MTF Auth 配置

打开 `/login` 进入 MTF Auth。开发环境（`DEV_MODE=1` 或 `NODE_ENV=development`）固定使用公开客户端 `app_T9DdP4daOW0VbgzDfnQ2`，无需客户端密钥。回调支持任意本机端口，地址与浏览器实际访问的站点一致。

- `http://localhost:<端口>/api/auth/callback/mtf`
- `http://127.0.0.1:<端口>/api/auth/callback/mtf`

生产部署设置 `DEV_MODE=0`、`NODE_ENV=production` 和实际的 `APP_URL`，配置 `MTF_AUTH_CLIENT_ID` 与 `MTF_AUTH_CLIENT_SECRET`。管理权限依据 MTF Auth 客户端角色与站内 RBAC 授予。

### 端口

| 服务 | 宿主机端口 |
| --- | --- |
| web | 8787 |
| backend | 14000 |
| MySQL | 13306 |
| Redis | 16379 |

全部可在 `.env` 里改（`WEB_HOST_PORT` 等）。

## 目录结构

```
app/              React Router 应用（routes/ 路由、components/、lib/）
backend/          Go 后端（cmd/、internal/、migrations/）
server/           Node 生产入口（server/prod.mjs）与开发期中间件
android/          Android WebView 壳
legacy-workers/   旧版 Cloudflare Workers + D1 实现（main 分支的代码）
public/ tests/ scripts/ quiz-src/ examples/ docs/
docker-compose.yml
AGENT.md          协作规则（API 命名空间 / 错误格式 / ID 前缀等硬约定，改代码前先读）
```

## 本地开发（不走 docker 的 web）

```bash
pnpm i
pnpm run dev --port 8787
pnpm run typecheck    # react-router typegen + tsc
pnpm run test         # vitest 单元测试
```

后端仍然需要 Go 服务与 MySQL / Redis（按 `.env.example` 的 `MYSQL_DSN` / `REDIS_URL` 指过去）。想省事就跑整套 `docker compose up`。

## 测试

- 单元：`pnpm run test`（vitest）
- 端到端：`node tests/*.mjs`，需要整套服务在跑 + 本机 Chrome（脚本直接访问 `http://127.0.0.1:8787`，部分会驱动无头浏览器跑真 UI）。例如：

```bash
node tests/home-guide.mjs       # 个人主页教程页
node tests/avatar-local.mjs     # 头像上传 / 移除 / 会话同步
node tests/coins-check.mjs      # 鱼板币任务
node --env-file=.env tests/e2e-docker.mjs  # 站点与认证入口
```

`BASE` 可指定本机站点地址。需要登录的脚本只复用 MTF Auth 签发身份对应的本站测试会话，由测试运行器在进程内注入 `MTF_E2E_SESSION`、`MTF_E2E_ADMIN_SESSION`（管理员）和 `MTF_E2E_VETERAN_SESSION`（注册超过 30 天的成员）所需的会话 Cookie 值。不要写入文件或命令历史。请用独立的测试账号，按场景准备准入与任务状态。运营任务测试要求新人账号有一次历史签到且今天未签到。

## 分支约定

- `main`：旧版（Cloudflare Workers + D1），线上在用，不直接改。
- `dev`：重构版开发分支，新功能先落这里。

## 说明

仅供社群内部使用。站内引用的第三方内容（音乐、番剧截图等）版权归原作者。
