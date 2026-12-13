import { useCallback, useMemo, useRef, useState } from "react";
import {
  Link,
  redirect,
  useLoaderData,
  type LoaderFunctionArgs,
} from "react-router";
import { useSnackbar } from "notistack";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import CodeRoundedIcon from "@mui/icons-material/CodeRounded";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import SmartDisplayOutlinedIcon from "@mui/icons-material/SmartDisplayOutlined";
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest, backendUploadFile } from "~/lib/client/api";
import { MarkdownView } from "~/components/MarkdownView";
import {
  EMBED_LABEL,
  buildEmbedUrl,
  parseEmbedId,
  type EmbedPlatform,
} from "~/components/EmbedFrame";

const MD_LIMIT = 64 * 1024;

interface MeHomeData {
  user_id: string;
  home_md: string;
  home_reviewed: boolean;
  gate_passed: boolean;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/me/home");
  if (session.totp_required) {
    // 两步验证未完成：业务接口会 403，先用空内容渲染，输入由 TotpGate 挡住。
    return {
      userId: session.user.user_id,
      homeMd: "",
      gatePassed: Boolean(session.gate_passed),
    };
  }
  const me = await backendServerGet<MeHomeData>("profiles/me", session.accessToken);
  return {
    userId: me.user_id,
    homeMd: me.home_md ?? "",
    gatePassed: me.gate_passed,
  };
}

const SANDBOX_TEMPLATE = [
  "",
  "```html 320",
  // 跨性别旗色（#5BCEFA / #F5A9B8 / 白）做成半透明渐变：亮色主题下叠白底是淡蓝粉，暗色主题下叠深底是柔光；color:inherit 让文字自动跟随站点亮/暗两套 ink 色，不再写死。
  '<div style="padding:16px;border-radius:12px;border:1px solid rgba(140,160,190,.35);background:linear-gradient(135deg,rgba(91,206,250,.30),rgba(245,169,184,.34));color:inherit">',
  '  <h3 style="margin:0 0 8px">你好，群岛</h3>',
  '  <p style="margin:0">这是跑在沙盒 iframe 里的 HTML，可以写样式和小脚本。亮色和暗色主题都协调。</p>',
  "</div>",
  "```",
  "",
].join("\n");

const HTML_TEMPLATE = [
  "",
  "```html",
  '<div style="display:flex;gap:12px;align-items:center">',
  '  <img src="https://placehold.co/48x48" alt="图标" style="border-radius:50%">',
  "  <div><b>一段自定义 HTML</b><br>内联样式和图片会直接嵌在主页里，跟随亮/暗主题。</div>",
  "</div>",
  "```",
  "",
].join("\n");

type ImageAlign = "left" | "center" | "right";

const IMAGE_DIRECTIVE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)(?:\{([^}]*)\})?/g;

interface ImageBoardDraft {
  mode: "insert" | "edit";
  url: string;
  alt: string;
  width: string;
  height: string;
  align: ImageAlign;
  replace?: { start: number; end: number };
}

function parseBoardAttrs(raw?: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!raw) return attrs;
  for (const part of raw.split(/[,;]/)) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    attrs[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
  }
  return attrs;
}

/** 生成图片板指令；默认值（100% / 居中 / 无高度上限）不写进 Markdown，保持整洁 */
function buildImageDirective(draft: Pick<ImageBoardDraft, "url" | "alt" | "width" | "height" | "align">): string {
  const parts: string[] = [];
  const width = draft.width.trim();
  if (width && width !== "100%") parts.push(`w=${width}`);
  const height = draft.height.trim();
  if (height) parts.push(`h=${height}`);
  if (draft.align !== "center") parts.push(`align=${draft.align}`);
  const attrText = parts.length ? `{${parts.join(",")}}` : "";
  return `![${draft.alt}](${draft.url})${attrText}`;
}

/** 找光标所在行上的图片指令，用来回填「调整图片板」 */
function findImageDirectiveAt(
  md: string,
  caret: number,
): { alt: string; url: string; attrs: Record<string, string>; start: number; end: number } | null {
  const lineStart = md.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
  const nl = md.indexOf("\n", caret);
  const lineEnd = nl === -1 ? md.length : nl;
  const line = md.slice(lineStart, lineEnd);
  IMAGE_DIRECTIVE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMAGE_DIRECTIVE_RE.exec(line)) !== null) {
    const start = lineStart + match.index;
    return {
      alt: match[1],
      url: match[2],
      attrs: parseBoardAttrs(match[3]),
      start,
      end: start + match[0].length,
    };
  }
  return null;
}

