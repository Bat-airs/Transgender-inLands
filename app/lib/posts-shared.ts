export interface PostImage {
  file_id: string;
  url: string;
  filename: string;
}

export interface PostTag {
  tag_id: string;
  name: string;
  use_count: number;
}

export interface PostBoard {
  key: string;
  name: string;
}

export interface MentionTarget {
  token: string;
  user_id: string;
  handle: string;
  display_name: string;
}

export interface PostItem {
  post_id: string;
  user_id: string;
  author_name: string | null;
  author_handle: string | null;
  avatar: string | null;
  board: string;
  title: string;
  body: string;
  tags: string[];
  images: PostImage[];
  comment_count: number;
  like_count?: number;
  liked?: boolean;
  bookmark_count?: number;
  bookmarked?: boolean;
  bookmarked_at?: number;
  mentions?: MentionTarget[];
  status?: string;
  created_at: number;
  updated_at?: number;
}

export interface PostDraft {
  post_id: string;
  board: string;
  title: string;
  body: string;
  tags: string[];
  images: PostImage[];
  created_at: number;
  updated_at: number;
}

export interface PostComment {
  cmt_id: string;
  post_id: string;
  parent_cmt_id: string | null;
  root_cmt_id: string | null;
  reply_to_user_id: string | null;
  reply_to_name: string | null;
  user_id: string;
  author_name: string | null;
  author_handle: string | null;
  avatar: string | null;
  body: string;
  like_count?: number;
  liked?: boolean;
  mentions?: MentionTarget[];
  created_at: number;
}

export function formatHandle(handle: string | null, userId: string): string {
  const clean = (handle ?? "").trim().replace(/\s+/g, "_");
  if (clean) return `@${clean}`;
  return `@${userId.slice(0, 12)}`;
}

/**
 * Hydration-safe relative time formatter (X style: 刚刚 / 12分钟 / 3小时 / 12月10日).
 * Uses loader's serverNow so SSR and initial hydration match identically.
 */
export function formatRelativeTime(unixSec: number, nowSec: number): string {
  const diff = Math.max(0, nowSec - unixSec);
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时`;
  const d = new Date(unixSec * 1000);
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value ?? "";
  const m = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  const nowYear = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
  }).format(new Date(nowSec * 1000));
  if (y && nowYear.startsWith(y)) {
    return `${m}月${day}日`;
  }
  return `${y}年${m}月${day}日`;
}

/**
 * Hydration-safe X-style detail timestamp: "0:41 · 2026年12月10日"
 */
export function formatDetailTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value ?? "";
  const m = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  const hh = parts.find((p) => p.type === "hour")?.value ?? "0";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${Number(hh)}:${mm} · ${y}年${m}月${day}日`;
}

/**
 * Hydration-safe X-DM style centered timestamp divider:
 * - 同日: "上午10:25" / "下午4:01"
 * - 7天内: "星期日 下午4:01"
 * - 同年: "12月10日 下午4:01"
 * - 跨年: "2026年12月10日 下午4:01"
 */
export function formatChatTimestamp(unixSec: number, nowSec: number): string {
  const tz = "Asia/Shanghai";
  const d = new Date(unixSec * 1000);
  const nowDate = new Date(nowSec * 1000);

  const getYMD = (dt: Date) => {
    const p = new Intl.DateTimeFormat("zh-CN", {
      timeZone: tz,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(dt);
    return {
      y: Number(p.find((x) => x.type === "year")?.value ?? 0),
      m: Number(p.find((x) => x.type === "month")?.value ?? 0),
      d: Number(p.find((x) => x.type === "day")?.value ?? 0),
    };
  };

  const tParts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const hour24 = Number(tParts.find((x) => x.type === "hour")?.value ?? 0);
  const minute = tParts.find((x) => x.type === "minute")?.value ?? "00";
  const period = hour24 < 12 ? "上午" : "下午";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const timeStr = `${period}${hour12}:${minute}`;

  const msgDay = getYMD(d);
  const curDay = getYMD(nowDate);

  if (msgDay.y === curDay.y && msgDay.m === curDay.m && msgDay.d === curDay.d) {
    return timeStr;
  }

  const dayDiff = Math.floor((nowSec - unixSec) / 86400);
  if (dayDiff >= 0 && dayDiff < 7) {
    const weekday = new Intl.DateTimeFormat("zh-CN", {
      timeZone: tz,
      weekday: "long",
    }).format(d);
    return `${weekday} ${timeStr}`;
  }

  if (msgDay.y === curDay.y) {
    return `${msgDay.m}月${msgDay.d}日 ${timeStr}`;
  }
  return `${msgDay.y}年${msgDay.m}月${msgDay.d}日 ${timeStr}`;
}

export function normalizePostTags(raw: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = item.trim().replace(/^#+/, "").slice(0, 20);
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (!seen.has(lower) && out.length < 5) {
      seen.add(lower);
      out.push(cleaned);
    }
  }
  return out;
}

export function buildDraftSnapshot(input: {
  board: string;
  title: string;
  body: string;
  tags: string[];
  imageIds: string[];
}): string {
  return JSON.stringify({
    board: input.board.trim() || "chat",
    title: input.title.trim(),
    body: input.body.trim(),
    tags: normalizePostTags(input.tags),
    imageIds: input.imageIds,
  });
}
