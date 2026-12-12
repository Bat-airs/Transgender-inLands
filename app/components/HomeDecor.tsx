import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Slider from "@mui/material/Slider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import { useSnackbar } from "notistack";
import { backendRequest } from "~/lib/client/api";

/** 设计画布宽度（px）；页面侧栏按实际可用宽度等比缩放渲染。 */
export const DECOR_CANVAS_WIDTH = 300;
/** 设计画布高度（px）。 */
export const DECOR_CANVAS_HEIGHT = 1200;

export type DecorElementType = "image" | "music" | "counter" | "board";

export interface DecorElement {
  id: string;
  type: DecorElementType;
  x: number;
  y: number;
  w: number;
  rotate?: number;
  /** 铺满整列：图片作为该侧 300×1200 整列背景 */
  fill?: boolean;
  /** 铺满整列的适配方式：contain=完整显示整图（默认），cover=等比裁切铺满 */
  fit?: "cover" | "contain";
  /** 铺满整列时图片显示位置（0–100，默认 50 居中），对应 object-position */
  pos_x?: number;
  pos_y?: number;
  /** image / music 封面 */
  url?: string;
  /** music */
  audio_url?: string;
  title?: string;
  artist?: string;
  cover_url?: string;
  /** counter */
  label?: string;
  value?: number;
  suffix?: string;
}

export interface DecorConfig {
  left: DecorElement[];
  right: DecorElement[];
}

