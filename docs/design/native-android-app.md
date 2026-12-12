# MTF群岛 原生 Android App 设计（v0.1 · 已弃用）

> **2026-12-12 拍板：不走原生，改用 WebView 网页壳。**
> 本文件仅作归档保留：当初评估的原生方案（Kotlin + Compose 重写全站、底部导航、离线缓存、
> 原生登录 token 等）不再实施。现行实现见 `docs/design/android-web-shell.md`
> 与代码 `android/`。
>
> 状态：设计阶段，未动工。涉及后端改动的部分需要先拍板再排期。
> 目标：Kotlin + Jetpack Compose + Material 3 原生客户端，覆盖现有 Web 全站功能；
> 沿用现有视觉基因（跨性别旗夜配色、半透明卡片、粉色主色），按移动端重排布局与交互；
> 底部导航栏（NavigationBar）五个一级入口。

## 1. 约束与边界

- **不套 WebView**：所有界面 Compose 原生绘制，仅调用后端 HTTP API 与 SSE。
- **全站覆盖**：现有 Web 路由（18 个）全部有对应原生页面，含管理后台（按 RBAC 显隐）。
- **视觉**：沿用 `mtf-night` 色板与「玻璃卡片」质感；不做全新视觉语言。
- **并行维护**：Web 与 App 是两套 UI，共用同一后端 API；Web 的管理/编辑器能力保留，App 不替代它。
- **首版不带推送**：先做前台实时（SSE），FCM 推送放 M5 可选项。

## 2. Web 路由 → App 页面映射

| Web 路由 | App 页面 | 一级/二级 | 权限 |
| --- | --- | --- | --- |
| `/` | 发现 · 主页（欢迎 + 名录入口 + 统计） | 底部 Tab 1 | 游客可读 |
| `/` 名录列表 | 发现 · 群岛名录（列表 + 地区/关键词筛选 + 分页） | Tab 1 内切换 | 游客可读 |
| `/feed` | 广场 · 帖子流（无限滚动） | Tab 2 | 游客可读 |
| `/feed/:postId` | 帖子详情（正文/图片/评论串/点赞/收藏/举报） | push | 游客可读 |
| `/chat` | 消息 · 会话列表 ⇄ 聊天页（单栏切换） | Tab 3 | gate 通过 |
| `/gate` | 准入答题（分页答题 + 提交结果） | push | pending_gate |
| `/memorial` | 互动 · 纪念墙 | Tab 4 | 游客可读 |
| `/meet` | 互动 · 漂流瓶（列表/扔瓶/删除） | Tab 4 | gate |
| `/tickets` | 互动 · 工单（列表 + 新建） | Tab 4 | pending_gate 可用 |
| `/coins` | 互动 · 鱼板币（余额 + 签到） | Tab 4 | gate |
| `/bookmarks` | 互动 · 我的收藏 | Tab 4 | 登录 |
| `/u/:userId` | 他人主页（装饰左/右列 + Markdown 主页 + 留言板） | push | 游客可读（隐藏用户 404） |
| `/account` | 我的 · 账号安全（头像裁切、资料、会话管理、扩展资料） | Tab 5 → push | 登录 |
| `/me/home` | 我的 · 主页编辑（Markdown + 沙盒 HTML 预览） | push | 登录 |
| `/me/decor` | 我的 · 装饰编辑（左右列、元素拖拽、音乐/计数/留言板） | push | 登录 |
| `/themes` | 我的 · 主题与外观 | push | 登录 |
| `/admin` | 管理后台（概览/用户/举报/工单/配置/题库） | 我的 → 管理 | 按 RBAC |
| `/login` | 登录（邮箱验证码 / MTF Auth） | push | 游客 |

## 3. 信息架构与底部导航

Material 3 `NavigationBar`，5 个一级入口（始终可见，详情页 push 全屏）：

1. **发现**（Explore）：站点主页 + 群岛名录，顶部搜索/筛选，卡片流。
2. **广场**（Feed）：帖子流；FAB「发帖」；下拉刷新 + 无限滚动。
3. **消息**（Chat）：会话列表，未读角标；进入后单栏聊天（返回键回列表）。
4. **互动**（Together）：纪念墙、漂流瓶、鱼板币、工单、收藏——用二级 Tab/宫格进入，避免 6 个 tab 拥挤。
5. **我的**（Me）：本人主页（装饰、留言板）、账号资料、主页编辑、装饰编辑、主题、管理后台入口、退出登录。