export default function MeHomeEditorPage() {
  const { userId, homeMd, gatePassed } = useLoaderData<typeof loader>();
  const { enqueueSnackbar } = useSnackbar();
  const [md, setMd] = useState(homeMd);
  const [savedMd, setSavedMd] = useState(homeMd);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [board, setBoard] = useState<ImageBoardDraft | null>(null);
  const [embed, setEmbed] = useState<{ platform: EmbedPlatform; input: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const embedId = embed ? parseEmbedId(embed.platform, embed.input) : null;
  const embedUrl = embed && embedId ? buildEmbedUrl({ platform: embed.platform, id: embedId }) : null;

  const charCount = useMemo(() => new TextEncoder().encode(md).length, [md]);
  const overLimit = charCount > MD_LIMIT;
  const dirty = md !== savedMd;

  const insertText = useCallback(
    (snippet: string) => {
      const el = textareaRef.current;
      if (!el) {
        setMd((prev) => prev + snippet);
        return;
      }
      const start = el.selectionStart ?? md.length;
      const end = el.selectionEnd ?? md.length;
      const next = md.slice(0, start) + snippet + md.slice(end);
      setMd(next);
      requestAnimationFrame(() => {
        el.focus();
        const caret = start + snippet.length;
        el.setSelectionRange(caret, caret);
      });
    },
    [md],
  );

  const handleUpload = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    try {
      const res = await backendUploadFile<{ url: string; file_id: string }>(file);
      setBoard({ mode: "insert", url: res.url, alt: "", width: "100%", height: "", align: "center" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "图片上传失败", {
        variant: "error",
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /** 确认图片板设置：新图插到光标处，旧图替换原指令 */
  const applyBoard = useCallback(() => {
    if (!board) return;
    const directive = buildImageDirective(board);
    if (board.mode === "edit" && board.replace) {
      const { start, end } = board.replace;
      setMd((prev) => prev.slice(0, start) + directive + prev.slice(end));
    } else {
      insertText(`\n${directive}\n`);
    }
    setBoard(null);
  }, [board, insertText]);

  /** 确认媒体嵌入：生成 `@bilibili BVxxx` 这类指令插到光标处 */
  const applyEmbed = useCallback(() => {
    if (!embed || !embedId) return;
    insertText(`\n@${embed.platform} ${embedId}\n`);
    setEmbed(null);
  }, [embed, embedId, insertText]);

  /** 调整光标所在行的图片板 */
  const handleEditBoard = useCallback(() => {
    const el = textareaRef.current;
    const caret = el?.selectionStart ?? md.length;
    const found = findImageDirectiveAt(md, caret);
    if (!found) {
      enqueueSnackbar("把光标放在要调整的那张图片所在行，再点「调整图片板」", {
        variant: "info",
      });
      return;
    }
    setBoard({
      mode: "edit",
      url: found.url,
      alt: found.alt,
      width: found.attrs.w ?? found.attrs.width ?? "100%",
      height: found.attrs.h ?? found.attrs.height ?? "",
      align:
        found.attrs.align === "left" || found.attrs.align === "right"
          ? found.attrs.align
          : "center",
      replace: { start: found.start, end: found.end },
    });
  }, [md, enqueueSnackbar]);

  const handleSave = async () => {
    if (saving || overLimit) return;
    setSaving(true);
    try {
      await backendRequest("profiles/me/home", {
        method: "PUT",
        body: { md },
      });
      setSavedMd(md);
      enqueueSnackbar("个人主页已保存", { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "保存失败", {
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  if (!gatePassed) {
    return (
      <Stack spacing={3}>
        <Card variant="outlined">
          <CardContent>
            <Typography variant="h5" sx={{ fontWeight: 700, mb: 1 }}>
              先通过准入答题，再来装修主页
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              个人主页面向已通过准入的成员开放。答题通过后这个页面就能编辑了。
            </Typography>
            <Button
              component={Link}
              to={`/gate?from=${encodeURIComponent("/me/home")}`}
              variant="contained"
            >
              去答题
            </Button>
          </CardContent>
        </Card>
      </Stack>
    );
  }

  return (
    <Stack spacing={2.5}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{ alignItems: { sm: "center" } }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            我的个人主页
          </Typography>
          <Typography variant="body2" color="text.secondary">
            支持 Markdown、图片板、普通 HTML 块和沙盒块；图片可设宽度与位置，公开页展示的是这一份内容。
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button
            component={Link}
            to={`/u/${userId}`}
            target="_blank"
            rel="noreferrer"
            startIcon={<VisibilityOutlinedIcon fontSize="small" />}
          >
            看公开效果
          </Button>
          <Button
            variant="contained"
            startIcon={
              saving ? (
                <CircularProgress size={16} color="inherit" />
              ) : (
                <SaveOutlinedIcon fontSize="small" />
              )
            }
            disabled={saving || overLimit}
            onClick={handleSave}
          >
            {saving ? "保存中..." : "保存"}
          </Button>
        </Stack>
      </Stack>

      <Card variant="outlined">
        <CardContent>
          <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
            <Button
              component={Link}
              to={`/u/${userId}`}
              size="small"
              variant="outlined"
              startIcon={<ArrowBackRoundedIcon fontSize="small" />}
            >
              返回
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={
                uploading ? (
                  <CircularProgress size={14} color="inherit" />
                ) : (
                  <ImageOutlinedIcon fontSize="small" />
                )
              }
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? "上传中..." : "上传图片"}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<TuneRoundedIcon fontSize="small" />}
              onClick={handleEditBoard}
            >
              调整图片板
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<CodeRoundedIcon fontSize="small" />}
              title="普通 HTML 块：直接嵌在主页里、跟随亮/暗主题，脚本不会执行"
              onClick={() => insertText(HTML_TEMPLATE)}
            >
              插入 HTML 块
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<CodeRoundedIcon fontSize="small" />}
              title="沙盒块：独立 iframe，可写样式和脚本，但碰不到本站账号与数据"
              onClick={() => insertText(SANDBOX_TEMPLATE)}
            >
              插入沙盒模板
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<SmartDisplayOutlinedIcon fontSize="small" />}
              title="B 站 / 网易云 / YouTube：粘贴链接，直接内嵌播放器"
              onClick={() => setEmbed({ platform: "bilibili", input: "" })}
            >
              插入媒体嵌入
            </Button>
            <Button
              size="small"
              variant="outlined"
              component={Link}
              to="/help/home"
              target="_blank"
              rel="noreferrer"
              startIcon={<MenuBookOutlinedIcon fontSize="small" />}
              title="完整使用教程：Markdown、图片板、HTML 块、沙盒、媒体嵌入"
            >
              使用教程
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUpload(file);
              }}
            />
            <Box sx={{ flex: 1 }} />
            <Chip
              size="small"
              color={overLimit ? "error" : "default"}
              label={`${(charCount / 1024).toFixed(1)} / 64 KB${dirty ? " · 未保存" : ""}`}
            />
          </Stack>
          <Divider sx={{ my: 1.5 }} />
          <Alert severity="info" sx={{ mb: 1.5 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              两种 HTML 块的区别
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              <b>普通 HTML 块</b>（```html，不带高度）：直接嵌在主页里，跟随站点的亮/暗主题；
              脚本不会执行，适合排版、卡片、图片和文字装饰。
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              <b>沙盒块</b>（```html 320 带高度，或 ```js）：跑在独立 iframe 里，可以写样式和脚本，
              但碰不到本站的账号与数据。需要交互、动画或小工具时用这个。
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              <b>媒体嵌入</b>：点「插入媒体嵌入」，粘贴 B 站 / 网易云 / YouTube 链接或 ID，
              会自动生成 <code>@bilibili</code> / <code>@netease</code> / <code>@youtube</code>{" "}
              指令，公开页直接内嵌播放器。
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
              公开页底部会提示访客不要输入账号密码。
            </Typography>
          </Alert>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "minmax(0,1fr) minmax(0,1fr)" },
              gap: 2,
            }}
          >
            <TextField
              inputRef={(el) => {
                textareaRef.current = el as HTMLTextAreaElement | null;
              }}
              value={md}
              onChange={(e) => setMd(e.target.value)}
              placeholder={"# 你好\n\n写点介绍，贴张图，或者来一段 ```html 小游戏。"}
              multiline
              minRows={18}
              maxRows={32}
              fullWidth
              error={overLimit}
              sx={{
                "& textarea": {
                  fontFamily:
                    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                  fontSize: "0.86rem",
                  lineHeight: 1.65,
                },
              }}
            />
            <Box
              sx={{
                border: "1px solid",
                borderColor: "divider",
                borderRadius: "12px",
                p: 1.5,
                minHeight: 240,
                maxHeight: 720,
                overflow: "auto",
                bgcolor: "action.hover",
              }}
            >
              {md.trim() ? (
                <MarkdownView content={md} />
              ) : (
                <Typography variant="body2" color="text.secondary">
                  预览：左边写什么，这里就显示什么。
                </Typography>
              )}
            </Box>
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
            保存后立即公开，无需审核；脚本请写在 ```html 块里。图片可以设宽度和位置：在图片后加
            {" {w=320,align=center} "}
            这样的属性，或上传后直接用「调整图片板」改。
          </Typography>
        </CardContent>
      </Card>

      <Dialog
        open={board !== null}
        onClose={() => setBoard(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>{board?.mode === "edit" ? "调整图片板" : "插入图片板"}</DialogTitle>
        <DialogContent dividers>
          {board ? (
            <Stack spacing={2}>
              <Box
                sx={{
                  border: "1px dashed",
                  borderColor: "divider",
                  borderRadius: 2,
                  p: 1,
                  display: "flex",
                  justifyContent: "center",
                  bgcolor: "action.hover",
                }}
              >
                <Box
                  component="img"
                  src={board.url}
                  alt={board.alt || "预览"}
                  sx={{ maxWidth: "100%", maxHeight: 160, objectFit: "contain" }}
                />
              </Box>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                <TextField
                  label="宽度"
                  size="small"
                  fullWidth
                  value={board.width}
                  onChange={(e) => setBoard({ ...board, width: e.target.value })}
                  helperText="px（如 320）或百分比（如 50%）；100% 为自适应"
                />
                <TextField
                  label="高度上限"
                  size="small"
                  fullWidth
                  value={board.height}
                  onChange={(e) => setBoard({ ...board, height: e.target.value })}
                  helperText="px，留空默认 420"
                />
              </Stack>
              <Box>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", mb: 0.75 }}
                >
                  水平位置
                </Typography>
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={board.align}
                  onChange={(_e, value: ImageAlign | null) => {
                    if (value) setBoard({ ...board, align: value });
                  }}
                >
                  <ToggleButton value="left">靠左</ToggleButton>
                  <ToggleButton value="center">居中</ToggleButton>
                  <ToggleButton value="right">靠右</ToggleButton>
                </ToggleButtonGroup>
              </Box>
              <Typography variant="caption" color="text.secondary">
                生成的 Markdown：
                <Box
                  component="code"
                  sx={{
                    ml: 0.5,
                    px: 0.5,
                    py: 0.15,
                    borderRadius: "6px",
                    bgcolor: "action.hover",
                    wordBreak: "break-all",
                  }}
                >
                  {buildImageDirective(board)}
                </Box>
              </Typography>
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBoard(null)}>取消</Button>
          <Button variant="contained" onClick={applyBoard}>
            {board?.mode === "edit" ? "应用" : "插入"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={embed !== null} onClose={() => setEmbed(null)} maxWidth="xs" fullWidth>
        <DialogTitle>插入媒体嵌入</DialogTitle>
        <DialogContent dividers>
          {embed ? (
            <Stack spacing={2}>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={embed.platform}
                onChange={(_e, value: EmbedPlatform | null) => {
                  if (value) setEmbed({ platform: value, input: "" });
                }}
              >
                <ToggleButton value="bilibili">B 站</ToggleButton>
                <ToggleButton value="youtube">YouTube</ToggleButton>
                <ToggleButton value="netease">网易云</ToggleButton>
              </ToggleButtonGroup>
              <TextField
                label={embed.platform === "netease" ? "歌曲链接或 ID" : "视频链接或 ID"}
                size="small"
                fullWidth
                autoFocus
                value={embed.input}
                onChange={(e) => setEmbed({ ...embed, input: e.target.value })}
                placeholder={
                  embed.platform === "bilibili"
                    ? "https://www.bilibili.com/video/BV1xx411c7mD 或 BV1xx411c7mD"
                    : embed.platform === "youtube"
                      ? "https://youtu.be/dQw4w9WgXcQ 或 dQw4w9WgXcQ"
                      : "https://music.163.com/song?id=186016 或 186016"
                }
                helperText={
                  embedId
                    ? `识别为${EMBED_LABEL[embed.platform]}：${embedId}`
                    : "没识别出内容 ID，检查一下链接"
                }
                error={embed.input.trim().length > 0 && !embedId}
              />
              {embedUrl ? (
                <Box
                  sx={{
                    border: "1px dashed",
                    borderColor: "divider",
                    borderRadius: 2,
                    overflow: "hidden",
                  }}
                >
                  <Box
                    component="iframe"
                    title="嵌入预览"
                    src={embedUrl}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    sx={{ display: "block", width: "100%", height: 200, border: 0, bgcolor: "black" }}
                  />
                </Box>
              ) : null}
              <Typography variant="caption" color="text.secondary">
                插入后主页里会显示播放器；B 站、网易云、YouTube 均走官方嵌入地址，不需要登录本站。
              </Typography>
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEmbed(null)}>取消</Button>
          <Button variant="contained" disabled={!embedId} onClick={applyEmbed}>
            插入
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