export function emptyDecor(): DecorConfig {
  return { left: [], right: [] };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function sanitizeElement(raw: unknown): DecorElement | null {
  if (!raw || typeof raw !== "object") return null;
  const el = raw as Record<string, unknown>;
  if (typeof el.id !== "string" || !el.id) return null;
  const type = el.type;
  if (type !== "image" && type !== "music" && type !== "counter" && type !== "board") return null;
  return {
    id: el.id,
    type,
    x: isFiniteNumber(el.x) ? el.x : 20,
    y: isFiniteNumber(el.y) ? el.y : 40,
    w: isFiniteNumber(el.w) ? el.w : 200,
    rotate: isFiniteNumber(el.rotate) ? el.rotate : 0,
    fill: el.fill === true,
    fit: el.fit === "cover" || el.fit === "contain" ? el.fit : undefined,
    pos_x: isFiniteNumber(el.pos_x) ? Math.min(100, Math.max(0, el.pos_x)) : undefined,
    pos_y: isFiniteNumber(el.pos_y) ? Math.min(100, Math.max(0, el.pos_y)) : undefined,
    url: typeof el.url === "string" ? el.url : undefined,
    audio_url: typeof el.audio_url === "string" ? el.audio_url : undefined,
    title: typeof el.title === "string" ? el.title : undefined,
    artist: typeof el.artist === "string" ? el.artist : undefined,
    cover_url: typeof el.cover_url === "string" ? el.cover_url : undefined,
    label: typeof el.label === "string" ? el.label : undefined,
    value: isFiniteNumber(el.value) ? el.value : undefined,
    suffix: typeof el.suffix === "string" ? el.suffix : undefined,
  };
}

export function parseDecor(raw?: string | null): DecorConfig {
  if (!raw) return emptyDecor();
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const left = Array.isArray(obj.left)
      ? obj.left.map(sanitizeElement).filter((x): x is DecorElement => x !== null)
      : [];
    const right = Array.isArray(obj.right)
      ? obj.right.map(sanitizeElement).filter((x): x is DecorElement => x !== null)
      : [];
    return { left, right };
  } catch {
    return emptyDecor();
  }
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function timeAgo(ts: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  return `${Math.floor(diff / 86400)} 天前`;
}

/** 侧栏：固定 300px 设计画布，按实际容器宽度等比缩放。 */
export function DecorColumn({
  items,
  ownerId,
}: {
  items: DecorElement[];
  ownerId: string;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const apply = () => {
      const w = el.clientWidth;
      setScale(w > 0 ? w / DECOR_CANVAS_WIDTH : 1);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!items.length) return null;

  return (
    <Box
      ref={wrapRef}
      sx={{
        position: "relative",
        width: "100%",
        height: DECOR_CANVAS_HEIGHT * scale,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      <Box
        sx={{
          position: "absolute",
          left: 0,
          top: 0,
          width: DECOR_CANVAS_WIDTH,
          height: DECOR_CANVAS_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          pointerEvents: "none",
        }}
      >
        {items.map((item) => (
          <Box
            key={item.id}
            data-decor-id={item.id}
            data-decor-side={item.id}
            sx={{
              position: "absolute",
              left: item.fill ? 0 : item.x,
              top: item.fill ? 0 : item.y,
              width: item.w,
              height: item.fill ? DECOR_CANVAS_HEIGHT : undefined,
              transform: `rotate(${item.rotate ?? 0}deg)`,
              pointerEvents: "auto",
            }}
          >
            <DecorElementView item={item} ownerId={ownerId} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export function DecorElementView({ item, ownerId }: { item: DecorElement; ownerId: string }) {
  switch (item.type) {
    case "image":
      return item.url ? (
        <Box
          component="img"
          src={item.url}
          alt={item.title ?? "装饰图片"}
          data-fill={item.fill ? "1" : undefined}
          sx={{
            display: "block",
            width: "100%",
            height: item.fill ? "100%" : undefined,
            objectFit: item.fill ? (item.fit === "cover" ? "cover" : "contain") : undefined,
            objectPosition: item.fill ? `${item.pos_x ?? 50}% ${item.pos_y ?? 50}%` : undefined,
            borderRadius: item.fill ? 0 : "14px",
            boxShadow: item.fill ? "none" : "0 10px 28px rgba(10,30,60,.22)",
            border: item.fill ? "none" : "1px solid rgba(255,255,255,.35)",
          }}
        />
      ) : null;
    case "music":
      return <MusicWidget item={item} />;
    case "counter":
      return <CounterWidget item={item} />;
    case "board":
      return <BoardWidget item={item} ownerId={ownerId} />;
    default:
      return null;
  }
}

/** 毛玻璃底：亮色下是白玻璃，暗色下自动变深玻璃。 */
const glassSx = {
  borderRadius: "16px",
  border: "1px solid",
  borderColor: "divider",
  bgcolor: "background.paper",
  boxShadow: "0 10px 28px rgba(10,30,60,.18)",
  backdropFilter: "blur(14px)",
} as const;

function MusicWidget({ item }: { item: DecorElement }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
    } else {
      void audio.play().catch(() => undefined);
    }
  };

  const title = item.title?.trim() || "未命名曲目";

  return (
    <Box sx={{ ...glassSx, p: 1.25 }}>
      <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
        <Box
          sx={{
            width: 44,
            height: 44,
            borderRadius: "12px",
            flexShrink: 0,
            overflow: "hidden",
            display: "grid",
            placeItems: "center",
            background: item.cover_url
              ? undefined
              : "linear-gradient(135deg, rgba(91,206,250,.55), rgba(245,169,184,.6))",
          }}
        >
          {item.cover_url ? (
            <Box component="img" src={item.cover_url} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <MusicNoteRoundedIcon fontSize="small" sx={{ color: "common.white" }} />
          )}
        </Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="subtitle2" noWrap sx={{ fontWeight: 700 }}>
            {title}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
            {item.artist?.trim() || (duration > 0 ? formatDur(duration) : "侧栏 BGM")}
          </Typography>
        </Box>
        <IconButton
          size="small"
          aria-label={playing ? "暂停" : "播放"}
          onClick={toggle}
          disabled={!item.audio_url}
          sx={{ bgcolor: "action.hover" }}
        >
          {playing ? <PauseRoundedIcon fontSize="small" /> : <PlayArrowRoundedIcon fontSize="small" />}
        </IconButton>
      </Stack>
      {item.audio_url ? (
        <Box sx={{ mt: 0.75 }}>
          <Slider
            size="small"
            min={0}
            max={duration || 100}
            value={Math.min(current, duration || 100)}
            onChange={(_e, v) => {
              const audio = audioRef.current;
              if (!audio) return;
              audio.currentTime = v as number;
              setCurrent(v as number);
            }}
            aria-label="播放进度"
          />
          <audio
            ref={audioRef}
            src={item.audio_url}
            preload="metadata"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime || 0)}
          />
        </Box>
      ) : null}
    </Box>
  );
}

function formatDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "侧栏 BGM";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function CounterWidget({ item }: { item: DecorElement }) {
  const target = Math.max(0, Math.round(item.value ?? 0));
  const [shown, setShown] = useState(0);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      const t0 = performance.now();
      const dur = 1100;
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / dur);
        const eased = 1 - Math.pow(1 - p, 3);
        setShown(Math.round(target * eased));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          start();
          io.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [target]);

  return (
    <Box ref={ref} sx={{ ...glassSx, px: 1.5, py: 1.25, textAlign: "center" }}>
      <Typography
        variant="h4"
        sx={{
          fontWeight: 800,
          lineHeight: 1.1,
          background: "linear-gradient(135deg, #5BCEFA 0%, #F5A9B8 100%)",
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {shown}
        {item.suffix ? (
          <Box component="span" sx={{ fontSize: "0.55em", ml: 0.5 }}>
            {item.suffix}
          </Box>
        ) : null}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
        {item.label?.trim() || "计数牌"}
      </Typography>
    </Box>
  );
}

interface DecorMessage {
  msg_id: string;
  author_id: string;
  author_name: string;
  content: string;
  created_at: number;
}

function BoardWidget({ item, ownerId }: { item: DecorElement; ownerId: string }) {
  const { enqueueSnackbar } = useSnackbar();
  const [items, setItems] = useState<DecorMessage[]>([]);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const title = item.title?.trim() || "留言板";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await backendRequest<{ items: DecorMessage[] }>(
        `profiles/${ownerId}/decor/messages?widget_id=${encodeURIComponent(item.id)}`,
        { authenticated: false },
      );
      setItems(res.items ?? []);
    } catch {
      // 主人主页未公开或接口暂不可用时静默
    } finally {
      setLoading(false);
    }
  }, [ownerId, item.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      await backendRequest(`profiles/${ownerId}/decor/messages`, {
        method: "POST",
        body: { widget_id: item.id, content },
      });
      setDraft("");
      setOpen(false);
      await load();
      enqueueSnackbar("留言已贴上", { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "留言失败", {
        variant: "error",
      });
    } finally {
      setSending(false);
    }
  };

  const recent = items.slice(0, 4);

  return (
    <Box sx={{ ...glassSx, p: 1.25 }}>
      <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", mb: 0.75 }}>
        <ChatBubbleOutlineRoundedIcon fontSize="small" sx={{ color: "text.secondary" }} />
        <Typography variant="subtitle2" sx={{ fontWeight: 700, flex: 1 }} noWrap>
          {title}
        </Typography>
        <Chip size="small" label={`${items.length} 条`} sx={{ height: 20, fontSize: "0.68rem" }} />
      </Stack>
      {loading ? (
        <Stack sx={{ py: 1.5, alignItems: "center" }}>
          <CircularProgress size={18} />
        </Stack>
      ) : recent.length ? (
        <Stack spacing={0.75}>
          {recent.map((m) => (
            <Box key={m.msg_id}>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.3 }}>
                {m.author_name} · {timeAgo(m.created_at)}
              </Typography>
              <Typography
                variant="body2"
                sx={{
                  lineHeight: 1.45,
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                  wordBreak: "break-word",
                }}
              >
                {m.content}
              </Typography>
            </Box>
          ))}
        </Stack>
      ) : (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", py: 0.75 }}>
          还没有留言，来做第一个吧。
        </Typography>
      )}
      <Button
        size="small"
        fullWidth
        sx={{ mt: 1 }}
        variant="outlined"
        onClick={() => setOpen(true)}
      >
        写留言
      </Button>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Box sx={{ flex: 1 }}>{title}</Box>
          <IconButton size="small" onClick={() => setOpen(false)} aria-label="关闭">
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            maxRows={6}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 200))}
            placeholder="写点什么，最多 200 字"
            helperText={`${draft.length} / 200`}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>取消</Button>
          <Button variant="contained" disabled={!draft.trim() || sending} onClick={() => void send()}>
            {sending ? "发送中..." : "贴上"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