二级页面全部走 `NavHost` push（返回箭头 + 系统返回）。管理后台按权限显示入口，内部继续用底部/顶部子导航。

## 4. 设计 Token（从 Web 主题提取）

- **色板（mtf-night）**：paper `#0e1a23`、card `#13222c`、card2 `#1a2d39`、ink `#e8f4fa`、
  soft `#a3bcc9`、faint `#6f8b99`、line `#22394a`、lineStrong `#2e4b60`、
  accent `#f5a9b8`、accentInk `#13222c`、accentWeak `#2a1f28`、blue `#5bcfea`、
  ok `#7dd8b0` / bad `#f0808f` / warn `#f2c66d`、scrim `rgba(0,0,0,0.6)`。
  浅色主题沿用 `mtf`（paper `#ffffff` / ink `#16323f` / accent `#f5a9b8`），跟随系统或用户选择。
- **字体**：系统无衬线（Noto Sans SC / 思源黑体）；M3 typography 映射：标题 22/18/16、正文 14、说明 12。
- **形状**：卡片 16dp、按钮 16dp、Chip 8–10dp、BottomSheet 顶部 24dp、对话框 20dp。
- **玻璃质感**：`surface` 用 48%–60% 不透明度的 card 色 + `RenderEffect.createBlurEffect`（Android 12+）；
  低版本回退为不透明 card，不做假玻璃。
- **标志色**：顶栏底部 4dp 跨性别旗渐变条（与 Web 一致）；主按钮粉底深字。
- **动效**：页面切换 220ms、弹层 200ms；尊重系统「减少动画」。

## 5. 页面级设计要点（原生特有交互）

1. **登录**：邮箱 → 验证码两步（6 位分格输入，自动读短信/粘贴板填充）；MTF Auth 走 Custom Tabs + PKCE 回调（`mtfinlands://auth`）。
2. **发现**：顶部大标题 + 搜索框；地区筛选为 FilterChip 横向滚动；名录卡片含头像/地区/标签。
3. **广场**：卡片流（头像、正文截断、多图九宫格、点赞/评论/收藏行）；发帖页支持相册多选、图片编辑（裁切/压缩）、Markdown 与预览切换。
4. **帖子详情**：图片查看器（双指缩放/滑动切换）、评论展开、下拉刷新、底栏评论输入框（键盘吸附）。
5. **聊天**：会话列表（头像+最后一条+时间+未读圆点）；聊天页气泡、长按复制、发送状态、SSE 实时、断线重连；输入区随键盘上移。
6. **互动**：纪念墙瀑布卡片；漂流瓶 3D 轻动效（仅装饰，不耗电）；工单为表单页；鱼板币为余额卡+签到按钮。
7. **我的/主页**：头像点击换（复用 Web 的裁切逻辑：方形裁切框+圆形预览），资料表单分组；主页 Markdown 渲染 + 沙盒 HTML 用 `WebView`（只渲染内容、禁 JS 交互网络），装饰左右列在窄屏折叠为可滑动的元素条。
8. **装饰编辑**：画布手势（拖拽/双指缩放旋转）、元素属性面板（底部 Sheet）、音乐选择、计数牌、留言板预览；保存时整体提交 JSON。
9. **答题**：单选分页 + 进度条 + 提交即判分；历史成绩。
10. **管理后台**：列表用 LazyColumn 卡片（手机替代宽表格），批量操作用长按多选；只做常用（用户/举报/工单/配置/题库）。

## 6. 技术架构

- **栈**：Kotlin 2.x、Compose BOM、Material 3、Navigation Compose、Hilt、Retrofit + OkHttp + kotlinx.serialization、Coil、DataStore、OkHttp SSE、WorkManager（草稿/重试）、Paging 3（名录/广场）。
- **模块**：`:app`、`:core:ui`（主题/组件）、`:core:network`、`:core:auth`、`:feature:discover|feed|chat|together|me|admin|gate`。
- **鉴权**：`accessToken`（Bearer）存 EncryptedSharedPreferences；启动静默续期；401 统一跳登录。
- **实时**：`/chat/events` SSE（Authorization 头），App 前台建立连接；后台断连，回前台补拉未读。
- **缓存**：列表页 Room 缓存最近一页 + DataStore 保存草稿；图片 Coil 磁盘缓存。
- **上传**：`POST /files` multipart；图片压缩在客户端完成（长边 ≤2048，JPEG/WebP）。
- **深链**：`mtfinlands://u/{id}`、`mtfinlands://post/{id}`、`mtfinlands://chat/{conv}`。
- **最低版本**：minSdk 26（Android 8.0），targetSdk 35。

