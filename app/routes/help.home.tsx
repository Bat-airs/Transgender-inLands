import type { ReactNode } from "react";
import { Link as RouterLink } from "react-router";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { MarkdownView } from "~/components/MarkdownView";
import { SandboxHtmlFrame } from "~/components/SandboxHtmlFrame";

/** 代码样式的小块，用来展示语法示例 */
function Code({ children }: { children: ReactNode }) {
  return (
    <Box
      component="pre"
      sx={{
        m: 0,
        p: 1.5,
        borderRadius: "10px",
        bgcolor: "action.hover",
        overflowX: "auto",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        fontSize: "0.82rem",
        lineHeight: 1.6,
        border: "1px solid",
        borderColor: "divider",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
      }}
    >
      {children}
    </Box>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <Card variant="outlined" component="section" id={id} sx={{ scrollMarginTop: 88 }}>
      <CardContent>
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 1.5 }}>
          {title}
        </Typography>
        <Stack spacing={2}>{children}</Stack>
      </CardContent>
    </Card>
  );
}

const SANDBOX_DEMO = `<div style="display:flex;align-items:center;gap:12px;padding:8px 12px;border-radius:10px;background:linear-gradient(135deg,rgba(91,206,250,.35),rgba(245,169,184,.38))">
  <span style="font-size:28px">🏳️‍⚧️</span>
  <div>
    <div style="font-weight:700">这个块是沙盒 iframe</div>
    <div style="opacity:.75">可以写脚本，但碰不到本站账号数据。</div>
  </div>
</div>`;

const SANDBOX_JS_DEMO = `const box = document.createElement("div");
box.textContent = "现在是 " + new Date().toLocaleTimeString("zh-CN");
box.style.cssText = "font:16px/1.6 system-ui;color:inherit;padding:4px 0";
document.body.appendChild(box);`;

const QUICK_TABLE: Array<[string, string, string]> = [
  ["# 标题", "# 一级标题", "越大越小，共 3 级"],
  ["## 小节", "## 小节标题", "二级标题"],
  ["### 小小节", "### 小小节", "三级标题"],
  ["**加粗**", "**加粗**", "粗体"],
  ["*斜体*", "*斜体*", "斜体"],
  ["~~删除~~", "~~删除~~", "删除线"],
  ["`行内代码`", "`行内代码`", "等宽底色块"],
  ["[链接](https://…)", "[链接](https://example.com)", "外部链接新窗口打开"],
  ["> 引用", "> 引用", "左侧竖线的引用块"],
  ["- 列表", "- 列表", "无序列表（* + 也行）"],
  ["1. 列表", "1. 列表", "有序列表"],
  ["---", "---", "分割线"],
];

