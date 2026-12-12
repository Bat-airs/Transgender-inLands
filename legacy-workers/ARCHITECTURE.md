# MTF群岛 · 架构说明

写给想读懂、想接手、想照着做一套自己站点的人。
每一节都先说「为什么这样，而不是那样」，再说代码在哪。

---

## 一、一句话概括

**Cloudflare Workers 跑一个单文件路由 → 26 个业务模块 → D1（SQLite）存数据 → R2 存文件 → 前端是一份不打包、不带框架的原生 JS。**

没有任何构建步骤，没有 npm 依赖（生产环境零依赖），没有服务器。`npm run deploy` 一次，整站上线。

---

## 二、技术栈与选型理由

| 层 | 选择 | 为什么 |
| --- | --- | --- |
| 运行环境 | Cloudflare Workers | 免费额度每天 10 万请求，没有服务器要维护，没有月费 |
| 数据库 | D1（SQLite） | 和 Workers 同机房，`await env.DB.prepare(...)` 就是一次查询，不用连池、不用 ORM |
| 文件存储 | R2 | 和 S3 兼容但**出流量免费**，站里图片/附件/聊天文件全走它 |
| 前端 | 原生 JS + hash 路由 | 单个 `app.js` 3700 行，没有 React/Vue。改一行刷新就生效，不需要 esbuild |
| 样式 | CSS 变量 + 语义 token | 20 套配色 × 9 种外观，`style.css` 里**不写死任何颜色** |
| 测试 | Node 脚本直连 HTTP + 真 Chrome | 70 个 `.mjs`，没有一个测试框架，全是 `node test/xxx.mjs` |
| 邮件 | Resend API | 唯一的外部依赖，只做一件事：把 6 位验证码送到邮箱 |

**为什么不用框架**：这是一个几百人规模的社群站。React 带来的心智负担、构建链的脆弱程度，远大于它能省下的工作量。原作者（以及接手的人）真正需要的，是**打开文件就知道这一行在干什么**。

**为什么不用 ORM**：D1 的 API 已经足够短，`prepare().bind().first() / .all() / .run()` 四个方法覆盖全部需求。加一层 ORM 只会让「这条 SQL 到底发出去长什么样」变得不可见——而这个站在排查性能问题时恰恰需要看到 SQL。

---

## 三、目录结构

```
transgender-inlands/
├── src/                    ← Worker 后端，27 个模块，纯 ESM
│   ├── index.js            ← 唯一的入口：把 URL 分派到下面这些模块（256 行）
│   ├── lib.js              ← 公共件：now/uid/sha256/json/err、邮箱规范化、站规禁词表、联系方式清洗
│   ├── auth.js             ← 邮箱验证码登录、会话、UID 分配
│   ├── adminauth.js        ← 后台独立账号（PBKDF2 10 万次迭代）
│   ├── profiles.js         ← 资料、审核、可见性、删号、紧急下线
│   ├── posts.js            ← 广场发帖、附件（R2）、图片
│   ├── chat.js             ← 聊天系统（965 行，最大的模块）
│   ├── quizbank.js         ← 题库 CRUD、抽题、卷子指纹
│   ├── quiz.js             ← 79 道内置题目的种子数据
│   ├── social.js / oidc.js ← GitHub / Google / X / 跨岛(Keycloak) 登录
│   ├── crisis.js           ← 紧急求助告警与邮件
│   ├── tickets.js          ← 工单（用户侧 + 管理员侧）
│   └── ...                 ← 其余按功能一个文件
├── public/                 ← 静态资源，Worker 的 ASSETS binding 直接吐
│   ├── app.js              ← 整个前端（3727 行）
│   ├── admin.html          ← 整个后台（1585 行，13 个标签页）
│   ├── themes.css / skin.css / style.css   ← 配色 / 外观 / 组件
│   ├── theme.js            ← 主题切换 + 跨标签同步
│   ├── vendor/             ← echarts、grapesjs、qrcode（只在需要的页面加载）
│   └── *.html              ← 站规、隐私、纪念墙、模拟答题
├── migrations/             ← 29 个增量迁移，一个功能一个文件，老库按序号跑
├── schema.sql              ← 47 张表的完整定义（新库一次建完）
├── test/                   ← 70 个测试脚本
├── wrangler.toml           ← 绑定关系：D1 / R2 / ASSETS / cron / 环境变量
└── package.json            ← 只有两个 devDependency：wrangler、playwright-core
```

