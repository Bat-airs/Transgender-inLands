import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import List from "@mui/material/List";
import ListItemAvatar from "@mui/material/ListItemAvatar";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Paper from "@mui/material/Paper";
import Popper from "@mui/material/Popper";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import { backendRequest } from "~/lib/client/api";
import type { MentionTarget } from "~/lib/posts-shared";

export interface MentionUserOption {
  user_id: string;
  handle: string;
  display_name: string;
  avatar: string | null;
}

export interface ActiveMentionMatch {
  start: number;
  end: number;
  query: string;
}

const MENTION_BOUNDARY_BEFORE_RE = /^[\s(\[{<"'（【「『《,.!?;:，。！？；：、/]$/;
const MENTION_TOKEN_CHAR_RE = /^[\p{L}\p{N}_.-]$/u;

/**
 * 检测光标左侧是否正处于 `@查询词` 输入态（跳过邮箱中的 `@`）。
 */
export function findActiveMention(text: string, caret: number): ActiveMentionMatch | null {
  if (caret <= 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const atIdx = before.lastIndexOf("@");
  if (atIdx < 0) return null;

  if (atIdx > 0 && !MENTION_BOUNDARY_BEFORE_RE.test(before[atIdx - 1])) {
    return null;
  }

  const query = before.slice(atIdx + 1);
  if (query.length > 32) return null;
  for (const ch of query) {
    if (!MENTION_TOKEN_CHAR_RE.test(ch)) {
      return null;
    }
  }
  return { start: atIdx, end: caret, query };
}

/**
 * 将输入框中的 `@查询词` 替换为 `@handle ` 并返回新的光标位置。
 */
export function insertMentionToken(
  text: string,
  match: ActiveMentionMatch,
  handle: string,
): { nextText: string; nextCaret: number } {
  const inserted = `@${handle} `;
  const nextText = text.slice(0, match.start) + inserted + text.slice(match.end);
  return { nextText, nextCaret: match.start + inserted.length };
}

/**
 * 使用 React 节点把纯文本中已解析的 `@提及` 渲染为可点击跳转至个人主页的链接。
 */
export function renderMentionText(text: string, mentions?: MentionTarget[]) {
  if (!text || !mentions || mentions.length === 0) {
    return text;
  }

  const byToken = new Map<string, MentionTarget>();
  for (const m of mentions) {
    if (m.token) byToken.set(m.token.toLowerCase(), m);
    if (m.handle) byToken.set(m.handle.toLowerCase(), m);
    if (m.display_name) byToken.set(m.display_name.toLowerCase(), m);
  }

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  const regex = /(^|[\s(\[{<"'（【「『《,.!?;:，。！？；：、/])@([\p{L}\p{N}_.-]{1,40})/gu;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    const prefix = match[1] ?? "";
    const rawToken = match[2] ?? "";
    const cleanToken = rawToken.replace(/[.,;:!?]+$/, "");
    const target = cleanToken ? byToken.get(cleanToken.toLowerCase()) : undefined;
    if (!target) continue;

    const mentionStart = match.index + prefix.length;
    const mentionEnd = mentionStart + 1 + cleanToken.length;
    if (mentionStart > cursor) {
      parts.push(<Fragment key={`t-${keyIdx++}`}>{text.slice(cursor, mentionStart)}</Fragment>);
    }
    parts.push(
      <Tooltip key={`m-${keyIdx++}`} title={`${target.display_name} (@${target.handle})`}>
        <Box
          component={Link}
          to={`/u/${target.user_id}`}
          onClick={(e: React.MouseEvent) => e.stopPropagation()}
          sx={(theme) => ({
            display: "inline",
            color: "primary.main",
            fontWeight: 600,
            textDecoration: "none",
            borderRadius: "4px",
            px: 0.35,
            mx: -0.15,
            bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.14 : 0.08),
            "&:hover": {
              textDecoration: "underline",
              bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.22 : 0.14),
            },
          })}
        >
          @{cleanToken}
        </Box>
      </Tooltip>,
    );
    cursor = mentionEnd;
  }

  if (parts.length === 0) return text;
  if (cursor < text.length) {
    parts.push(<Fragment key={`t-${keyIdx++}`}>{text.slice(cursor)}</Fragment>);
  }
  return parts;
}

/**
 * 将 Markdown 文本中已解析的 `@提及` 替换为标准站内 Markdown 链接（避开代码块与已有链接）。
 */
export function linkifyMarkdownMentions(markdown: string, mentions?: MentionTarget[]): string {
  if (!markdown || !mentions || mentions.length === 0) {
    return markdown;
  }
  const byToken = new Map<string, MentionTarget>();
  for (const m of mentions) {
    if (m.token) byToken.set(m.token.toLowerCase(), m);
    if (m.handle) byToken.set(m.handle.toLowerCase(), m);
    if (m.display_name) byToken.set(m.display_name.toLowerCase(), m);
  }
  const regex = /(^|[\s(\[{<"'（【「『《,.!?;:，。！？；：、/])@([\p{L}\p{N}_.-]{1,40})/gu;
  // 按围栏代码块 / 行内代码分段，避免改写代码内容
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(regex, (full, prefix: string, rawToken: string) => {
        const cleanToken = rawToken.replace(/[.,;:!?]+$/, "");
        const trailing = rawToken.slice(cleanToken.length);
        const target = cleanToken ? byToken.get(cleanToken.toLowerCase()) : undefined;
        if (!target) return full;
        return `${prefix}[@${cleanToken}](/u/${target.user_id})${trailing}`;
      });
    })
    .join("");
}

export interface UseMentionAutocompleteOptions {
  value: string;
  onChange: (nextValue: string) => void;
  inputRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  enabled: boolean;
}

export function useMentionAutocomplete({
  value,
  onChange,
  inputRef,
  enabled,
}: UseMentionAutocompleteOptions) {
  const [match, setMatch] = useState<ActiveMentionMatch | null>(null);
  const [users, setUsers] = useState<MentionUserOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const reqSeqRef = useRef(0);

  const syncFromInput = useCallback(
    (nextValue: string, caret: number | null | undefined) => {
      if (!enabled || caret == null) {
        setMatch(null);
        return;
      }
      const found = findActiveMention(nextValue, caret);
      setMatch(found);
      if (found) setActiveIndex(0);
    },
    [enabled],
  );

  useEffect(() => {
    if (!enabled || !match) {
      setUsers([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const seq = ++reqSeqRef.current;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const qs = match.query ? `?q=${encodeURIComponent(match.query)}` : "";
        const res = await backendRequest<{ users: MentionUserOption[] }>(
          `users/mentions${qs}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted || seq !== reqSeqRef.current) return;
        setUsers(res.users ?? []);
        setActiveIndex(0);
      } catch {
        if (!controller.signal.aborted && seq === reqSeqRef.current) {
          setUsers([]);
        }
      } finally {
        if (!controller.signal.aborted && seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    }, 140);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, match]);

  const selectUser = useCallback(
    (user: MentionUserOption) => {
      if (!match) return;
      const { nextText, nextCaret } = insertMentionToken(value, match, user.handle);
      onChange(nextText);
      setMatch(null);
      setUsers([]);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextCaret, nextCaret);
        }
      });
    },
    [inputRef, match, onChange, value],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!match) return;
      if (e.key === "Escape") {
        e.preventDefault();
        setMatch(null);
        return;
      }
      if (users.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((idx) => (idx + 1) % users.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((idx) => (idx - 1 + users.length) % users.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const chosen = users[activeIndex] ?? users[0];
        if (chosen) selectUser(chosen);
      }
    },
    [activeIndex, match, selectUser, users],
  );

  const close = useCallback(() => setMatch(null), []);

  const triggerAtCaret = useCallback(() => {
    if (!enabled) return;
    const el = inputRef.current;
    const caret = el?.selectionStart ?? value.length;
    const needsSpace = caret > 0 && !MENTION_BOUNDARY_BEFORE_RE.test(value[caret - 1]);
    const insert = needsSpace ? " @" : "@";
    const nextText = value.slice(0, caret) + insert + value.slice(caret);
    const nextCaret = caret + insert.length;
    onChange(nextText);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
      syncFromInput(nextText, nextCaret);
    });
  }, [enabled, inputRef, onChange, syncFromInput, value]);

  return useMemo(
    () => ({
      open: Boolean(enabled && match),
      query: match?.query ?? "",
      users,
      loading,
      activeIndex,
      syncFromInput,
      handleKeyDown,
      selectUser,
      close,
      triggerAtCaret,
    }),
    [activeIndex, close, enabled, handleKeyDown, loading, match, selectUser, syncFromInput, triggerAtCaret, users],
  );
}

interface MentionSuggestPopperProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  users: MentionUserOption[];
  loading: boolean;
  activeIndex: number;
  onSelect: (user: MentionUserOption) => void;
}

export const MentionSuggestPopper = memo(function MentionSuggestPopper({
  open,
  anchorEl,
  users,
  loading,
  activeIndex,
  onSelect,
}: MentionSuggestPopperProps) {
  if (!open || !anchorEl) return null;

  return (
    <Popper
      open={open}
      anchorEl={anchorEl}
      placement="bottom-start"
      modifiers={[{ name: "offset", options: { offset: [0, 6] } }]}
      sx={{ zIndex: (theme) => theme.zIndex.modal + 10 }}
    >
      <Paper
        elevation={8}
        sx={{
          width: 276,
          maxWidth: "calc(100vw - 32px)",
          maxHeight: 260,
          overflowY: "auto",
          borderRadius: "12px",
          border: "1px solid",
          borderColor: "divider",
        }}
      >
        {loading && users.length === 0 ? (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1.5 }}>
            <CircularProgress size={16} />
            <Typography variant="caption" color="text.secondary">
              搜索成员中...
            </Typography>
          </Box>
        ) : users.length === 0 ? (
          <Box sx={{ px: 2, py: 1.5 }}>
            <Typography variant="caption" color="text.secondary">
              没有找到匹配的成员
            </Typography>
          </Box>
        ) : (
          <List dense disablePadding sx={{ py: 0.5 }}>
            {users.map((u, idx) => (
              <ListItemButton
                key={u.user_id}
                selected={idx === activeIndex}
                onMouseDown={(e) => {
                  // 防止点击候选项时输入框失焦
                  e.preventDefault();
                  onSelect(u);
                }}
                sx={{ mx: 0.5, borderRadius: "8px", py: 0.6 }}
              >
                <ListItemAvatar sx={{ minWidth: 38 }}>
                  <Avatar src={u.avatar ?? undefined} sx={{ width: 28, height: 28, fontSize: "0.78rem" }}>
                    {u.display_name.slice(0, 1)}
                  </Avatar>
                </ListItemAvatar>
                <ListItemText
                  primary={u.display_name}
                  secondary={`@${u.handle}`}
                  slotProps={{
                    primary: { variant: "body2", noWrap: true, sx: { fontWeight: 600 } },
                    secondary: { variant: "caption", noWrap: true },
                  }}
                />
              </ListItemButton>
            ))}
          </List>
        )}
      </Paper>
    </Popper>
  );
});