export default function HomeGuidePage() {
  return (
    <Box sx={{ maxWidth: 980, mx: "auto", px: { xs: 2, md: 3 }, py: { xs: 3, md: 4 } }}>
      <Stack spacing={3}>
        <Box>
          <Stack direction="row" sx={{ alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
            <Typography variant="h4" sx={{ fontWeight: 700 }}>
              个人主页 · 完整教程
            </Typography>
            <Chip label="Markdown + HTML + 沙盒 + 媒体嵌入" size="small" variant="outlined" />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            编辑器在 <code>/me/home</code>：左边写内容、右边实时预览、点保存立即公开。公开主页地址是{" "}
            <code>/u/你的用户 ID</code>，展示的就是这份内容；封面、主题等外观在 <code>/me/decor</code> 里配。
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <Button variant="contained" component={RouterLink} to="/me/home" startIcon={<EditOutlinedIcon />}>
              去编辑我的主页
            </Button>
            <Button variant="outlined" component={RouterLink} to="/me/decor">
              装饰设置
            </Button>
          </Stack>
        </Box>

        <Card variant="outlined">
          <CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
              目录
            </Typography>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
              {[
                ["md", "1. Markdown 基础"],
                ["img", "2. 图片与图片板"],
                ["html", "3. 普通 HTML 块"],
                ["sandbox", "4. 沙盒块（可写脚本）"],
                ["embed", "5. 内嵌 B 站 / 网易云 / YouTube"],
                ["theme", "6. 主题、安全与隐私"],
                ["faq", "7. 常见问题"],
              ].map(([id, label]) => (
                <Button key={id} size="small" variant="outlined" href={`#${id}`}>
                  {label}
                </Button>
              ))}
            </Stack>
          </CardContent>
        </Card>

        <Section id="md" title="1. Markdown 基础">
          <Typography variant="body2" color="text.secondary">
            编辑器用的是精简 Markdown：行内格式、标题、列表、引用、分割线、图片和链接。空行分段，行内格式可以嵌套。
          </Typography>
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>语法</TableCell>
                  <TableCell>写出来</TableCell>
                  <TableCell>效果</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {QUICK_TABLE.map(([syntax, sample, effect]) => (
                  <TableRow key={syntax}>
                    <TableCell>
                      <code>{syntax}</code>
                    </TableCell>
                    <TableCell>
                      <code>{sample}</code>
                    </TableCell>
                    <TableCell>{effect}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
          <Typography variant="body2" color="text.secondary">
            一个实际例子，左边写这些，右边就是你主页看到的样子：
          </Typography>
          <Stack direction={{ xs: "column", md: "row" }} spacing={2}>
            <Box sx={{ flex: 1 }}>
              <Code>{`# 你好，群岛

我是**某某**，喜欢*摄影*和 ~~熬夜~~ 早睡。

> 这里是一句引用。

- 城市：上海
- 爱好：看书、写代码

---

[我的 B 站主页](https://space.bilibili.com/1)`}</Code>
            </Box>
            <Box sx={{ flex: 1, p: 1.5, border: "1px dashed", borderColor: "divider", borderRadius: 2 }}>
              <MarkdownView
                content={`# 你好，群岛

我是**某某**，喜欢*摄影*和 ~~熬夜~~ 早睡。

> 这里是一句引用。

- 城市：上海
- 爱好：看书、写代码

---

[我的 B 站主页](https://space.bilibili.com/1)`}
              />
            </Box>
          </Stack>
        </Section>

        <Section id="img" title="2. 图片与图片板">
          <Typography variant="body2" color="text.secondary">
            点工具栏「上传图片」会先把图片传到站内，再自动插入图片语法。图片语法后面可以跟一组属性，控制大小和位置。
          </Typography>
          <Code>{`![图注](图片地址){w=320,align=center,h=300}`}</Code>
          <Box component="ul" sx={{ pl: 2.5, m: 0, "& li": { typography: "body2", mb: 0.5 } }}>
            <li>
              <b>w</b>：宽度，数字是 px，写百分比如 <code>w=50%</code> 也行；不写就是原图宽度（最大 100%）
            </li>
            <li>
              <b>h</b>：高度上限（px），不写默认 420
            </li>
            <li>
              <b>align</b>：<code>left</code> / <code>center</code> / <code>right</code>，默认居中
            </li>
            <li>属性可以只写一部分，例如 <code>{`{w=50%}`}</code> 或 <code>{`{align=right}`}</code></li>
          </Box>
          <Typography variant="body2" color="text.secondary">
            整行只放一张图时，它会作为独立图片板块渲染；图片和文字混在一段里时则按行内图片处理。光标停在图片那一行，点「调整图片板」可以用对话框改宽度、高度和位置。
          </Typography>
          <Code>{`单张整行图片：
![封面试试](https://example.com/cover.jpg){w=100%,h=320}

文字里的小图：我也是 ![小图](https://example.com/a.png){w=24} 这样放的。`}</Code>
          <Typography variant="caption" color="text.secondary">
            提示：图片地址只接受 http/https 或站内路径（/ 开头）；data:、javascript: 这类地址会被丢掉。
          </Typography>
        </Section>

        <Section id="html" title="3. 普通 HTML 块（内联，脚本不执行）">
          <Typography variant="body2" color="text.secondary">
            用 <code>```html</code> 围起来、<b>不带高度参数</b>的代码块会作为「普通 HTML 块」直接嵌进页面。它跟随站点的亮/暗主题，可以写内联样式、class、div/table 等，但脚本一律不执行（会经过白名单清洗，危险标签和事件属性会被去掉）。
          </Typography>
          <Code>{`\`\`\`html
<div style="display:flex;gap:12px;align-items:center;padding:12px;border-radius:12px;background:rgba(91,206,250,.18)">
  <img src="https://placehold.co/48x48" alt="图标" style="border-radius:50%">
  <div><b>一段自定义 HTML</b><br>内联样式和图片会直接嵌在主页里，跟随亮/暗主题。</div>
</div>
\`\`\``}</Code>
          <Typography variant="body2" color="text.secondary">
            适合做排版卡片、色块、简单装饰。不能放脚本、iframe、form、input、svg 这类会被清理。
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            效果预览：
          </Typography>
          <Box sx={{ p: 1.5, border: "1px dashed", borderColor: "divider", borderRadius: 2 }}>
            <Box
              sx={{
                display: "flex",
                gap: 1.5,
                alignItems: "center",
                p: 1.5,
                borderRadius: "12px",
                background: "rgba(91,206,250,.18)",
              }}
            >
              <Box
                component="img"
                src="/logo.png"
                alt="图标"
                sx={{ width: 48, height: 48, borderRadius: "50%", objectFit: "cover" }}
              />
              <Box sx={{ typography: "body2" }}>
                <b>一段自定义 HTML</b>
                <br />
                内联样式和图片会直接嵌在主页里，跟随亮/暗主题。
              </Box>
            </Box>
          </Box>
        </Section>

        <Section id="sandbox" title="4. 沙盒块（独立 iframe，可写脚本）">
          <Typography variant="body2" color="text.secondary">
            给 <code>```html</code> 加高度参数（如 <code>```html 320</code>），或者用 <code>```sandbox</code> / <code>```js</code>，就是沙盒块：内容跑在独立 iframe 里，可以写样式和脚本，但碰不到本站账号、Cookie、localStorage。
          </Typography>
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>写法</TableCell>
                  <TableCell>渲染方式</TableCell>
                  <TableCell>能写脚本吗</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow>
                  <TableCell>
                    <code>```html</code>
                  </TableCell>
                  <TableCell>内联在页面里</TableCell>
                  <TableCell>不能（脚本不执行）</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>
                    <code>```html 320</code> / <code>```sandbox</code>
                  </TableCell>
                  <TableCell>独立沙盒 iframe</TableCell>
                  <TableCell>能</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>
                    <code>```js</code>
                  </TableCell>
                  <TableCell>独立沙盒 iframe（直接执行 JS）</TableCell>
                  <TableCell>能（就是脚本块）</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Box>
          <Typography variant="body2" color="text.secondary">
            沙盒内置了基础样式（字体、内边距、标题间距、图片不超过宽度、表格边框、按当前亮/暗主题给背景），直接写内容即可。高度参数只是<b>初始高度</b>，内容变化后会自动撑开（上限 900px）。
          </Typography>
          <Code>{`\`\`\`html 320
<div style="display:flex;align-items:center;gap:12px;padding:8px 12px;border-radius:10px;background:linear-gradient(135deg,rgba(91,206,250,.35),rgba(245,169,184,.38))">
  <span style="font-size:28px">🏳️‍⚧️</span>
  <div>
    <div style="font-weight:700">这个块是沙盒 iframe</div>
    <div style="opacity:.75">可以写脚本，但碰不到本站账号数据。</div>
  </div>
</div>
\`\`\``}</Code>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            效果预览（真实的沙盒 iframe）：
          </Typography>
          <SandboxHtmlFrame code={SANDBOX_DEMO} title="沙盒示例" />

          <Divider sx={{ my: 0.5 }} />
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            用 <code>```js</code> 写脚本块：
          </Typography>
          <Code>{`\`\`\`js
const box = document.createElement("div");
box.textContent = "现在是 " + new Date().toLocaleTimeString("zh-CN");
document.body.appendChild(box);
\`\`\``}</Code>
          <SandboxHtmlFrame code={SANDBOX_JS_DEMO} language="js" title="JS 沙盒示例" />
          <Typography variant="caption" color="text.secondary">
            脚本报错会直接显示在块的下方（红色）。沙盒里没有本站登录态，所以访问不到需要登录的接口。
          </Typography>
        </Section>

        <Section id="embed" title="5. 内嵌 B 站 / 网易云 / YouTube">
          <Typography variant="body2" color="text.secondary">
            点工具栏「插入媒体嵌入」，选平台，粘贴链接或 ID：识别成功会在弹窗里直接显示播放器预览，点「插入」就会在光标处生成一行指令。也可以手写下面这些指令（整行，前后留空行）。
          </Typography>
          <Code>{`@bilibili BV1xx411c7mD
@youtube dQw4w9WgXcQ
@netease 186016`}</Code>
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>平台</TableCell>
                  <TableCell>识别什么</TableCell>
                  <TableCell>播放器</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow>
                  <TableCell>B 站</TableCell>
                  <TableCell>
                    <code>BV…</code> 视频 ID，或完整视频链接（自动去 URL 参数）
                  </TableCell>
                  <TableCell>16:9，高 240</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>YouTube</TableCell>
                  <TableCell>
                    11 位视频 ID，或 <code>youtu.be/…</code>、<code>watch?v=…</code>、<code>shorts/…</code> 链接
                  </TableCell>
                  <TableCell>16:9，高 240</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>网易云音乐</TableCell>
                  <TableCell>
                    歌曲页链接里的 <code>id=…</code>，或纯数字歌曲 ID
                  </TableCell>
                  <TableCell>外链播放器，高 88</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Box>
          <Typography variant="body2" color="text.secondary">
            播放器地址永远用「官方域名 + 解析出的 ID」拼，不会直接使用你粘贴的链接，所以不用担心链接注入。B 站/YouTube/网易云在部分网络环境下可能加载不出来，那是网络问题，不是语法问题。
          </Typography>
        </Section>

        <Section id="theme" title="6. 主题、安全与隐私">
          <Box component="ul" sx={{ pl: 2.5, m: 0, "& li": { typography: "body2", mb: 0.75 } }}>
            <li>
              <b>亮/暗主题</b>：普通 HTML 块继承站点主题；沙盒块按当前主题设置背景和文字色。自定义颜色建议用 rgba 半透明，亮暗两种主题下都协调。
            </li>
            <li>
              <b>普通 HTML 块</b>：脚本不执行，危险标签（script/iframe/form/input/svg 等）会被移除，事件属性（onclick 之类）被去掉，只留白名单标签和属性。
            </li>
            <li>
              <b>沙盒块</b>：没有 allow-same-origin，脚本读不到本站 Cookie 和账号数据；父页面只接收它上报的高度。
            </li>
            <li>
              <b>图片链接</b>：只接受 http/https 或站内 / 路径；data:、javascript: 会被丢弃。
            </li>
            <li>
              <b>访客提示</b>：公开主页底部会提醒访客「不要输入账号密码」——这是给访问者的安全提示，防钓鱼。
            </li>
          </Box>
        </Section>

        <Section id="faq" title="7. 常见问题">
          <Stack spacing={1.5}>
            {[
              [
                "图片不显示？",
                "图片地址要以 http:// 或 https:// 开头（或站内 / 路径）；确认链接能直接打开；站内上传的图片用「上传图片」按钮生成。",
              ],
              [
                "代码块没变成 HTML/沙盒？",
                "``` 要独占一行、开闭成对；普通 HTML 用 ```html（不带高度），沙盒用 ```html 320 或 ```sandbox/```js。",
              ],
              [
                "沙盒高度不对？",
                "```html 320 里的 320 只是初始高度，内容多会自动撑开（上限 900）；太矮就写大一点，比如 ```html 480。",
              ],
              [
                "写了脚本没反应？",
                "普通 HTML 块不执行脚本；需要脚本请改用沙盒块（```html 320 或 ```js）。",
              ],
              [
                "媒体播放器是空白？",
                "先确认视频/歌曲 ID 或链接正确；B 站/YouTube/网易云在部分网络下加载不出来属于网络原因。",
              ],
              [
                "保存后别人看不到？",
                "保存即公开，但主页能否被看到还取决于账号状态（需要过准入、资料审核通过后别人才能访问你的主页）。",
              ],
            ].map(([q, a]) => (
              <Box key={q}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {q}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {a}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Section>

        <Box sx={{ textAlign: "center", py: 2 }}>
          <Button variant="contained" size="large" component={RouterLink} to="/me/home" startIcon={<EditOutlinedIcon />}>
            开始编辑我的主页
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}