---

## 四、一次请求发生了什么

```
浏览器 ──► Cloudflare 边缘节点
              │
              ├─ 静态文件？（/app.js、/style.css、/logo.png…）
              │     └─► ASSETS binding 直接返回，**不执行 Worker**
              │
              └─ 命中 run_worker_first 的路径（/api/*、/admin*）
                    └─► src/index.js 的 fetch(req, env)
                          │
                          ├─ 1. 判断 /admin 系列 → 校验后台会话 → 分派到 adminauth/admin
                          ├─ 2. 判断 /api/xxx → 按 method + 路径匹配到具体模块
                          ├─ 3. 从 cookie 的 sid 取出当前用户（currentUser）
                          ├─ 4. 没登录的接口直接 401，需要管理员再拦一次
                          └─ 5. 交给业务模块 → 读写 D1/R2 → 返回 JSON
```

三个值得注意的设计：

**① 静态资源不经过 Worker。** `wrangler.toml` 里 `run_worker_first` 只列了 `/api/*` 和 `/admin*`。其余请求由 Cloudflare 的静态托管直接响应，**不消耗 Worker 的调用额度**，也不增加冷启动延迟。这是免费额度能撑住的关键。

**② 路由是一串 if，不是路由器。** `index.js` 里 100 多个 `if (m === 'GET' && p === '/api/xxx')`。看起来土，但它带来一个很大的好处：**任何一条接口你都能在同一个文件里搜到，不需要跳三层去猜这个路径绑定到哪个 controller**。代价是文件不能无限长——现在 256 行已经开始拥挤了。

**③ 路径匹配有防绕过。** 先 `decodeURIComponent` 再判断 `/admin` 前缀，否则 `/admin%2Ehtml` 这类编码会被当成静态文件放过去。

---

## 五、数据模型（47 张表）

不逐个列，按「这块数据为谁而存在」分组：

| 分组 | 表 | 说明 |
| --- | --- | --- |
| 身份 | `users` `sessions` `admins` `admin_sessions` `oauth_identities` `oidc_states` `social_signups` | 站内用户和后台管理员**完全分开两张表、两套 cookie** |
| 准入 | `otp_codes` `invites` `invite_uses` `quiz_attempts` `quiz_questions` `quiz_meta` `quiz_edit_log` | 邀请码 + 答题 + 邮箱验证码，三道闸 |
| 资料 | `profile_images` `user_home` `user_home_images` `home_images` | 头像/相册、个人主页（含 GrapesJS 工程）、站点主页图 |
| 社交 | `contact_requests` `friendships` `friend_requests` `blocks` `reports` `reveal_quota` | 联系方式申请、好友关系、拉黑、举报 |
| 内容 | `posts` `post_images` `post_files` `crisis_alerts` | 广场帖子；`post_files` 只存 R2 的 key |
| 聊天 | `conversations` `chat_members` `chat_messages` `chat_uploads` `chat_stickers` | 私信和群聊**共用一套表**，靠 `kind` 区分 |
| 服务 | `tickets` `ticket_messages` `ticket_images` `coin_txns` `memorials` `audit_log` `site_config` | 工单、鱼板币流水、纪念墙、操作日志、站点配置 |

**三条贯穿全站的约定：**