## 7. 后端改造清单（原生必需）

1. **原生登录 token**：新增 `POST /backend-api/auth/native/email/verify`：校码后直接签发
   accessToken（JWT, 15min）+ refreshToken（30d, 服务端可撤销），不依赖 Auth.js Cookie。
2. **MTF Auth（OIDC）PKCE**：`GET /auth/native/authorize`（302 到 IDP，带 PKCE challenge）、
   `POST /auth/native/callback`（code+verifier 换 token）；App 用 Custom Tabs 打开，深链回传。
3. **SSE 鉴权**：确认 `/chat/events` 接受 `Authorization: Bearer`（当前实现继承中间件，应已支持，需实测）。
4. **推送（可选）**：FCM token 注册接口 + 后台事件推送（M5）。
5. **版本检查**：`GET /backend-api/app/version` 返回 latest/minSupported/下载地址。
6. **CORS**：原生无需；但保留 Web 现有行为。

> 1、2 是硬阻塞：没有它们 App 只能读不能登录写。需在后端先加，约 2–3 天（含测试）。

## 8. 里程碑

- **M0 骨架（3–4 天）**：工程/主题/导航/网络/登录（邮箱验证码）+ 发现页只读 + 底部导航。
- **M1 广场（4–5 天）**：帖子流、详情、评论、发帖（多图+Markdown）、点赞/收藏/举报。
- **M2 聊天（4–5 天）**：会话列表、聊天、SSE 实时、未读、前台通知。
- **M3 我的（5–6 天）**：账号资料、头像裁切、主页编辑、装饰编辑器（拖拽画布是最大块）。
- **M4 互动与门禁（4–5 天）**：答题、纪念墙、漂流瓶、工单、鱼板币、收藏、好友。
- **M5 管理与发布（3–4 天）**：管理后台常用页、设置、深链、版本检查、打包签名、内测分发。

总计约 5–7 周（单人节奏，含联调与真机回归）。

## 9. 验收标准

- 真机（Android 8–15）竖屏全流程可用：登录 → 答题 → 广场读/写 → 发评论 → 聊天实时 → 改资料/头像 → 编辑主页/装饰 → 管理后台。
- 无横向溢出、无 WebView 包裹的页面（除沙盒 HTML 预览）、返回键行为正确、键盘不遮挡输入。
- 冷启动 ≤2.5s（中端机）；列表滚动 60fps；图片加载有占位与失败重试。
- 视觉与 Web 版气质一致（配色/圆角/旗条），非「另一套 App」。

## 11. 用户确认的补充（2026-12-11）

- **登录双通道都必须做**：邮箱验证码登录 + MTF Auth（OIDC PKCE），缺一不可。
- 视觉参考：QQ 的消息列表（头像 + 名称/等级 + 最后一条消息 + 时间 + 未读角标 + 免打扰图标、深色底、底部 4 tab）；X/Twitter 的信息流（全宽图片卡片、底部 5 tab、细线图标、胶囊高亮）。本 App 取两者的「深色底 + 底部导航 + 列表卡片」骨架，不照搬具体功能（频道/联系人/动态不是本项目模块）。
- **本机 SDK 位置：`F:\dsh-sdk`**（platforms;android-35、build-tools;35.0.0、platform-tools、cmdline-tools 已装；无 emulator / system-image）。`ANDROID_HOME` / `ANDROID_SDK_ROOT` 已指向该路径。
- 验证设备未定：模拟器（需再装 emulator + system-image，约 1.5 GB）或真机 USB 调试（需在手机上开 USB 调试并插线）。

## 12. 风险

- **两套 UI 并行维护**：Web 加功能时 App 要跟；建议后端先稳定 API，App 以「API 版本」为契约。
- **原生登录/IDP** 是最大技术风险，先做 PoC 再铺页面。
- **装饰编辑器**（自由拖拽 + 音乐 + 留言板）在手机上体验需重新设计，不是照搬 Web。
- **审核与合规**：若上架国内商店，需要实名/隐私政策/内容审核链路，周期可能长于开发。
- **环境**：本机 Android SDK 未安装（`ANDROID_HOME` 指向不存在的目录），需先装 SDK 与 Gradle 工具链。
