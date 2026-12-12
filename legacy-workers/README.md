> 这是旧版（Cloudflare Workers + D1）的说明文档，对应仓库 main 分支的线上实现。新版（dev 分支，React Router + Go 后端）的说明见仓库根目录 README.md。

# MTF群岛（transgender-inlands）

面向中文跨性别社群的同城名录：Cloudflare Workers + D1 + Resend，前端是纯 HTML/JS，不依赖构建。

## 本地跑
```
双击 start.cmd            # 自带窗口，日志（含验证码）就在那个窗口里
npm i                     # 第一次需要
npm run db:local          # 建表（全新库用这个）
node scripts\migrate.mjs --persist .wrangler-v031   # 老库补迁移（见下）
npm run dev               # 或者用命令行：http://127.0.0.1:8787
py -3 test\smoke.py        # 18 项冒烟（另开终端，dev 运行中）
node test\quiz-api.mjs     # 49 项：邀请码 / 准入 / 题库 / 权重抽题 / 后台增删审接口
node test\register-handle.mjs    # 12 项：用户名注册必填、格式、唯一、设定后锁定不可改
node test\register-handle-ui.mjs # 15 项：真 Chrome：注册页用户名和邀请码一起问、资料页用户名锁定
node test\auth-split.mjs         # 10 项：登录/注册分家（mode=login|register 拦错门、码不白烧、不带 mode 兼容老行为）
node test\auth-split-ui.mjs      # 26 项：真 Chrome：登录页只认老邮箱→带去注册→注册成功→注册页拦老邮箱→带去登录→登录成功
node test\quiz-types.mjs   # 45 项：五种题型 / 编辑 / 批量导入 / 自定义分类 / 配图 / 卷子指纹
node test\totp-api.mjs     # 14 项：绑定验证器、登录二次验证、关闭（含 60 秒等码）
node test\totp-qr-ui.mjs  # 8 项：真 Chrome：绑定弹窗出二维码 → jsQR 解码内容 = otpauth 链接 → 填码绑定
node test\gate-config.mjs   # 23 项：按题型 / 按分类设置准入抽题、题不够时的报错、恢复默认
node test\ui-gate.mjs      # 32 项：真 Chrome 走完邀请码注册→多选方向答题→填资料→题库
node test\home.mjs         # 19 项：主页 Markdown 渲染 / 图片上传 / 沙盒脚本块 / 接口
node test\user-home.mjs    # 20 项：个人主页保存/送审/审核/图片可见性/删除
node test\user-home-ui.mjs # 12 项：真 Chrome：GrapesJS 加载→Markdown 源码→送审→公开页沙盒 iframe
node test\home-builder.mjs # 17 项：可视化主页保存/消毒/审核可见性/大小限制/清空
node test\profile-rich.mjs # 44 项：性别/生日/HRT/推特/位置/头像/相册/可见性/重审
node test\profile-rich-ui.mjs # 24 项：真 Chrome：资料卡→裁剪头像→相册→GrapesJS 搭页→公开页
node test\home-full.mjs    # 7 项：真 Chrome：```html full 全页覆盖层铺满视口、不吃鼠标、键盘转发
node test\snake-band.mjs   # 7 项：边框贪吃蛇只在外圈活动、画布透明、可接管方向键
node test\admin-full.mjs   # 35 项：用户管理/举报/站点设置/日志/邀请码使用明细接口
node test\admin-ui.mjs     # 49 项：真 Chrome 操作后台各标签页（含加/删选项、抽题设置、题目权重）
node test\admin-nav-ui.mjs # 18 项：真 Chrome：左侧分组导航、当前页高亮、活动分组自动展开、菜单筛选
node test\admin-review-ui.mjs # 32 项：真 Chrome：审核中心四个 tab、勾选/全选、批量通过与确认框、#queue 兼容、影子封禁与信誉分页
node test\review-api.mjs   # 25 项：/review/summary 与 /review/batch（幂等、状态守卫、参数校验、去重）
node test\admin-perms.mjs  # 65 项：权限分级（能力表、会话等级、建号/改级/删号规则、改级踢会话、最后一个 root）
node test\terminal-api.mjs # 35 项：终端命令解析/权限闸/与网页同源/事件流游标（含「命令真写库」的 SQL 复核）
node test\terminal-ui.mjs  # 27 项：真 Chrome：敲命令、输出上色、↑历史、Tab补全、clear、事件流自动滚动、离开停轮询
node test\trsh-cli.mjs     # 33 项：命令行客户端（Python/PowerShell/cmd/POSIX sh 四条通道输出一致、退出码、编码纪律）
node test\front-nav-ui.mjs # 21 项：真 Chrome：前台左侧分组导航（岛屿/广场/社交/我的）、高亮、折叠持久化、角标、窄屏横排
node test\motion-ui.mjs    # 28 项：真 Chrome：页面块/卡片自上而下逐个入场、悬停上浮、聚焦环、对话框、减少动效、后台表格行
node test\admin-auth.mjs   # 33 项：后台初始化第一个管理员/登录/会话时长/改密/加删管理员/限流
node test\admin-login-ui.mjs # 21 项：真 Chrome：未登录跳转→初始化/登录→账号页改密→退出
node test\chat-api.mjs    # 99 项：会话/群聊/权限矩阵/禁言/机器人/表情包/解散保留与导出/建群扣币/撤回/引用/@/附件/越权
node test\chat-ui.mjs     # 43 项：真 Chrome：三栏、联系人、发消息、表情、表情包、引用、机器人、群成员与权限面板、建群、窄屏
node test\im-api.mjs       # 17 项：私信开对话/发文字图片语音/未读/已读/增量拉取/越权
node test\im-ui.mjs        # 7 项：真 Chrome：私信双栏、气泡、界面里发消息
node test\uid.mjs          # 20 项：UID 发号/唯一性/按 UID 找人/拉黑与隐藏/新用户分配
node test\uid-ui.mjs       # 8 项：真 Chrome：我的资料 UID、主页 UID、加好友按 UID 查找
node test\im-retention.mjs # 8 项：文字 30 天/图片 3 天/语音 7 天清理 + 三种消息都带时间戳
node test\sim-quiz.mjs     # 24 项：模拟答题演示页 /sim.html（全流程、可多选、零接口、零存储）
node test\anime-ui.mjs     # 15 项：二次元区角色卡、四类筛选、导航入口（含登录后）
node test\errors-cleanup.mjs # 74 项：错误落库/合并去重/接口权限/清理预演与安全不变式/scheduled 绝不抛/终端命令
node test\admin-ops-ui.mjs   # 31 项：真 Chrome：运维页错误列表、堆栈折叠、排序筛选、删一条、清理预演、窄屏
```
`start.cmd` 发现服务已经在跑时不会重复启动，只打开浏览器。
（连着反复跑整套测试可能撞上「同一 IP 一小时 10 次发码」的限流，歇几分钟再跑就行。）

## 迁移纪律（血的教训）

`schema.sql` 只负责**全新库**；已有库靠 `migrations/*.sql` 增量补。两者必须同步改：
给表加列时，`schema.sql` 的建表语句和对应 `migrations/NNN_*.sql` 都要写，漏一边就是
「全新库能跑、老库 500」就是这么来的——`quiz_questions.weight` 只在 027 里，
`.wrangler-v031` 停在 026，后台保存题目直接 500（`no such column: weight`）。

- 补老库：`node scripts\migrate.mjs --persist .wrangler-v031`（跑过的记进 `d1_migrations`，幂等）
- 只看要跑哪些：加 `--dry`
- 迁移里 `ALTER TABLE ... ADD COLUMN` 没有 `IF NOT EXISTS`，migrate.mjs 会按 `pragma_table_info` 自动跳过已存在的列
- `CREATE TABLE IF NOT EXISTS` 遇到**结构已过时**的同名表会直接跳过，不会改表——升级表结构要显式
  `DROP`+`CREATE`（先确认表为空）或写 `ALTER`，别指望 IF NOT EXISTS 帮你迁移
- 换 `--persist-to` 目录 = 换一个库。dev server 用的哪个目录，`migrate.mjs --persist` 就得指哪个，
  否则会出现「迁移都跑过了但页面照样报错」

后台：`/admin`，**独立账号登录**（`/admin/login`），和站内用户完全分开：

- 第一次打开时若 `admins` 表是空的，登录页会变成「创建管理员账号」——填用户名 + 至少 10 位密码即可。
  线上想加一道保险就 `wrangler secret put ADMIN_SETUP_TOKEN`，初始化表单会多一个口令输入框。
- 之后用后台账号密码登录；勾「7 天内记住我」= 7 天，不勾 = 12 小时。登录失败 15 分钟内错 10 次（同一 IP）
  或 8 次（同一账号）会临时锁住。
- 后台「账号」页：改自己的密码（会踢掉其它设备上的后台登录）、添加/删除管理员（不能删自己，至少留一个）。
- 站内用户登录（sid）**不能**进后台；`x-dev-admin` 测试头只在 `DEV_MODE=1` 有效，线上忽略。
- 前面挂 Cloudflare Access 也可以，请求头里的邮箱直接放行（此时后台页顶栏显示 `access:邮箱`）。
- 导航分五组：概览 / **审核**（审核中心、用户主页）/ 内容（主页、广场、紧急求助、纪念墙）/
  用户与秩序（用户、工单、影子封禁、信誉分）/ 运营（题库、邀请码）/ 系统（设置、日志、运维、终端、账号）。
- **权限分级**（`admins.level`，数字越小权限越大；定义在 `src/perms.js`）：

  | 等级 | 角色 | 说明 |
  | --- | --- | --- |
  | 0 | rootadmin 超级管理员 | 岛主，全部权限，含管 root |
  | 1 | superadmin 高级管理员 | 仅次于 root；能管 admin / review 账号 |
  | 2 | admin 管理员 | 日常运营全部能力，**不能**管账号 |
  | 3 | review 审核员 | 和 admin **同级**（能力表里两项完全一致） |
  | 10 | user 普通用户 | 站内用户，不在 `admins` 表里 |

  能力表在 `src/perms.js` 的 `CAPS`；要改成「风纪只能审内容、碰不到站点设置」，把对应那行的
  `[0,1,2,3]` 改成 `[0,1,2]` 即可（`test/admin-perms.mjs` 会立刻告诉你哪条断言跟着变）。
  账号管理两条硬规则：只能操作等级比自己**低**的；谁都不能动自己（防自锁）。改等级会踢掉对方会话。
  迁移 `migrations/032_admin_levels.sql` 把最早建的账号升为 0，其余一律默认 3 —— **迁移不给人升级**。
- **后台终端**（`#term`）：能和网页做同一批事，但不是另写一套后端 —— 每条命令都通过
  `POST /admin/api/term/exec` 回到 `adminApi` 的**同一条路由**，所以权限闸、CSRF、审计和网页完全一致，
  两边行为不可能分叉。命令表在 `src/terminal.js`，`help` 看全部，`help <命令>` 看用法；
  ↑↓ 翻历史、Tab 补全、`clear` 清屏（纯前端，不走网络）。
  运维三条：`errors`（错误记录，`--v` 看堆栈、`--sort count` 按次数）、`error-clear`（删一条/全清/删过期）、
  `cleanup`（过期数据，**默认预演**，`--run` 才真删）。
- **「全部交互都有终端」**：终端下半部分是事件流，每 3 秒拉 `GET /admin/api/term/events` 的增量。
  事件源就是 `audit_log`，用 `rowid` 当游标（不是 `created_at` —— 同一秒会写多条，用时间戳会漏）。
  所以在网页上点的任何按钮、前台用户的任何动作，都会自己滚进终端里，带时间、动作名和操作人。
  首次打开只给最近 30 条当背景，不刷屏；离开页面后轮询会停（`test/terminal-ui.mjs` 有断言）。
  这里有个以前踩过的坑：`quizbank.js` 原来只写 `quiz_edit_log` 不写 `audit_log`，
  题库的增删改在「日志」页和终端里全是隐形的 —— 现在 `logEdit` 两处都写。

### 命令行客户端（各家终端都能接）

网页终端之外还给了一个命令行客户端，**同一个核心 + 各终端薄壳**，不是每个终端写一份：

| 通道 | 文件 | 用法 |
| --- | --- | --- |
| Python（任意系统） | `tools/trsh.py` | `py -3 tools/trsh.py overview` |
| Windows PowerShell 5.1 / 7+ | `tools/trsh.ps1` | `pwsh -File tools\trsh.ps1 overview` |
| cmd.exe | `tools/trsh.cmd` | `tools\trsh.cmd overview` |
| Linux / macOS / WSL / Git Bash | `tools/trsh.sh` | `sh tools/trsh.sh overview` |

子命令：`login`（`-u/-p`，或 `$TRSH_PASS`）· `logout` · `whoami` · `cmds` · `exec '命令'` · `repl` · `tail`。
裸跑 `trsh` 直接进交互终端，`tail` 像 `tail -f` 一样跟着事件流。

**退出码是契约**，脚本判断靠它：`0` 成功 / `1` 用法错 / `2` 服务端拒绝（权限、校验）/ `3` 网络或登录失效。
`test/trsh-cli.mjs` 会把这三类逐条验一遍。

**跨平台编码纪律**（本机全部实测踩过）：

- `trsh.cmd` 必须存 **GBK(cp936) + CRLF + 无 BOM**，首行 `chcp 936`。存 UTF-8 中文会乱码；带 BOM 首行命令直接失效。
- `trsh.sh` 自己设 `PYTHONIOENCODING=utf-8` / `PYTHONUTF8=1`。不设的话 Git Bash 里 Python 按 cp936 写 stdout，中文全是乱码（实测）。
- `trsh.ps1` 自己设 `[Console]::OutputEncoding`，并把 `$LASTEXITCODE` 透传出去。
- **`trsh.ps1` 必须带 UTF-8 BOM**（和 `trsh.cmd` 的规则正好相反）。Windows PowerShell 5.1 在无 BOM 时按 ANSI(cp936) 读脚本，中文注释变乱码后引号配错，整份脚本报 `Unexpected token ')'` 直接不跑；PowerShell 7 默认 UTF-8 所以不受影响——**只用 `pwsh` 测是发现不了的**（实测踩过）。`edit` 之类按 UTF-8 重写文件的工具会把 BOM 抹掉，改完要补回来，`test/trsh-cli.mjs` 有断言守着。
- Python 侧按平台挑行编辑：POSIX 用 `readline`；Windows 用 3.13+ 自带的 `_pyrepl`；都没有就退化成整行读（**仍然能用**，只是没 ↑ 历史）。
  原因：Windows 上的 CPython 根本没有 `readline` 模块（本机 3.15 实测 `ModuleNotFoundError`）。
- 会话存 `~/.transgender-inlands/session.json`，权限 `0600`。WSL 和 Windows 各有一份（家目录不同），互不影响。

**WSL 注意**：`wrangler dev` 默认只绑宿主 `127.0.0.1`，WSL2 是独立网络命名空间，**连不上**。
要在 WSL 里用，让服务监听所有网卡并放行防火墙：

```powershell
npx wrangler dev --port 8787 --ip 0.0.0.0 --persist-to .wrangler-v031
New-NetFirewallRule -DisplayName "wrangler 8787" -Direction Inbound -LocalPort 8787 -Protocol TCP -Action Allow
```
然后 WSL 里指宿主 IP：`TRSH_SERVER=http://<宿主IP>:8787 sh tools/trsh.sh login`。
（Windows 与 Git Bash 之间直接用 `127.0.0.1` 就行，不用这么麻烦。）

- **审核中心**（`#review`）把要人看的东西收成一处，四个 tab 各自带数量：资料 / 题目 / 分诊 / 举报。
  前三个支持勾选后批量通过、退回（`POST /admin/api/review/batch`，单次上限 200 条）。
  批量**不放宽**：每条更新都带状态守卫，重复提交同一批只会返回 `missed`，不会把已处理的改回去。
  举报是「成立 / 驳回」两种裁决，语义不同，只做逐条。
- 老地址 `#queue`、`#reports` 仍然可用，会落到审核中心对应的 tab（书签和外部文档里到处是这两个链接）。
- **影子封禁**（`#shadow`）：只挡输出不砍输入，她发的东西别人看不到，但她照常能读能求助；
  `sos` 版、危机告警、工单、管理员通知四条路径永远豁免。期限必须逐个指定（默认 7 天，上限 365），
  到期自动解除 —— 无期限的影子封禁等于永久沉默，人会自己走掉且不知道为什么。
- **信誉分**（`#trust`）：分数不对外公开。关键词命中**不扣分**，只进分诊队列（医疗版里「激素」「手术中介」
  都是正常讨论，自动扣分必然误伤最需要这个站的人）。

## 配色与外观（20 套配色 × 9 种外观）
颜色和质感是两条独立的轴：配色决定色板，外观决定面层怎么画。

- **配色**在 `public/themes.css`：每套一组语义变量（`--paper` / `--card` / `--ink` / `--soft` / `--line` / `--accent` / `--accent-text` / `--blue` / `--ok` / `--bad` / `--tag-*` / `--notice-*` …），`style.css` 里不写死颜色。
- 20 套：暖纸（默认）、GitHub 浅/深、Catppuccin 拿铁/摩卡、Solarized 浅/深、Gruvbox 浅/深、Rosé Pine 黎明/夜、One Light/Dark、东京夜、极简黑、高对比、跨性别旗 / 跨性别旗 · 夜。
- **外观**在 `public/skin.css`，属性 `html[data-skin]`，9 种：
  `paper` 纸感（原来的实色纸面）/ `flat` 扁平（发丝线、无阴影无模糊）/ `glass` 毛玻璃 / `acrylic` 亚克力（磨砂更重、颗粒更明显）/ `liquid` 液态玻璃（中性玻璃 + 镜面渐变描边）/ `brutal` 新粗野（2px 黑边 + 硬投影 + 直角）/ `neon` 霓虹（荧光描边 + 发光标题）/ `calm` 平静（低对比、留白多）/ `type` 大字（超大标题 + 紧排）。
- 面层统一走 token：`--surface` / `--surface-2` / `--surface-line` / `--surface-shadow` / `--surface-blur` / `--surface-sat` / `--surface-sheen`。`style.css` 里卡片、弹窗、输入框都写成 `var(--surface)`，所以换外观不用改组件。
- 玻璃系（glass / acrylic / liquid）除卡片外，按钮、筛选片、选项、分段控件、输入框也一起半透明 + `backdrop-filter`，每个控件再用 `::after` 的 1px 渐变环画一圈镜面高光；液态玻璃的配方按 FlareMo 的基线（中性不染主题色、blur 18px/saturate 1.7、左上亮右下暗的描边、暗色减高光去投影），并额外给了整站用的环境色背景和细网点，透明感才看得出来。
- **真折射**（`public/liquid-glass.js`，仅液态玻璃外观 + 仅 Chromium）：给卡片 / 面板 / 按钮按各自尺寸生成一张「圆角矩形法线贴图」（Snell 折射的一维位移曲线铺成二维 RGBA），用内联 SVG 的 `feGaussianBlur → feDisplacementMap → feColorMatrix` 做成滤镜，`backdrop-filter: url(#id)` 挂上去，边缘就把背后的内容像透镜一样掰弯。贴图按「宽×高×圆角」缓存（整页通常只有几种尺寸，26 个元素实测只生成 4 个滤镜）。Safari / Firefox 的 `backdrop-filter` 不支持 `url()` 滤镜，脚本按 UA 判引擎、非 Chromium 直接不挂，保留 skin.css 的毛玻璃；`prefers-reduced-transparency: reduce` 或 `data-glass="off"` 也会退回。超大面（>90 万 px²，如整块首页说明）跳过，避免逐像素采样太贵。
- 切换：左下角「🎨 外观」按钮打开面板（9 个外观 + 21 个配色选项），或去 `/themes.html` 预览页点卡片。选择存 localStorage（`tr-theme` / `tr-skin`）；其它标签页/窗口同步（storage + BroadcastChannel，聚焦与 bfcache 恢复时再对一次）。
- 每个 HTML 的 `<head>` 内联脚本先落 `data-color-theme` 和 `data-skin`，刷新不闪。
- 无障碍与回退：`prefers-reduced-transparency: reduce` 时玻璃自动变实心；`<html data-glass="off">` 一行把三套玻璃全部退回实心卡。
- 跨性别旗两套直接用旗色 `#5BCEFA` / `#F5A9B8` / `#FFFFFF`，顶栏下沿有旗色细线；浅色套主色是旗粉，正文强调色单独用加深的 `--accent-text`。
- 加/改配色：直接改 `public/themes.css` 里那套的变量就行（原来那套生成/校验脚本已经删了，现在以 CSS 文件为准）。改完拿 `node test/theme.mjs` 过一遍，再亲眼看看正文 `--ink`、次要文字 `--soft` 在新底色上够不够清楚。
- 测试：`node test/theme.mjs`（78 项：色板完整、切换/记住、跟随系统、跨标签同步、9 套外观、液态玻璃真折射、预览页、后台与模拟页、无脚本异常）。

### 跨标签同步：只能有一层回声，不能有两层

`theme.js` 用 storage + BroadcastChannel 双通道同步，两边都遵守同一条规则：**只有用户自己的操作（`save !== false`）才广播；收到别人的广播后应用状态时一律不广播**。

这条规则不是洁癖，2026-12-10 就是因为它被破了才出现「多开几个标签、图标和页面全点不动」：`applyBg()` 末尾原来无条件 `postMessage({bg:1})`，而 `onmessage` 收到 bg 后又调 `applyBg(..., false)` —— A 发→B 收→B 发→A 收，无限对撞。**2 个标签稳定态 11832 条/秒**，标签一多把浏览器消息泵占满，整条标签栏卡死（系统本身没事）。修完是 0 条/秒，且同步照常。

`node test/multitab-freeze.mjs` 是这条的回归闸门，跑四段：广播风暴（静置必须趋近 0 条/秒）、跨标签同步仍生效、反向同步、连开 6 个标签导航耗时不许随标签数增长。**改 `theme.js` 里任何 `postMessage` 之前先跑它。**

踩过的坑：定位期间先怀疑液态玻璃的 SVG 折射（`test/liquid-glass-leak.mjs`，实测滤镜被几何缓存限在 5 个 / 18 KB，不泄漏），也怀疑过 dev server 扛不住（`test/concurrency-probe.mjs`，30 路并发 p95 194ms），都不是。**唯一判断依据是量出来的每秒消息数**，不是猜哪个特效重。

## 验证码怎么发（没服务器、没域名的情况）
这个项目本身不需要服务器，Cloudflare Workers 免费额度就够跑（每天 10 万请求、D1 5 GB）。
真正需要外部服务的只有一件事：把 6 位数字送到用户邮箱。

`DEV_MODE=1`（`.dev.vars` 里已经开着）：一条邮件都不发，验证码有三处能看到——

- 登录页第二步直接显示，并且已经填好；
- **http://127.0.0.1:8787/dev/codes** —— 本地「收件箱」，列出最近 30 条，每 5 秒刷新，不用开终端；
- 服务窗口的日志里一行 `[DEV]`。

这三个入口都只在本地开发模式存在（`wrangler.toml` 里 `DEV_MODE="0"`，部署到线上 `/dev/codes` 是 404）。

要真发给别人，有三条路：

1. **Resend（推荐，免费 100 封/天）** —— 注册拿 API Key，`wrangler secret put RESEND_API_KEY`。
   没有域名也能先跑通：发件人用 `onboarding@resend.dev`，但只能发到你自己注册 Resend 的那个邮箱。
   有了域名（DNS 托管到 Cloudflare 即可，域名十几美金一年，不需要服务器），
   在 Resend 后台加域名、按提示加几条 TXT/MX 记录，`MAIL_FROM` 改成 `noreply@你的域名` 就能发给任何人。
2. **别家 API**（Brevo 免费 300 封/天、Mailgun 等）—— 思路一样，改 `src/lib.js` 里 `sendCode` 那 20 行。
3. **QQ / 163 邮箱 SMTP** —— 不要额外注册服务，但 Workers 里得用 `cloudflare:sockets` 连 465 端口，
   还要 `compatibility_flags = ["nodejs_compat"]`，代码会多不少；没有域名时最省事，但被判定群发会封号。

没配 Resend 又没开 `DEV_MODE` 时，验证码发不出去，日志会打 `[MAIL] 没配 RESEND_API_KEY`——上线前务必确认这条不再出现。

## 前台导航（左侧分组栏）
- 参照 mtf.wiki 文档站的分组侧栏：`public/index.html` 顶栏只留 logo，导航 `nav#nav.side` 在内容区左侧，和后台导航同一套观感。
- 分组：**群岛**（置顶、不分组）/ **浏览**（广场、漂流瓶、文化作品）/ **社交**（私信、好友、申请）/ **我的**（我的资料、工单）；底部是鱼板币和退出。
  游客只看到「群岛 / 文化作品 / 资料 / 登录注册」——社交和漂流瓶都要登录。
- 分组标题可折叠，状态存 localStorage（`tr-front-nav-open`）；当前页所在分组强制展开；私信未读、待处理好友、申请、工单未读角标照旧。
- ≤860px 收起为顶部横排链接条；GrapesJS 全屏编辑器里自动隐藏侧栏。测试：`node test\front-nav-ui.mjs`（21 项，含动画中间态断言）。
- 分组展开/收起是 200ms 手风琴动画，做法照抄 mtf.wiki/docs：`details::details-content` 的 `block-size` 过渡（`.sn-grp` 上加 `interpolate-size:allow-keywords`）；Chrome 131+ 生效，老浏览器退化为瞬时开合。后台 `.ngrp` 同款。

## 动效层
- 统一节奏：过渡 .15–.42s，缓出曲线 `cubic-bezier(.22,.61,.36,1)`；只动 transform / opacity / 颜色，不触发重排。
- **自上而下一个个出现**：`public/app.js` 与 `public/admin.html` 里的 `stagger()` 用 MutationObserver 给容器子项写 `--i`，CSS 用 `animation-delay: min(calc(var(--i) * 80ms), 1.2s)`，单张 .42s。覆盖：前台 `#app` 页面块、广场 `.feed`、名录 `.people`、二次元 `.anime-grid`、用户主页 `.user-posts`、好友 `.friends-grid`、鱼板币 `.coin-list`；后台 `#app` 页面块、概览 `.stats`、求助 `.crisis-list`、帖子 `.posts-admin`、用户表 `.utable tbody tr`（60ms/行）。列表容器本身不整体入场，避免和卡片入场叠加。
- 交互：卡片悬停上浮 2px + 柔和投影；按钮悬停 1px、按下回弹；chip / 板块标签同理；输入框聚焦 3px 淡光晕；对话框缩放淡入（`@starting-style` + `allow-discrete`，关闭也淡出）；相册图悬停放大；私信新消息滑入。
- 系统开了「减少动态效果」（`prefers-reduced-motion: reduce`）时所有动画压到 0.01ms。
- 测试：`node test\motion-ui.mjs`（28 项，真 Chrome，含真实鼠标悬停与 130ms 时刻的时序断言）。

## 登录 / 注册分家
- `#/login` 只给**注册过的邮箱**登录，`#/register` 只给**新邮箱**注册；两页各有对方入口，走错门时提示旁边直接给「去注册 / 去登录」按钮，并把邮箱带过去（`#/register?email=…`）。
- 接口 `POST /api/auth/request-code` 和 `verify-code` 都接受 `mode: "login" | "register"`：
  - `login` + 未注册邮箱 → 400 `{code:"not_registered"}`，**发码这一步就拦**（不会白等一封没用的信）；
  - `register` + 已注册邮箱 → 400 `{code:"already_registered"}`；
  - 两条都在**消费验证码之前**判断，所以码不会白烧（拿同一张码换页还能用）；
  - **不带 `mode` 保持老行为**（未知邮箱自动注册），老前端、第三方和 Continue 注册页不受影响。
- 注册页才问用户名、邀请码、站规勾选；登录页只问邮箱码和二次验证。

## 第三方登录（GitHub / Google / X）
直连各平台自己的 OAuth 2.0 授权码流程（`src/social.js`），回调后落本站 `sessions` + `sid` cookie。
没配凭据的平台，按钮显示为灰色禁用（`/api/config` 的 `social` 字段决定）。

**暂时下线的平台用 `SOCIAL_HIDDEN` 关**（`wrangler.toml` 里现在是 `SOCIAL_HIDDEN = "x"`，逗号分隔可写多个）：
前端连灰按钮都不画（`/api/config` 的 `socialHidden` 字段），后端 `/start` 回 503、`/callback` 回 `social_off`，
直接敲 URL 也进不去。它和「没配凭据」不是一回事——没配凭据只是灰按钮，`SOCIAL_HIDDEN` 是彻底不露面。
想重新开放就把那一项删掉、补上凭据重新部署。

> X 现在挂着的原因：`GET /2/users/me` 是登录必调的接口，而 X 自 2026 年起只剩 pay-per-use（User Read $0.01/次），
> 免费档 + DEVELOPMENT 环境会直接回 `client-not-enrolled`。要开得先审核开发者用例、绑卡、把应用挪到 PRODUCTION 环境。
> 成本不高（几百人社群一年几十美元，首次充值还送 $20 额度），但代码和凭据都齐了之前先不占位。

| 平台 | 需要的环境变量 | 回调地址（填进平台后台） |
| --- | --- | --- |
| GitHub | `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | `{站点}/api/auth/github/callback` |
| Google | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | `{站点}/api/auth/google/callback` |
| X | `X_CLIENT_ID` / `X_CLIENT_SECRET` | `{站点}/api/auth/x/callback` |

- 密钥用 `npx wrangler secret put X_CLIENT_SECRET` 之类写进 Worker，不要进 `wrangler.toml`；本地开发放 `.dev.vars`。
- 回调和授权都要能对上域名：跨域部署时设 `SOCIAL_BASE_URL`，否则按请求 origin 现算。
- X 用 confidential client：换码走 `Authorization: Basic base64(client_id:client_secret)`，body 里不再带 `client_id`；PKCE 照常走 S256。
- **X 的邮箱是应用级权限**：默认 scope 只有 `users.read`，拿不到邮箱，新用户会走「继续注册」页可选填。在 X 开发者后台开通邮箱权限后，把 `X_SCOPE` 设成 `users.read users.email`，`confirmed_email` 就会带回来，当已验证邮箱用（同邮箱自动并进已有账号）。
- 本地开发时 workerd 不认 `HTTP(S)_PROXY`，被墙的端点会挂 20 秒后失败：起 `py -3 tools/dev-egress-relay.py`，再用 `GITHUB_/GOOGLE_/X_` 各自的 `*_AUTHORIZE_URL` / `*_TOKEN_URL` / `*_USERINFO_URL` 把端点指到中继。这几个变量线上不用设。
- 测试：`node test/social-api.mjs`（39 项，自起假身份提供方 + 隔离 D1，不用真凭据也不出网）。
- 下线开关的测试：`node test/social-hidden.mjs`（17 项，验「藏住的平台前端不画、后端拒绝、别的平台不受波及」）。

## 邀请码与站点开关（注册闸门）
- 新用户注册必须凭邀请码（后台「设置」里可以临时关掉）；老用户登录不需要。验证码校验通过后才消耗名额，验错不会白烧。
- 新用户注册还必须设置**用户名**（handle，类似推特的 @ 名）：注册时和邀请码一起问，邀请码关掉时也照样问；
  英文开头、3–20 位、字母数字下划线、区分大小写、全站唯一。**设定后永久锁定**（后端 403、资料页只读），昵称随时可改。
- 后台「邀请码」页生成：可设次数（默认 1）、有效天数（0 = 永久）、备注、自定义码（留空自动生成 8 位，去掉了 I/O/0/1）。
- 每人额度用完/过期/停用都会被拒；并发用条件 `UPDATE ... uses < max_uses` 保证不超发。
- 表：`invites`（主表）+ `invite_uses`（谁凭哪个码注册的，后台可看明细）。
- 「设置」页：首页公告（前台每页顶部横幅）、注册开关（关掉后新邮箱发码直接被拒，老用户照常登录）、是否强制邀请码、
  准入答题：**自选题 N 道 + 必答题 M 道 + 题库里所有「必定出现」的题**，及格线按分数算（每题分值在题库里设）。
  每题可标「自选 / 必答 / 必定出现」并设 1–100 分；必答题从标记必答的池子里抽 M 道，自选题从自选池抽 N 道，
  必定出现题每份卷子都出且不受方向影响。N/M 各 0–20、合计 ≤ 20；题不够时抽卷报 503 并说明差几道。
  存在 `site_config` 表。

## 主页（可编辑的 Markdown）
- 后台「主页」页写 Markdown，首页「群岛」第一页顶部显示；正文存 `site_config.home_md`，图片存 D1 `home_images`（base64，单图 ≤ 500KB）。
- 支持标题、列表、表格、引用、链接、图片、行内代码、代码块、粗体/斜体/删除线；裸 HTML 会被转义，不怕手滑写坏样式。
- 图片：编辑器里「上传图片」选 png/jpg/webp/gif（≤ 500KB），插入 `/api/home/img/<id>`；也可以直接贴外链。
- 展示块：代码块标 `html` 或 `js`（后面可跟初始高度，如 ```` ```html 260 ````）会生成沙盒 iframe，
  `sandbox="allow-scripts"` 且不带 `allow-same-origin` —— 里面的脚本/按钮只在框内跑，碰不到页面数据，高度会自动回传。
- **全页覆盖层**：标 ```` ```html full ```` 的块会变成透明、铺满整个视口的 fixed iframe（`pointer-events:none`，不挡点击、不压正文），
  适合桌宠 / 页边小游戏。方向键由外层页面 `postMessage` 转发进去；样式是「边框贪吃蛇」那套。
  例子：`examples/home-snake.html`（沿页面外圈游走的贪吃蛇，发到个人主页用 `node test/republish-snake-home.mjs`）。
- 接口：`GET /api/home`（公开读）、`GET /api/home/img/<id>`（长缓存图片）、后台 `GET/POST /admin/api/home`、`POST /admin/api/home/img`。
- 老库上线跑 `migrations/005_home_images.sql`；新库直接 `schema.sql`。

## 个人主页（每个用户自己的页面）
- 两种编辑方式，入口 `#/me/home`：
  1. **可视化编辑（GrapesJS 0.22.10）**：全屏编辑器，进页面就隐藏站点导航；顶栏是返回 / 可视化 / Markdown / 组件 / 样式 / 撤销 / 上传图片 / 保存，左侧组件抽屉（标题/正文/图片/相册/按钮/两栏/卡片…）点一下加进画布或直接拖进去，选中组件后右侧样式抽屉调字号/颜色/间距；「上传图片」走 `user_home_images`。
  2. **Markdown 源码**：保留原来的 Markdown + 图片 + `html`/`js` 沙盒块（小游戏放这里）。
- 保存时同时提交 Markdown 与可视化导出（HTML、CSS、GrapesJS 工程 JSON，存 `user_home.html/css/project`）。
  服务端会剥掉可视化 HTML 里的 `<script>`、`on*=` 事件属性和 `javascript:`（脚本只能走 Markdown 的沙盒块），并限制 HTML 80k / CSS 40k / 工程 300k 字符。
- 公开页优先渲染可视化页面：`sandbox="allow-scripts allow-popups allow-forms"`、无 `allow-same-origin` 的 iframe，高度自动回传；
  没有可视化内容时退回 Markdown。后台「用户主页」预览同样是 iframe。
- 保存后状态 = `pending`，**不公开**；管理员在后台「用户主页」预览、通过或退回（可填原因）。通过后换新版本会重新送审，旧版同时下线。
- 公开地址 `/#/u/<用户id>`，接口 `GET /api/u/<id>/home`；图片 `/api/u/<id>/home/img/<id>`（没通过时只有作者/管理员能取）。
- 审核口径：只做发布前人工审核，不保证脚本/外链绝对安全；页面底部有提示，别输入账号密码。
- GrapesJS 资源在 `public/vendor/grapesjs/`（js 1.09MB、css 61KB、LICENSE，BSD-3-Clause），只在编辑页按需加载。
- 表：`user_home` / `user_home_images`；老库跑 `migrations/006_user_home.sql`，再跑 `migrations/008_home_builder.sql`。

## 广场（按岛发帖）
- 入口 `#/feed`，导航「广场」。岛：**医疗 / 交友 / 化妆 / 今天也很可爱呢 / 游戏 / 小说岛 / 网站运营 / 紧急求助**；
  地址 `#/feed/<key>`（`med / friend / makeup / cute / game / novel / ops / sos`），岛条每个 tab 带帖子数。
- 发帖必须点一个岛 chip；正文默认 ≤ 500 字（**小说岛 1000 字**）、最多 4 张图，带图消耗 1 个鱼板币（纯文字免费）；
  同一人 3 秒内连发、每天 20 条限流，站规词表照旧拦。
- 帖子卡片带岛标签，点标签跳到该岛；发到当前岛外的岛会自动跳过去，让作者马上看到。
- 表：`posts.board`（空串 = 老帖子没选岛，只在「全部」出现）；老库跑 `migrations/021_post_boards.sql`。
- 接口：`GET /api/posts?page=&board=<key>`（返回 `boards` 各岛计数与 `total`）、`POST /api/posts {content, board, images, files}`；
  后台「广场」页可按岛筛选，列表显示岛名。

### 小说岛附件（txt / md / epub）
- 只有小说岛能带，一条帖子最多 3 个：`.txt` / `.md` ≤ **4MB**，`.epub` ≤ **10MB**；正文仍需 ≥ 1 字。
- 文件本体存 **R2**（binding `FILES`），D1 只存元数据 `post_files`。线上首次部署前先建桶：
  `npx wrangler r2 bucket create transgender-inlands-files`，老库跑 `migrations/023_post_files.sql`。
- 上传：`POST /api/posts/files`（multipart 字段 `file`）→ 返回 `id`；发帖时带 `files: [id…]`。
  文本文件统一转 UTF-8（老 txt 常见 GBK，下载不会乱码）；epub 校验 zip 头 + `application/epub+zip`。
- **在线看**：`GET /api/posts/file/<id>/preview` 返回 JSON 文本（txt 原样、md 在弹窗里按简版 markdown 渲染），**免费**；
  超过 20 万字只返回前 20 万字并标 `truncated`；epub 不支持在线看，只能下载。
- **下载**：`GET /api/posts/file/<id>`（需登录，和配图同样按岛/账号状态鉴权，`Content-Disposition: attachment`）。
  每下载一次扣 **1 个鱼板币**（作者下载自己的、管理员下载免费）；余额不足 403 且不扣费、不给文件。流水记 `coin_txns.reason='download'`。
- 删帖连附件一起删（D1 行 + R2 对象）；传了没发出去的孤儿附件 2 天后由上传接口顺手清掉。

## 紧急求助（自杀 / 自伤干预）
- 板块 key `sos`，放在岛条最后一位、红色样式。**帖子只有发帖人和管理员能看**：不进别人的时间线、主页和「全部」，配图/附件同样鉴权。
- **关键词检索已关闭**（按用户要求）：别处正文提到自杀/自伤不会自动告警，只有发进「紧急求助」岛才落告警；
  代码里 `crisis.js` 的正则留着，要开回来只需在 `createPost` 里重新调用 `crisisKeywordHit`。
- 发帖即写 `crisis_alerts`（`open`）；「紧急求助」页列出作者、正文、邮箱、UID，可填处理备注并「标记已处理 / 重新打开」，
  动作记 `audit_log`。删帖后告警保留、显示「帖子已被删除」。
- 提醒邮件：后台「设置 → 紧急求助提醒邮箱」（逗号分隔，最多 5 个）。配好 + `RESEND_API_KEY` 就会发；
  本地 `DEV_MODE=1` 时打到控制台。
- 前台求助页常驻热线卡（号码按 2026 年仍有效的公开热线写）：12356、010-82951332、400-161-9995、120 / 110、台湾 1925、香港 2896 0000。
  页面上写明「本站不是急救机构」。
- 表：`crisis_alerts`；老库跑 `migrations/022_crisis_alerts.sql`。

## 工单（反馈 / 故障 / 申诉 / 建议）
- 入口 `#/tickets`，导航「工单」；管理员回复后导航上出现未读角标，点开详情即清零。
- 开单：类别 `feedback / bug / appeal / suggest / other`，标题 ≤ 60 字、正文 ≤ 2000 字，**可配图 ≤ 3 张**（前端压到长边 1100、单张 base64 ≤ 500KB 再提交）。
  每人每天最多 **5 张**、同时进行中（待处理 / 处理中）最多 **10 张**；站规词表照旧拦。
- 状态：`open 待处理 → working 处理中 → resolved 已解决 / closed 已关闭`。用户可以在详情里继续补充（含配图）、自己关闭；
  关闭后不能再回复（还有问题就新开一张）。管理员回复默认把「待处理」推进到「处理中」，也可以在回复时直接改成任意状态。
- 接口：`GET/POST /api/tickets`、`GET /api/tickets/unread`、`GET /api/tickets/<id>`、`POST /api/tickets/<id>/messages`、
  `POST /api/tickets/<id>/close`、`GET /api/tickets/img/<imgId>`（只有工单本人能取图）。
  后台：`GET /admin/api/tickets?status=&q=&page=`、`GET /admin/api/ticket?id=`、`POST /admin/api/tickets/reply {id, body, images, status?}`、
  `GET /admin/api/ticket-img?id=`；后台「工单」tab 按状态筛选、搜标题/昵称/邮箱，回复动作记 `audit_log`（`ticket_reply` / `ticket_status`）。
- 管理员可在工单详情里「拉黑工单」：**禁止 7 天 / 30 天 / 永久**（`users.ticket_block_until`：NULL 正常、-1 永久、其他为到期秒）。
  被拉黑期间不能新建工单、不能回复，但历史工单仍能查看；管理员可随时「恢复接收工单」。拉黑 / 恢复都记日志（`ticket_block` / `ticket_unblock`），后台列表给被禁用户打「已禁工单」标记。
- 未读按**条数**算（`tickets.user_read_n` = 用户已看过的管理员回复数），不依赖秒级时间戳，连续回话不会漏角标。
- 表：`tickets` / `ticket_messages` / `ticket_images`，users 补 `ticket_block_until / ticket_blocked_by / ticket_blocked_at`；老库跑 `migrations/024_tickets.sql`、`migrations/025_ticket_images.sql`、`migrations/026_ticket_blocks.sql`。


## 聊天（QQ 式：私信 + 群聊）
- 入口：导航「聊天」（`#/im`）。三栏布局：左侧窄导航（聊天 / 联系人 / 新会话）、中间会话列表（搜索 + 右键置顶/免打扰）、右侧聊天窗。
- **会话统一模型**：`conversations.kind = dm | group`，私信和群聊共用一套表；`chat_members` 存成员、角色（owner/admin/member）、群昵称、置顶、免打扰、已读水位。
- 私信仍然**只对好友开放**（跨性别社群站，开放陌生人私信等于给骚扰开门）；群聊里可以和陌生人说话。
- 消息四类：文字（≤ 4000 字）、图片（jpg/png/webp/gif ≤ 4MB）、文件（≤ 20MB，白名单扩展名）、语音（按住 60 秒内）。
  **附件本体进 R2**（键 `chat/<att_id>`），D1 只存 `att_id / att_name / att_mime / att_size`，拉历史不会拖着几 MB 的 base64。
- 消息增强：**引用回复**（`reply_to`，引用块可点跳转并高亮）、**撤回**（自己 2 分钟内，撤回后正文清空、显示「撤回了一条消息」）、
  **@ 提及**（群里输入 `@` 弹成员浮层，`mentions` 存 JSON 数组，被 @ 的 id 高亮）、**表情面板**（约 70 个，点击插入光标处）。
- **不再自动过期**：聊天记录长期保留（原来文字 30 天 / 图片 3 天 / 语音 7 天的清理已移除）——QQ 式聊天的底线是记录不丢。
- 未读按**已读水位**算（`chat_members.last_read_at`），不是逐条写 `read_at`：进会话即推进水位，导航角标实时减。
- 老板 `im_threads` / `im_messages` 保留为只读历史，数据已用 `migrations/029` 平移；老库依次跑 `migrations/028_chat_system.sql`、`migrations/029_im_to_chat_migrate.sql`。
- 接口：`GET /api/chat/conversations`（列表 + 未读 + 最近一条）、`POST /api/chat/conversations`（开 1v1）、`POST /api/chat/groups`（建群）、
  `GET /api/chat/conversations/<id>`（详情，群带成员）、`GET /api/chat/conversations/<id>/messages?before=|after=|limit=`、
  `POST /api/chat/conversations/<id>/messages`、`POST /api/chat/conversations/<id>/read`、`PATCH /api/chat/conversations/<id>`（群名/公告/置顶/免打扰）、
  `POST|DELETE /api/chat/conversations/<id>/members`（拉人/踢人）、`POST .../leave`、`.../dissolve`、`.../transfer`、`.../role`、
  `POST /api/chat/messages/<mid>/recall`、`POST /api/chat/upload?conv_id=&kind=`（multipart）、`GET /api/chat/att/<att_id>`、`GET /api/chat/contacts`、`GET /api/chat/unread`；
  权限与保留期相关：`POST .../perms`（群权限开关）、`POST .../mute`（单人禁言）、`GET .../export`（导出聊天记录 .txt）、
  `GET|POST /api/chat/stickers`、`DELETE /api/chat/stickers/<att_id>`。
- 服务端校验：只有成员能看/发；私信双方必须仍是好友且未互相拉黑；群主才能解散/转让/设管理员，管理员可改群名公告和踢普通成员；
  附件必须和上传者同处该会话才能取；群成员上限 200，消息 800 条/天、附件 40 个/天且总量 60MB/天。
- 前端 2.5 秒轮询增量拉新消息（`after=<ms>`）；旧的 `/api/im/*` 接口保留兼容，前端已全部迁到 `/api/chat/*`。

### 群权限（QQ 式）
- 三个角色 `owner | admin | member`，判定集中在 `src/chat.js` 的 **`permsOf(conv, member)`** 一处，前端只用结果决定按钮显隐，
  每个写操作后端都重算一遍——伪造请求没用。
- 群主可配（`POST /api/chat/conversations/<id>/perms`）：**全员禁言**（只群主/管理员能发）、**谁能拉人**（仅管理员 / 所有成员）、
  **谁能改群名公告**（同）、**管理员上限**（1–20，默认 5，超了不让再设）、**机器人开关与名字**。
- **单人禁言**（`POST .../mute`，`chat_members.muted_until`）：时长按操作者身份封顶——管理员最多 24 小时，群主最多 30 天；
  管理员不能禁言/踢群主，也不能动其他管理员；被禁言或全员禁言时**连机器人命令也用不了**（否则就是绕开禁言刷屏）。
- 改群资料（`PATCH`）走 `edit_mode` 开关，成员可改时也能改；拉人（`POST .../members`）走 `invite_mode`。
- 群主解散 → **保留 3 天**（`dissolved_at`）：这三天原成员仍能看记录、**导出**、逐条下载附件，但不能发言、不出现在未读里；
  到期由 `purgeExpiredGroups` 删消息 + 删 R2 附件并标记 `purged_at`（`wrangler.toml` 里每天 04:23 的 cron，请求进来时也会顺手清一次）。

### 群机器人
- 每个群自带一只「群岛助手」（名字可改，可关）。用 `chat_messages.bot = 1` + `from_id` 全 0 哨兵落库，不伪造用户行。
- 斜杠命令：`/help`、`/me`（看自己在群里的身份与禁言状态）、`/quote`（随机一句）、`/roll [n]`、`/pick a b c`、`/stats`。
  命令必须自己也能发言才触发；关掉机器人后 `/help` 就当普通消息发出去。
- 入群欢迎：拉人成功时由机器人发一条（带新成员昵称）。

### 表情包
- 聊天里别人发的图片悬停点「存表情」收进自己的收藏（`chat_stickers`，图片本体复用 `chat_uploads`，上限 200 张）。
- 输入区「表情包」按钮打开收藏面板，点图直接发送，点 ✕ 删掉。接口：`GET|POST /api/chat/stickers`、`DELETE /api/chat/stickers/<att_id>`。

### 建群收鱼板币
- 建群扣 **5 🍥**（可在后台「站点设置 → 建群消耗鱼板币」改，0 = 免费；线上立刻生效）。
- 先校验好友关系再扣钱，扣完建群；建群语句失败会**退回**（写一条 `refund` 流水）。余额不足返回 **402** 并说明还差多少，
  不留下半拉子空群。流水 reason = `create_group`。

## UID（加好友用的号码）
- 每个用户注册时分配一个 **8 位数字 UID**（首位非 0，和内部 id 分开）；老用户已回填，见 `scripts/backfill-uids.mjs`。
- 哪能看到：`#/me`「我的资料」顶部可复制；别人的公开主页显示 UID；管理员用户详情也有。
- 加好友：私信页「＋ 加好友」弹窗输入 UID → 查到人 → 直接开私信（或看主页走「申请看联系方式」）。
- 接口：`GET /api/users/by-uid?uid=<8位>`（需登录）。只返回公开卡片；未过审、隐藏、双方拉黑一律返回 404，避免拿 UID 试探账号状态。
- 表：`users.uid` + 唯一索引 `idx_users_uid`；老库跑 `migrations/011_user_uid.sql`。

## 题库与注册准入（防批量注册 / 防捣乱）
- 题目存在 D1 `quiz_questions` 表，首次启动自动从 `src/quiz.js`（79 题）播种一次；之后**以后台为准**，删空也不会复活。
  全部来自 [MtF.wiki](https://mtf.wiki/zh-cn/docs/) 与公开作品资料，每题带解析和来源链接。分类：雌激素 10、抗雄与方案 11、检查与监测 11、
  风险与安全 5、就医与资源 6、名词与观念 10、圈内黑话 8、日常护理 6、二次元 12（老库用 `migrations/017_anime_quiz.sql` 补）。
- **后台管题库**（`/admin#quiz`）：出题 → 待审核 → 通过才进题库；下架随时恢复；已下架/已驳回的才能彻底删除（防误删）。
  所有操作记 `quiz_edit_log`。
- 题型：单选 / 多选 / 判断 / 填空 / **主观**（主观题只进练习，不自动判分、不进准入抽题；提交后对照参考答案）。
  选项不再限 6 个：可以一直「加一个选项」（按 A–Z、之后 AA/AB 排，最多 100），每行有「×」可删除（至少留 2 个）。
  分类除了内置八类，出题时选「＋ 新建分类…」可以直接写新分类名（最多 12 字），列表和练习筛选里自动出现。
  每题可以上传一张配图（png/jpg/webp，浏览器里先压到 ~900px，存成 data URL 跟着题目走，前台题干下方展示）。
  题干、选项、解析都按 Markdown 原文存，前台用 `renderRich` 渲染（粗体 / 代码 / 列表 / 链接 / 上标）。
  已上架的题可以「编辑」（改题型 / 选项 / 答案 / 解析），改完立即生效；出题页支持 JSON / CSV 批量导入。
- **注册流程**：邮箱验证码 + 用户名 + 邀请码 → 新用户（昵称为空）→ **先选想考的方向（可多选）**（医疗向 / 圈内黑话 /
  用药指南 / 二次元，见下）→ 按后台设置组卷：**自选题 N 道 + 必答题 M 道 + 必定出现题**（默认 5 道自选、0 必答）
  → 一题一屏，做不出可选「不知道」→ 得分 ≥ 后台设的及格分就发令牌 → 带令牌才能保存资料；没昵称的老用户编辑资料不再要求。
- **题目角色与分数（2026-12-08）**：每题在题库里设「分值（1–100）」和「入站卷里的角色」：
  - **自选（optional）**：从自选题池里随机抽 N 道，N = 后台「自选题数」；
  - **必答（required）**：从必答池里随机抽 M 道，M = 后台「必答题数」；
  - **必定出现（fixed）**：每份卷子都出现（不受方向影响），不计入 N/M。
- **抽题权重（2026-12-08）**：每题另有「权重 1–10」（默认 1），只在「自选 / 必答」池里按权重加权抽样——
  权重 10 的题被抽中的概率是权重 1 的 10 倍；「必定出现」不受影响，权重不影响分值。
  后台题库编辑 / 出题表单可改，列表行会显示「权重 N」；JSON / CSV 导入支持 `weight` 字段（缺省按 1）。
  老库跑 `migrations/027_quiz_weight.sql`（加 `weight` 列）。
  及格线是**分数**：每题答对得该题分值，「不知道」0 分；满分 = 卷子里所有题分值之和。
  后台「设置」页填自选题数 / 必答题数 / 及格分数，并显示按当前题库的题量、满分和「及格分高于满分」的警告。
  抽题池不够时 503 并说明缺哪个角色；老库跑 `migrations/018_quiz_gate_kinds.sql`（加 `score` / `gate_kind` 两列）。
- **入站答题选方向（可多选）**：`#/gate` 先出四张卡片——医疗向（雌激素 / 抗雄 / 检查 / 风险 / 就医）、圈内黑话（黑话 / 名词 / 观念）、
  用药指南（药名 / 剂量 / 服用与监测）、二次元（跨儿角色 / 作品 / 认同与梗），对应 `src/quiz.js` 的 `GATE_THEMES`。
  **可以全选、只挑几类、或只选一个**：选几个就并集抽题，例如 `GET /api/quiz/gate?theme=med,anime`（也支持重复 `?theme=`）。
  方向题库不够时用其余题补齐，不会把用户卡在门口；不传/传错 `theme` 就是原来的随机抽。
  答题页显示方向并可「换方向」；方向存在 sessionStorage，换一组重试时沿用。方向只决定自选/必答从哪几类抽，及格线是全局分数。
- **模拟演示页**：`/sim.html`（登录页也有入口「做一遍模拟答题（不注册账号）」）。纯前端演示：选方向（同样可多选）→
  按后台当前配置组卷（自选 + 必答 + 演示题库里 1 道「必定出现」示例题）→ 按分数判及格 → 模拟填资料 → 完成；
  只读一次 `/api/config` 拿配置（读不到就用默认值），不写 cookie/localStorage、不创建账号，刷新即清空。
  示例题只用于演示，和真实题库无关。
- 接口：`GET /api/config` 会下发 `gateThemes`、`gateOptional`、`gateRequired`、`gatePassScore`、`gateFixedCount`、`gateTotal`，前端不写死。
- 服务端兜底：`GET /api/quiz/gate` 发卷时签一个卷子指纹（绑定用户 + 每题内容哈希，15 分钟），提交时校验；
  中途被编辑过的题会让旧卷子直接作废（409），避免「按旧题面选、按新答案判」。
  `PUT /api/me/profile` 在 `!me.nickname` 时校验 `gate` 令牌（HMAC-SHA256，绑定用户，30 分钟过期，
  密钥用 `GATE_SECRET`，未设则退化到 `OTP_SALT`）——直接调 API 也绕不过去。
- 限流：每人每小时最多 8 次准入尝试（`quiz_attempts` 表记分，不存答案原文）。
- 登录后「题库」页可随便练：点选项当场判对错 + 解析，不会也能点「不知道」看答案，本地计分。
  主观题在练习里给一个输入框，提交后显示参考答案——答案只存在浏览器里，不上传、不入库。
- 后台「题库」列表一行一题（状态 / 分类 / 题干 / 行内操作），点行展开选项、解析、来源；每页 20 条。
  所有增删改都在 `quiz_edit_log` 留痕（`/admin#logs` 可看）。
- 接口：`GET/POST /api/quiz/gate`、`GET /api/quiz/questions?cat=med`、`POST /api/quiz/answer`；
  后台 `GET /admin/api/quiz`、`POST /admin/api/quiz/create|review|status|delete`、`GET/POST /admin/api/invites*`。

## 二次元区（/#/anime）
- 导航「二次元」进入；公开页面，不登录也能看。9 个角色按四类分组：跨女（二鸟修一 / 晓山瑞希 / 绪山真寻）、
  跨男（高槻佳乃）、性别不明（木下秀吉）、伪娘·变装（阿斯托尔福 / 神崎日照 / 宫小路瑞穗 / 鲤渊藏之介）。
- 每张卡写「作品 / 简介 / 怎么读」，顶部先说清「性别认同 ≠ 性别表达 ≠ 生理指派」，并点名参考《晓山瑞希的性别认同研究》；
  分类是编辑口径，不是官方设定，页脚有「关于这份名单」说明。筛选在前端做，不请求接口。
- 数据在 `public/anime.js` 的 `ANIME_CHARS`，改文案只动这个文件；改完刷新即生效。

## 二次验证（TOTP，登录后自己绑）
- 登录后进「我的资料」→「二次验证」→「绑定验证器」：弹窗里直接给**二维码**（`public/vendor/qrcode.min.js` 把 `otpauth://` 画成 SVG，白底，
  暗色主题下也能扫），扫码即可添加；扫不了时 `<details>` 里还有手动的 32 位密钥和 `otpauth://` 链接。输一次 App 里的 6 位码确认。
  绑定后每次登录：邮箱验证码 + 验证器 6 位码；没绑不影响登录。
- 关闭也要当前 6 位码；同一个验证码不能重复用（防重放）。10 次错误锁 10 分钟。
- 表 `user_totp`（每人一行，密钥 base32）；**没有恢复码**：手机丢了只能让管理员删掉这一行（`DELETE FROM user_totp WHERE user_id = ...`），
  或者用户先用还在登录状态的会话自己关。

## 运维：错误记录 + 过期数据清理
两件事都放在后台 **系统 → 运维**（`#ops`），也在终端里（`errors` / `error-clear` / `cleanup`）。

### 错误记录（`src/errors.js` + `migrations/033_error_log.sql`）
- `src/index.js` 的兜底 catch 会把错误写进 `error_log` 再回 500。原来只有一句 `console.error(e)`：
  本地能看终端，线上 `wrangler tail` 一关就查无实据。
- **主键是 hash**（`方法 + 路径 + 错误消息` 的 sha256 前 32 位），一条 UPSERT 同时完成「新错误插入」和「老错误 `count++`」。
  同一个前端死循环刷接口只会让一行 `count` 很大，不会把表撑爆、也不会把真正的新错误挤出列表。
- 堆栈截到 2000 字（够定位到文件行号），消息截到 300 字。保留 30 天，由下面的清理删。
- **记日志本身绝不抛错**：调用点已经在处理一个异常了，再炸一次会把真因盖掉。`recordError` 每个分支都自带 try/catch。
- 自检钩子 `GET /dev/boom?tag=x`（**仅 `DEV_MODE=1`**）会故意抛一个错，用来验证这条路是通的；线上 404。
- 概览页顶部看到「有 N 条错误记录」的红条；终端 `version` 里也有一行错误计数（0 条时是绿的）。

### 过期数据清理（`src/cleanup.js`）
- 定时任务（`wrangler.toml` 的 cron，每天 **04:23**）跑 `runScheduledCleanup`。
  以前 `scheduled` 里只有 `purgeExpiredGroups` —— 而 `src/shadow.js` 的注释写着「到期自动解除，由 scheduled 顺手跑」，**没跑**。
- 规则是数据不是 if 分支：`RULES` 每行写清「哪张表、删什么、保留多久」，加一张表只加一行，后台表格和终端都从它派生。
- 覆盖：站内/后台会话、验证码、`dev_mail`、OIDC/社交 state、未完成的社交注册、后台登录尝试、联系方式日配额、
  没通过的准入卷记录、错误记录、一年前的操作日志、过期漂流瓶、到期的影子封禁（落 `lifted_at`）、解散满 3 天的群（含 R2 附件）。
- **默认是预演**：`GET /admin/api/cleanup` 和终端 `cleanup` 只 COUNT 不删；`POST` / `cleanup --run` 才真删。
- 三条安全不变式（`test/errors-cleanup.mjs` 会守着）：① `quiz_attempts` 只删 `passed=0`（通过记录要永远查得到，`hasGatePass()` 靠它放人进站）；
  ② 一年内的 `audit_log` 不动；③ 预演绝不真删。
- 每条规则各自 try/catch，整轮绝不抛 —— 清理失败不能让下一轮定时任务不跑。

## 站内提示框（不弹浏览器原生对话框）
- 全站的 `alert / confirm / prompt` 都换成 `public/ui-dialog.js` 里的 `siteAlert / siteConfirm / sitePrompt`（Promise 版），
  用站点主题的 `<dialog>`，桌面和手机同一套样式、不会挡住页面；前端 `confirmBox` 也是 `siteConfirm` 的薄包装。
- 调用方式：`await siteConfirm('禁止该用户再发工单？', { danger: true, okText: '禁止' })`；`sitePrompt` 支持 `value / placeholder / maxlength`。
- 交互：**Esc / 点空白处 / 点「取消」**都按取消处理；**按住标题可以拖动窗口**，每次打开回到屏幕中间。
- 新增代码不要再写 `alert()` / `confirm()` / `prompt()`（public 里已经清干净，测试 `tickets-ui` 会检查站内框）。

## 上线
1. `npx wrangler d1 create transgender-inlands`，把 id 填进 `wrangler.toml`，`npx wrangler d1 execute transgender-inlands --remote --file=schema.sql`
   （新增了 `quiz_questions` / `quiz_meta` / `quiz_edit_log` / `invites` / `invite_uses` / `site_config` / `user_totp` / `admins` / `admin_sessions` / `admin_login_attempts`，老库也要重跑一遍建表；
   老库补二次验证表也可以单独跑 `npx wrangler d1 execute transgender-inlands --remote --file=migrations/003_totp.sql`；
  补题目配图列跑 `npx wrangler d1 execute transgender-inlands --remote --file=migrations/004_quiz_img.sql`；补二次元题跑 `migrations/017_anime_quiz.sql`；补「分值 + 卷子角色」两列跑 `migrations/018_quiz_gate_kinds.sql`）
2. `wrangler secret put` 设置 `OTP_SALT` `RESEND_API_KEY` `TURNSTILE_SECRET`，可选 `ADMIN_SETUP_TOKEN`（初始化后台账号的口令）；
   `[vars]` 加 `TURNSTILE_SITE_KEY`，改 `MAIL_FROM`，`DEV_MODE="0"`。`ADMIN_EMAILS` 不再是进后台的凭证，
   现在只影响「这些人注册免邀请码」。
3. 想用 Cloudflare Access 保护 `/admin*` 就建一个应用；不建也行，部署后打开 `/admin/login` 创建第一个后台账号
4. `npm run deploy`
5. 部署后先在 `/admin/login` 建管理员账号 → 生成至少一个邀请码 —— **没有邀请码谁都注册不了**（也可以在「设置」里临时关掉邀请码要求）。题库会在第一次访问时自动播种 79 题；已有库补二次元题跑 `npx wrangler d1 execute transgender-inlands --remote --file=migrations/017_anime_quiz.sql`，补分值与卷子角色跑 `migrations/018_quiz_gate_kinds.sql`，二次元片名统一跑 `migrations/019_anime_title.sql`，后台账号表跑 `migrations/020_admin_auth.sql`，广场板块跑 `migrations/021_post_boards.sql`，紧急求助告警跑 `migrations/022_crisis_alerts.sql`，岛附件跑 `migrations/023_post_files.sql`，工单跑 `migrations/024_tickets.sql`、`migrations/025_ticket_images.sql`、`migrations/026_ticket_blocks.sql`，错误记录表跑 `migrations/033_error_log.sql`（**不清这张表也不会报错，但线上 500 就查不到了**）；附件桶先建 `npx wrangler r2 bucket create transgender-inlands-files`（免费额度 10GB，够用很久）。
6. 注意 `wrangler.toml` 里 `[assets] html_handling = "none"`：后台由 worker 取 `/admin.html`，默认的 `.html` 去扩展名重定向会死循环。

## 未做（文档里有，需要你的账号或后续补）
- D1 → R2 每日备份（Cron Trigger）。**清理已经在跑，备份还没做** —— 这两件事不是一回事：
  清理会真删数据，删之前没有快照就回不去了。上线前至少手动 `npx wrangler d1 export transgender-inlands --remote --output=backup.sql` 存一份。
- 普通举报没有提醒（`reports` 表能积 `open`，但没人被通知；紧急求助有邮件，举报没有）
- 二次验证的恢复码（现在手机丢了只能找管理员删 `user_totp` 行）
- 一次性邮箱完整黑名单（现在只内置几个常见域名）
- 隐私政策里的运营者联系邮箱
- 城市列表在 `src/lib.js` 的 `CITIES`，首期 5 个