1. **配置存 KV 表，不存代码。** `site_config` 是 `(k, v)` 两列。公告、注册开关、抽题数、及格分、建群价……后台改完立刻生效，**不需要重新部署**。这也意味着改错配置不用回滚代码。
2. **文件本体永远不进 D1。** 图片、附件、聊天文件都在 R2，D1 只存 `r2_key` 和元数据。例外是用户上传的小图（头像、帖子配图、工单配图）——它们压缩后 < 500KB，存 base64 在 D1 里反而更简单，省掉一次 R2 往返。
3. **一切变更留痕。** `audit_log` 记录所有管理动作，`coin_txns` 记录每一枚鱼板币的进出（带变动后余额），`quiz_edit_log` 记录题目的每次改动。**钱和权限的每一笔都要能倒查。**

---

## 六、认证：三条路，一套会话

```
① 邮箱验证码        输入邮箱 → 收 6 位码 → 校验 → 建会话
② 第三方 OAuth      GitHub / Google / X → 授权码 → 换 token → 查用户 → 建会话
③ 跨岛账号 Keycloak  auth.mtf.mom → OIDC 授权码 + PKCE → 拿 sub → 建会话
```

三条路的终点都一样：往 `sessions` 表插一行，把 token 的 SHA-256 存进去，原文塞进 `sid` cookie（`HttpOnly; Secure; SameSite=Lax`）。

**为什么 token 只存哈希**：数据库泄露时拿不到可用的会话。这是最低成本的纵深防御。

**会话有效期**：勾「记住我」30 天，不勾 1 天。滑动续期——每天最多续一次，避免每次请求都写库。

**代价很实的取舍**：验证码是 6 位数字，10 分钟有效，同一行最多错 5 次。为了防止刷，`otp_codes` 同时按邮箱（5 次/小时、10 次/天）和 IP 哈希（10 次/小时、50 次/天）限流。**本地开发时所有这些限流都关掉**（`DEV_MODE=1`），因为本地所有请求共用空 IP 桶，10 次就撞死。

**后台是另一套。** `admins` 表 + `asid` cookie + `SameSite=Strict` + PBKDF2（10 万次迭代）。站内用户登录**永远进不了后台**。这是有意设计的：即使某个用户账号被盗，后台也打不开。

---

## 七、权限：每一层都自己算一遍

这里有一条硬规则：**前端只决定按钮显不显示，后端每个写操作都重新校验。**

以群聊为例，权限判定集中在 `src/chat.js` 的 **`permsOf(conv, member)`** 一个函数里：三个角色（owner / admin / member）× 五个权限位（禁言、拉人、改资料、设管理员、解散）。前端拿到结果画按钮，后端每次写操作再调用一次。

**为什么不用中间件统一鉴权**：因为权限不是「能不能访问这个路径」，而是「这个人在这条数据的这个位置上能不能做这件事」。伪造成本最低的做法，就是让每个处理函数自己声明它需要什么。

越权测试在 `test/chat-api.mjs` 里占了很大比重（99 项，其中相当一部分是「A 试图操作 B 的群」）。

---

## 八、前端：一份文件，一条路由函数

`public/app.js` 的结构：

```
工具函数（图片压缩、对话框、右键菜单、入场动画）
    ↓
每个页面一个 viewXxx() 函数
    ↓
路由：window.onhashchange → 解析 #/xxx → 调对应的 view
```

**hash 路由而不是 History API**：因为整站是静态托管，没有服务端可以配 rewrite 规则。`#/feed/med` 永远不会打到服务器，刷新也不会 404。

**每个页面函数直接返回 HTML 字符串**，用模板字符串拼装。插值一律先经过 `esc()` 或 `rich()`（Markdown 渲染器）过一遍。这是这个站最容易出 XSS 的地方，所以 `rich()` 会转义裸露的 HTML 标签。

**2.5 秒轮询拉新消息**（`/api/chat/conversations/<id>/messages?after=<ms>`）。不是 WebSocket，因为 Workers 的 WebSocket 要额外处理 hibernation，而 2.5 秒的延迟对一个聊天功能完全够用，实现成本差一个数量级。

