import type { ReactNode } from "react";
import { Link as RouterLink } from "react-router";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import { linkifyMarkdownMentions } from "~/components/MentionAutocomplete";
import type { MentionTarget } from "~/lib/posts-shared";
import type { SxProps, Theme } from "@mui/material/styles";
import { SandboxHtmlFrame } from "~/components/SandboxHtmlFrame";
import { InlineHtmlBlock } from "~/components/InlineHtmlBlock";
import { EmbedFrame, parseEmbedId, type EmbedPlatform } from "~/components/EmbedFrame";

const EMBED_LINE_RE = /^@(bilibili|youtube|netease)\s+(.+)$/i;

interface ImageAttrs {
  /** 宽度：数字=px，字符串=百分比（如 "50%"） */
  width?: number | string;
  /** 高度上限（px） */
  maxHeight?: number;
  align?: "left" | "center" | "right";
}

/** 解析图片板属性：![alt](url){w=320,align=center,h=300} */
function parseImageAttrs(raw: string | undefined): ImageAttrs {
  const attrs: ImageAttrs = {};
  if (!raw) return attrs;
  for (const part of raw.split(/[,;]/)) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const value = part.slice(eq + 1).trim();
    if (!value) continue;
    if (key === "w" || key === "width") {
      if (/^\d+$/.test(value)) attrs.width = Number(value);
      else if (/^\d+(?:\.\d+)?%$/.test(value)) attrs.width = value;
    } else if (key === "h" || key === "height") {
      const n = Number.parseInt(value, 10);
      if (Number.isFinite(n) && n > 0) attrs.maxHeight = n;
    } else if (key === "align" || key === "pos") {
      if (value === "left" || value === "center" || value === "right") {
        attrs.align = value;
      }
    }
  }
  return attrs;
}

/** 图片板样式：宽度/高度上限/对齐都由 {w=..,h=..,align=..} 控制 */
function imageSx(attrs: ImageAttrs): SxProps<Theme> {
  return {
    display: "block",
    width: attrs.width,
    maxWidth: "100%",
    maxHeight: attrs.maxHeight ?? 420,
    height: "auto",
    borderRadius: "12px",
    border: "1px solid",
    borderColor: "divider",
    my: 1,
    objectFit: "contain",
    ...(attrs.align === "center"
      ? { mx: "auto" }
      : attrs.align === "right"
        ? { ml: "auto", mr: 0 }
        : undefined),
  };
}

function isSafeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) return !trimmed.startsWith("//");
  try {
    const u = new URL(trimmed);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  // 匹配图片（可带 {属性}）、链接、行内代码、粗体、删除线、斜体
  const pattern =
    /!\[([^\]]*)\]\(([^)\s]+)\)(?:\{([^}]*)\})?|\[([^\]]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-i-${idx++}`;
    if (match[1] !== undefined && match[2] !== undefined) {
      const alt = match[1];
      const src = match[2];
      const imgAttrs = parseImageAttrs(match[3]);
      if (isSafeUrl(src)) {
        out.push(
          <Box
            key={key}
            component="img"
            src={src}
            alt={alt || "图片"}
            loading="lazy"
            sx={imageSx(imgAttrs)}
          />,
        );
      } else {
        out.push(match[0]);
      }
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const label = match[4];
      const href = match[5];
      if (isSafeUrl(href)) {
        const external = href.startsWith("http://") || href.startsWith("https://");
        if (!external && href.startsWith("/")) {
          out.push(
            <Link
              key={key}
              component={RouterLink}
              to={href}
              underline="hover"
              onClick={(e) => e.stopPropagation()}
              sx={{ fontWeight: label.startsWith("@") ? 600 : undefined }}
            >
              {label}
            </Link>,
          );
        } else {
          out.push(
            <Link
              key={key}
              href={href}
              target={external ? "_blank" : undefined}
              rel={external ? "noopener noreferrer nofollow" : undefined}
              underline="hover"
              onClick={(e) => e.stopPropagation()}
            >
              {label}
            </Link>,
          );
        }
      } else {
        out.push(label);
      }
    } else if (match[6] !== undefined) {
      out.push(
        <Box
          key={key}
          component="code"
          sx={{
            px: 0.6,
            py: 0.15,
            borderRadius: "6px",
            bgcolor: "action.hover",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
            fontSize: "0.86em",
          }}
        >
          {match[6]}
        </Box>,
      );
    } else if (match[7] !== undefined) {
      out.push(
        <Box key={key} component="strong" sx={{ fontWeight: 700 }}>
          {match[7]}
        </Box>,
      );
    } else if (match[8] !== undefined) {
      out.push(
        <Box key={key} component="del" sx={{ opacity: 0.75 }}>
          {match[8]}
        </Box>,
      );
    } else if (match[9] !== undefined) {
      out.push(
        <Box key={key} component="em">
          {match[9]}
        </Box>,
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex));
  }
  return out;
}

export interface MarkdownViewProps {
  content: string;
  compact?: boolean;
  mentions?: MentionTarget[];
}

export function MarkdownView({ content, compact = false, mentions }: MarkdownViewProps) {
  const prepared = mentions && mentions.length > 0 ? linkifyMarkdownMentions(content, mentions) : content;
  const normalized = prepared.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 代码块 ```
    if (line.trimStart().startsWith("```")) {
      const header = line.trimStart().slice(3).trim();
      const [lang = "", heightArg = ""] = header.split(/\s+/);
      const sandboxLang = lang.toLowerCase();
      const sandboxHeight = Number.parseInt(heightArg, 10);
      const codeLines: string[] = [];
      const startIdx = i;
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      // ```html 无高度参数：普通 HTML 块（内联渲染、继承主题、脚本不执行）
      // ```html <高度> / ```sandbox / ```js：沙盒 iframe（可脚本、独立样式、隔离）
      if (sandboxLang === "html" && !(Number.isFinite(sandboxHeight) && sandboxHeight > 0)) {
        blocks.push(<InlineHtmlBlock key={`inline-html-${startIdx}`} code={codeLines.join("\n")} />);
        continue;
      }
      if (sandboxLang === "html" || sandboxLang === "sandbox" || sandboxLang === "js") {
        blocks.push(
          <SandboxHtmlFrame
            key={`sandbox-${startIdx}`}
            code={codeLines.join("\n")}
            language={sandboxLang === "js" ? "js" : "html"}
            initialHeight={Number.isFinite(sandboxHeight) && sandboxHeight > 0 ? sandboxHeight : undefined}
          />,
        );
        continue;
      }
      blocks.push(
        <Box
          key={`code-${startIdx}`}
          component="pre"
          sx={{
            my: compact ? 0.75 : 1.25,
            p: 1.5,
            borderRadius: "10px",
            bgcolor: "action.hover",
            overflowX: "auto",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
            fontSize: "0.84rem",
            lineHeight: 1.55,
            border: "1px solid",
            borderColor: "divider",
          }}
        >
          <code>{codeLines.join("\n")}</code>
        </Box>,
      );
      continue;
    }

    // 空行跳过
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 媒体嵌入：@bilibili BV... / @youtube ID / @netease 歌曲ID（也接受完整链接）
    const embedMatch = EMBED_LINE_RE.exec(line.trim());
    if (embedMatch) {
      const platform = embedMatch[1].toLowerCase() as EmbedPlatform;
      const id = parseEmbedId(platform, embedMatch[2]);
      if (id) {
        blocks.push(<EmbedFrame key={`embed-${i}`} spec={{ platform, id }} />);
      } else {
        blocks.push(
          <Typography key={`embed-${i}`} variant="body2" color="text.secondary">
            {line}
          </Typography>,
        );
      }
      i += 1;
      continue;
    }

    // 整行只有一张图片：作为独立图片板块渲染（宽度/对齐不受段落行内排版影响）
    const soloImage = /^!\[([^\]]*)\]\(([^)\s]+)\)(?:\{([^}]*)\})?$/.exec(line.trim());
    if (soloImage) {
      const src = soloImage[2];
      if (isSafeUrl(src)) {
        blocks.push(
          <Box
            key={`img-${i}`}
            component="img"
            src={src}
            alt={soloImage[1] || "图片"}
            loading="lazy"
            sx={imageSx(parseImageAttrs(soloImage[3]))}
          />,
        );
      } else {
        blocks.push(
          <Typography key={`img-${i}`} variant="body2">
            {line}
          </Typography>,
        );
      }
      i += 1;
      continue;
    }

    // 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(
        <Box
          key={`hr-${i}`}
          component="hr"
          sx={{ border: 0, borderTop: "1px solid", borderColor: "divider", my: 1.25 }}
        />,
      );
      i += 1;
      continue;
    }

    // 标题 # / ## / ###
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const variant = level === 1 ? "h6" : level === 2 ? "subtitle1" : "subtitle2";
      blocks.push(
        <Typography
          key={`h-${i}`}
          variant={variant}
          sx={{ fontWeight: 700, mt: compact ? 0.5 : 1.25, mb: 0.5 }}
        >
          {renderInline(text, `h-${i}`)}
        </Typography>,
      );
      i += 1;
      continue;
    }

    // 引用块 >
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <Box
          key={`q-${startIdx}`}
          component="blockquote"
          sx={{
            m: 0,
            my: compact ? 0.5 : 1,
            pl: 1.5,
            py: 0.25,
            borderLeft: "3px solid",
            borderColor: "primary.main",
            color: "text.secondary",
          }}
        >
          {quoteLines.map((ql, idx) => (
            <Typography key={idx} variant="body2" sx={{ lineHeight: 1.65 }}>
              {renderInline(ql, `q-${startIdx}-${idx}`)}
            </Typography>
          ))}
        </Box>,
      );
      continue;
    }

    // 无序列表
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <Box
          key={`ul-${startIdx}`}
          component="ul"
          sx={{ pl: 2.5, my: compact ? 0.5 : 0.75, "& li": { mb: 0.35 } }}
        >
          {items.map((item, idx) => (
            <Typography key={idx} component="li" variant="body2" sx={{ lineHeight: 1.65 }}>
              {renderInline(item, `ul-${startIdx}-${idx}`)}
            </Typography>
          ))}
        </Box>,
      );
      continue;
    }

    // 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <Box
          key={`ol-${startIdx}`}
          component="ol"
          sx={{ pl: 2.5, my: compact ? 0.5 : 0.75, "& li": { mb: 0.35 } }}
        >
          {items.map((item, idx) => (
            <Typography key={idx} component="li" variant="body2" sx={{ lineHeight: 1.65 }}>
              {renderInline(item, `ol-${startIdx}-${idx}`)}
            </Typography>
          ))}
        </Box>,
      );
      continue;
    }

    // 普通段落（合并连续非特殊行）
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trimStart().startsWith("```") &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !EMBED_LINE_RE.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <Typography
        key={`p-${startIdx}`}
        variant="body2"
        sx={{
          lineHeight: 1.65,
          my: compact ? 0.4 : 0.75,
          wordBreak: "break-word",
          whiteSpace: "pre-wrap",
        }}
      >
        {paraLines.map((pl, idx) => (
          <span key={idx}>
            {idx > 0 ? "\n" : null}
            {renderInline(pl, `p-${startIdx}-${idx}`)}
          </span>
        ))}
      </Typography>,
    );
  }

  return (
    <Box
      sx={
        compact
          ? {
              maxHeight: 240,
              overflow: "hidden",
              position: "relative",
              "& > :first-of-type": { mt: 0 },
              "& > :last-of-type": { mb: 0 },
            }
          : {
              "& > :first-of-type": { mt: 0 },
              "& > :last-of-type": { mb: 0 },
            }
      }
    >
      {blocks}
    </Box>
  );
}
