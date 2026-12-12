import type { ReactNode } from "react";
import { Link as RouterLink } from "react-router";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import { linkifyMarkdownMentions } from "~/components/MentionAutocomplete";
import type { MentionTarget } from "~/lib/posts-shared";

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
  // 匹配图片、链接、行内代码、粗体、删除线、斜体
  const pattern =
    /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*/g;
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
      if (isSafeUrl(src)) {
        out.push(
          <Box
            key={key}
            component="img"
            src={src}
            alt={alt || "图片"}
            loading="lazy"
            sx={{
              display: "block",
              maxWidth: "100%",
              maxHeight: 420,
              borderRadius: "12px",
              border: "1px solid",
              borderColor: "divider",
              my: 1,
              objectFit: "contain",
            }}
          />,
        );
      } else {
        out.push(match[0]);
      }
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const label = match[3];
      const href = match[4];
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
    } else if (match[5] !== undefined) {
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
          {match[5]}
        </Box>,
      );
    } else if (match[6] !== undefined) {
      out.push(
        <Box key={key} component="strong" sx={{ fontWeight: 700 }}>
          {match[6]}
        </Box>,
      );
    } else if (match[7] !== undefined) {
      out.push(
        <Box key={key} component="del" sx={{ opacity: 0.75 }}>
          {match[7]}
        </Box>,
      );
    } else if (match[8] !== undefined) {
      out.push(
        <Box key={key} component="em">
          {match[8]}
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
      const codeLines: string[] = [];
      const startIdx = i;
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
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