**主题与外观分离**：`themes.css` 只管颜色变量，`skin.css` 只管面层怎么画（阴影、模糊、描边）。九个外观里 `liquid` 那个用 SVG 滤镜做了真折射（`liquid-glass.js`，仅 Chromium，其余浏览器退回毛玻璃）。

---

## 九、后台

`public/admin.html` 1585 行，13 个标签页，同样是原生 JS。它和前台共享配色系统，但布局独立。

后台的核心页面是**审核队列**：用户资料要审、个人主页要审、题库题目要审。这个站的设计哲学是 **人审优先于机器判断**——因为社区规模小，误伤的代价远高于漏判的代价。

---

## 十、测试

70 个 `.mjs`，两种形态：

| 形态 | 做法 | 适合 |
| --- | --- | --- |
| **API 测试** | `fetch` 直打本地 8787，断言 JSON 字段 | 权限矩阵、边界值、并发 |
| **UI 测试** | `playwright-core` 连真 Chrome（CDP），跑真页面 | 点击流程、布局、断点、动画时序 |

**为什么不用 Jest/Vitest**：测试只跑本地真实服务，不存在 mock 需求。一个 `node test/xxx.mjs`，失败时打印 `FAIL 名称 实际值`，退出码非 0。就这样。

**测试的准备方式**值得学：多数测试脚本自己起一个隔离的 D1（`--persist-to .wrangler-xxx`），自己灌种子数据，跑完删掉。所以你可以同时跑十个测试互不干扰。

---

## 十一、部署

```bash
npx wrangler d1 create transgender-inlands          # 建库，id 填进 wrangler.toml
npx wrangler d1 execute transgender-inlands --remote --file=schema.sql
npx wrangler r2 bucket create transgender-inlands-files
npx wrangler secret put OTP_SALT            # 以及 RESEND_API_KEY / TURNSTILE_SECRET
npm run deploy
```

老库升级按 `migrations/` 的序号一个个跑，**不要跳号**。

---

## 十二、已知问题与设计债

诚实列出来，接手的人先看这里：

1. **面基广场还是占位页。** `#/meet` 只显示「建设中」，省市级筛选和漂流瓶的坑已经踩过一轮，照着改就行。
2. **没有年龄门槛。** `validBirthday()` 只校验格式和未来日期，未成年人可以注册。面基功能上线前必须补。
3. **`rules.html` 有一句不实描述**：「谁看过你的联系方式都有记录」——代码里 `reveal_quota` 只记次数，没记谁看过。要么补表，要么删掉这句话。
4. **举报可以重复提交。** `reports` 表没有 `UNIQUE(reporter_id, target_id)`，同一人可以连点 20 次。信誉分如果读举报数，这个洞会直接废掉分数。
5. **`index.js` 路由该拆了。** 100 多个 if 挤在 256 行里，已经到极限。
6. **没有 D1 每日备份。** cron 只用来清理解散的群。数据库挂了没有恢复路径。

---

## 十三、给想学的人的三个建议

**① 先读 `schema.sql`，再读代码。**
47 张表就是 47 个「这个站认为世界上有哪些东西」。读完你就知道它在做什么了，比读任何文档都快。

**② 从一个完整的小功能纵向读穿。**
推荐「鱼板币」：`coins.js`（75 行）→ `coin_txns` 表 → `index.js` 里三条路由 → `app.js` 里的 `viewCoins()`。一条线读完，你就理解了这个站从数据库到界面的全部路径。

**③ 别照抄架构，照抄取舍。**
这套东西的真正价值不是「用 Workers」，而是「为了一个小社区，可以砍掉多少东西」：没有框架、没有 ORM、没有 WebSocket、没有测试框架、没有 microservice。**每一个「没有」背后都是一次权衡，而且都能被反驳**——你要做的是自己判断这刀该不该砍，而不是复制结论。
