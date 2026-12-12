import Box from "@mui/material/Box";

export type EmbedPlatform = "bilibili" | "youtube" | "netease";

export interface EmbedSpec {
  platform: EmbedPlatform;
  id: string;
}

/** 各平台默认高度（px）：B 站/YouTube 按 16:9 播放器给 240，网易云外链播放器为 66 + 内边距 */
const EMBED_HEIGHT: Record<EmbedPlatform, number> = {
  bilibili: 240,
  youtube: 240,
  netease: 88,
};

export const EMBED_LABEL: Record<EmbedPlatform, string> = {
  bilibili: "B 站视频",
  youtube: "YouTube 视频",
  netease: "网易云音乐",
};

/** 从链接或原始 ID 里解析平台内容 ID；解析不出返回 null。 */
export function parseEmbedId(platform: EmbedPlatform, raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (platform === "bilibili") {
    const fromUrl = /(?:^|\/)video\/(BV[0-9A-Za-z]{10})/i.exec(text)?.[1]
      ?? /[?&]bvid=(BV[0-9A-Za-z]{10})/i.exec(text)?.[1];
    if (fromUrl) return fromUrl;
    return /^BV[0-9A-Za-z]{10}$/i.test(text) ? text : null;
  }
  if (platform === "youtube") {
    const fromUrl =
      /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([A-Za-z0-9_-]{11})/.exec(
        text,
      )?.[1];
    if (fromUrl) return fromUrl;
    return /^[A-Za-z0-9_-]{11}$/.test(text) ? text : null;
  }
  const fromUrl = /[?&]id=(\d+)/.exec(text)?.[1];
  if (fromUrl) return fromUrl;
  return /^\d+$/.test(text) ? text : null;
}

/** 生成白名单 iframe 地址（永远由平台+ID 拼出，不直接使用用户输入）。 */
export function buildEmbedUrl(spec: EmbedSpec): string {
  if (spec.platform === "bilibili") {
    return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(spec.id)}&page=1&high_quality=1&danmaku=0&autoplay=0`;
  }
  if (spec.platform === "youtube") {
    return `https://www.youtube.com/embed/${encodeURIComponent(spec.id)}?rel=0`;
  }
  return `https://music.163.com/outchain/player?type=2&id=${encodeURIComponent(spec.id)}&auto=0&height=66`;
}

export interface EmbedFrameProps {
  spec: EmbedSpec;
}

export function EmbedFrame({ spec }: EmbedFrameProps) {
  const height = EMBED_HEIGHT[spec.platform];
  const url = buildEmbedUrl(spec);
  return (
    <Box
      component="iframe"
      title={EMBED_LABEL[spec.platform]}
      src={url}
      loading="lazy"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      allowFullScreen
      referrerPolicy="origin"
      sx={{
        display: "block",
        width: "100%",
        height: `${height}px`,
        border: "1px solid",
        borderColor: "divider",
        borderRadius: "12px",
        my: 1.25,
        bgcolor: spec.platform === "netease" ? "background.paper" : "#000",
      }}
    />
  );
}
