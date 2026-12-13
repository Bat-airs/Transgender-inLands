import { useCallback, useMemo, useRef, useState } from "react";
import type React from "react";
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
import IconButton from "@mui/material/IconButton";
import Slider from "@mui/material/Slider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import ArrowDownwardRoundedIcon from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRoundedIcon from "@mui/icons-material/ArrowUpwardRounded";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import NumbersRoundedIcon from "@mui/icons-material/NumbersRounded";
import PhotoLibraryOutlinedIcon from "@mui/icons-material/PhotoLibraryOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import WidgetsRoundedIcon from "@mui/icons-material/WidgetsRounded";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest, backendUploadFile } from "~/lib/client/api";
import {
  DECOR_CANVAS_HEIGHT,
  DECOR_CANVAS_WIDTH,
  DecorElementView,
  emptyDecor,
  parseDecor,
  type DecorConfig,
  type DecorElement,
  type DecorElementType,
} from "~/components/HomeDecor";

interface MeDecorData {
  user_id: string;
  home_decor: string;
  gate_passed: boolean;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/me/decor");
  if (session.totp_required) {
    // 两步验证未完成：业务接口会 403，先用空装饰渲染，输入由 TotpGate 挡住。
    return {
      userId: session.user.user_id,
      initialDecor: "",
      gatePassed: Boolean(session.gate_passed),
    };
  }
  const me = await backendServerGet<MeDecorData>("profiles/me", session.accessToken);
  return {
    userId: me.user_id,
    initialDecor: me.home_decor ?? "",
    gatePassed: me.gate_passed,
  };
}

const SIDE_LABEL: Record<"left" | "right", string> = { left: "左侧", right: "右侧" };

function newElementId(): string {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export default function MeDecorEditorPage() {
  const { userId, initialDecor, gatePassed } = useLoaderData<typeof loader>();
  const { enqueueSnackbar } = useSnackbar();
  const [config, setConfig] = useState<DecorConfig>(() => (initialDecor ? parseDecor(initialDecor) : emptyDecor()));
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(initialDecor ? parseDecor(initialDecor) : emptyDecor()));
  const [side, setSide] = useState<"left" | "right">("left");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origPosX?: number;
    origPosY?: number;
    boxW?: number;
    boxH?: number;
  } | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fillImageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const allElements = useMemo(() => [...config.left, ...config.right], [config]);
  const selected = useMemo(
    () => allElements.find((el) => el.id === selectedId) ?? null,
    [allElements, selectedId],
  );
  const dirty = useMemo(() => JSON.stringify(config) !== savedJson, [config, savedJson]);

  const updateElement = useCallback((id: string, patch: Partial<DecorElement>) => {
    setConfig((prev) => ({
      left: prev.left.map((el) => (el.id === id ? { ...el, ...patch } : el)),
      right: prev.right.map((el) => (el.id === id ? { ...el, ...patch } : el)),
    }));
  }, []);

  const removeElement = useCallback((id: string) => {
    setConfig((prev) => ({
      left: prev.left.filter((el) => el.id !== id),
      right: prev.right.filter((el) => el.id !== id),
    }));
    setSelectedId((cur) => (cur === id ? null : cur));
  }, []);

  const moveLayer = useCallback((id: string, dir: -1 | 1) => {
    setConfig((prev) => {
      const apply = (list: DecorElement[]) => {
        const idx = list.findIndex((el) => el.id === id);
        if (idx < 0) return list;
        const next = [...list];
        const [el] = next.splice(idx, 1);
        next.splice(clamp(idx + dir, 0, next.length), 0, el);
        return next;
      };
      return { left: apply(prev.left), right: apply(prev.right) };
    });
  }, []);

  const addElement = useCallback(
    (type: DecorElementType) => {
      const base: DecorElement = {
        id: newElementId(),
        type,
        x: 24,
        y: 48,
        w: type === "music" ? 240 : type === "counter" ? 180 : 200,
        rotate: 0,
      };
      if (type === "image") base.w = 200;
      if (type === "music") {
        base.title = "我的歌";
        base.artist = "点属性面板上传音频";
      }
      if (type === "counter") {
        base.label = "今天想你";
        base.value = 100;
        base.suffix = "次";
      }
      if (type === "board") {
        base.title = "给我留言";
        base.w = 220;
      }
      const step = allElements.length % 5;
      base.x = 24 + step * 12;
      base.y = 48 + step * 28;
      setConfig((prev) => ({ ...prev, [side]: [...prev[side], base] }));
      setSelectedId(base.id);
    },
    [allElements.length, side],
  );

  const addImage = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    try {
      const res = await backendUploadFile<{ url: string; kind?: string }>(file);
      if (res.kind && res.kind !== "post_image") {
        enqueueSnackbar("这个文件不是图片，请选择 PNG/JPEG/WebP/GIF", { variant: "warning" });
        return;
      }
      const el: DecorElement = {
        id: newElementId(),
        type: "image",
        url: res.url,
        x: 24,
        y: 48 + (allElements.length % 5) * 28,
        w: 200,
        rotate: 0,
      };
      setConfig((prev) => ({ ...prev, [side]: [...prev[side], el] }));
      setSelectedId(el.id);
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "图片上传失败", { variant: "error" });
    } finally {
      setUploading(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  };

  /** 铺满整列：上传后直接把图片做成 300×1200 的整列背景，垫在该侧最底层。 */
  const addFillImage = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    try {
      const res = await backendUploadFile<{ url: string; kind?: string }>(file);
      if (res.kind && res.kind !== "post_image") {
        enqueueSnackbar("这个文件不是图片，请选择 PNG/JPEG/WebP/GIF", { variant: "warning" });
        return;
      }
      const el: DecorElement = {
        id: newElementId(),
        type: "image",
        url: res.url,
        x: 0,
        y: 0,
        w: DECOR_CANVAS_WIDTH,
        fill: true,
        rotate: 0,
      };
      // 铺满图垫在最底层（数组头部），其他元素叠在它上面。
      setConfig((prev) => ({ ...prev, [side]: [el, ...prev[side]] }));
      setSelectedId(el.id);
      enqueueSnackbar("已铺满整列，保存后公开页生效", { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "图片上传失败", { variant: "error" });
    } finally {
      setUploading(false);
      if (fillImageInputRef.current) fillImageInputRef.current.value = "";
    }
  };

  const uploadAudio = async (file: File) => {
    if (!selected || uploading) return;
    setUploading(true);
    try {
      const res = await backendUploadFile<{ url: string; kind?: string }>(file);
      if (res.kind && res.kind !== "decor_audio") {
        enqueueSnackbar("这个文件不是音频，请选择 MP3/M4A/OGG/WAV", { variant: "warning" });
        return;
      }
      updateElement(selected.id, { audio_url: res.url });
      enqueueSnackbar("音频已挂上，保存后公开页生效", { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "音频上传失败", { variant: "error" });
    } finally {
      setUploading(false);
      if (audioInputRef.current) audioInputRef.current.value = "";
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, el: DecorElement) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedId(el.id);
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      id: el.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: el.x,
      origY: el.y,
      origPosX: el.pos_x ?? 50,
      origPosY: el.pos_y ?? 50,
      boxW: rect.width,
      boxH: rect.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const el = allElements.find((item) => item.id === drag.id);
    if (!el) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (el.fill) {
      // 铺满图：拖动调整显示区域（object-position），元素本身固定铺满整列。
      const bx = Math.max(1, drag.boxW ?? 1);
      const by = Math.max(1, drag.boxH ?? 1);
      updateElement(drag.id, {
        pos_x: Math.round(clamp((drag.origPosX ?? 50) - (dx / bx) * 100, 0, 100)),
        pos_y: Math.round(clamp((drag.origPosY ?? 50) - (dy / by) * 100, 0, 100)),
      });
      return;
    }
    updateElement(drag.id, {
      x: Math.round(clamp(drag.origX + dx, 0, DECOR_CANVAS_WIDTH - el.w)),
      y: Math.round(Math.max(0, drag.origY + dy)),
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleSave = async () => {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      const decorStr = JSON.stringify(config);
      await backendRequest("profiles/me/decor", {
        method: "PUT",
        body: { decor: decorStr },
      });
      setSavedJson(decorStr);
      enqueueSnackbar("装饰已保存", { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "保存失败", { variant: "error" });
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
              两侧装饰面向已通过准入的成员开放。答题通过后这个页面就能编辑了。
            </Typography>
            <Button
              component={Link}
              to={`/gate?from=${encodeURIComponent("/me/decor")}`}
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
            主页装饰
          </Typography>
          <Typography variant="body2" color="text.secondary">
            在左右两侧摆图片、音乐播放器、计数牌和留言板；点选元素可拖动位置、调大小和旋转。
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
            disabled={saving || !dirty}
            startIcon={
              saving ? (
                <CircularProgress size={16} color="inherit" />
              ) : (
                <SaveOutlinedIcon fontSize="small" />
              )
            }
            onClick={() => void handleSave()}
          >
            {saving ? "保存中..." : "保存"}
          </Button>
        </Stack>
      </Stack>

      <Alert severity="info">
        设计画布是 300 × 1200 的坐标，公开页会按屏幕两侧的可用宽度等比缩放；窄屏自动隐藏两侧装饰。
        {dirty ? " 有未保存的改动。" : " 已与线上一致。"}
      </Alert>

      <Box sx={{ display: "flex", gap: 2, alignItems: "flex-start" }}>
        {/* 左侧工具面板 */}
        <Card variant="outlined" sx={{ width: 280, flexShrink: 0, position: "sticky", top: 88 }}>
          <CardContent sx={{ pb: "12px !important" }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              添加到
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={side}
              onChange={(_e, value: "left" | "right" | null) => {
                if (value) setSide(value);
              }}
              fullWidth
              sx={{ mb: 1.5 }}
            >
              <ToggleButton value="left">左侧</ToggleButton>
              <ToggleButton value="right">右侧</ToggleButton>
            </ToggleButtonGroup>

            <Stack spacing={1}>
              <Button
                variant="outlined"
                startIcon={
                  uploading ? <CircularProgress size={14} color="inherit" /> : <PhotoLibraryOutlinedIcon fontSize="small" />
                }
                disabled={uploading}
                onClick={() => imageInputRef.current?.click()}
              >
                上传图片
              </Button>
              <Button
                variant="outlined"
                color="secondary"
                startIcon={
                  uploading ? <CircularProgress size={14} color="inherit" /> : <PhotoLibraryOutlinedIcon fontSize="small" />
                }
                disabled={uploading}
                onClick={() => fillImageInputRef.current?.click()}
              >
                铺满图片
              </Button>
              <Button
                variant="outlined"
                startIcon={<MusicNoteRoundedIcon fontSize="small" />}
                onClick={() => addElement("music")}
              >
                音乐播放器
              </Button>
              <Button
                variant="outlined"
                startIcon={<NumbersRoundedIcon fontSize="small" />}
                onClick={() => addElement("counter")}
              >
                计数牌
              </Button>
              <Button
                variant="outlined"
                startIcon={<ChatBubbleOutlineRoundedIcon fontSize="small" />}
                onClick={() => addElement("board")}
              >
                留言板
              </Button>
            </Stack>

            <Divider sx={{ my: 1.5 }} />

            {selected ? (
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, flex: 1 }}>
                    选中元素
                  </Typography>
                  <Chip size="small" label={typeLabel(selected.type)} />
                  <IconButton size="small" aria-label="删除" onClick={() => removeElement(selected.id)}>
                    <DeleteOutlineRoundedIcon fontSize="small" />
                  </IconButton>
                </Stack>

                <Box>
                  <Typography variant="caption" color="text.secondary">
                    {selected.fill ? "整列背景（300 × 1200）" : `宽度 ${selected.w}px`}
                  </Typography>
                  <Slider
                    size="small"
                    min={80}
                    max={300}
                    step={10}
                    value={Math.min(selected.w, 300)}
                    disabled={selected.fill}
                    onChange={(_e, v) => updateElement(selected.id, { w: v as number })}
                  />
                </Box>
                {selected.fill ? (
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      适配方式
                    </Typography>
                    <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                      <Button
                        size="small"
                        variant={(selected.fit ?? "contain") === "contain" ? "contained" : "outlined"}
                        onClick={() => updateElement(selected.id, { fit: "contain" })}
                      >
                        完整显示
                      </Button>
                      <Button
                        size="small"
                        variant={selected.fit === "cover" ? "contained" : "outlined"}
                        onClick={() => updateElement(selected.id, { fit: "cover" })}
                      >
                        铺满裁切
                      </Button>
                    </Stack>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                      完整显示保留整张图（上下留白）；铺满裁切填满整列（两侧裁掉）。
                    </Typography>
                    <Box sx={{ mt: 1.5 }}>
                      <Typography variant="caption" color="text.secondary">
                        显示位置 · 水平 {Math.round(selected.pos_x ?? 50)}%
                      </Typography>
                      <Slider
                        size="small"
                        min={0}
                        max={100}
                        step={1}
                        value={selected.pos_x ?? 50}
                        onChange={(_e, v) => updateElement(selected.id, { pos_x: v as number })}
                      />
                    </Box>
                    <Box>
                      <Typography variant="caption" color="text.secondary">
                        显示位置 · 垂直 {Math.round(selected.pos_y ?? 50)}%
                      </Typography>
                      <Slider
                        size="small"
                        min={0}
                        max={100}
                        step={1}
                        value={selected.pos_y ?? 50}
                        onChange={(_e, v) => updateElement(selected.id, { pos_y: v as number })}
                      />
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      也可以直接在画布上拖动图片来选显示区域。
                    </Typography>
                  </Box>
                ) : null}
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    旋转 {selected.rotate ?? 0}°
                  </Typography>
                  <Slider
                    size="small"
                    min={-25}
                    max={25}
                    step={1}
                    value={selected.rotate ?? 0}
                    onChange={(_e, v) => updateElement(selected.id, { rotate: v as number })}
                  />
                </Box>

                {selected.type === "music" ? (
                  <Stack spacing={1}>
                    <TextField
                      label="歌名"
                      size="small"
                      value={selected.title ?? ""}
                      onChange={(e) => updateElement(selected.id, { title: e.target.value })}
                    />
                    <TextField
                      label="歌手 / 说明"
                      size="small"
                      value={selected.artist ?? ""}
                      onChange={(e) => updateElement(selected.id, { artist: e.target.value })}
                    />
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={
                        uploading ? (
                          <CircularProgress size={14} color="inherit" />
                        ) : (
                          <MusicNoteRoundedIcon fontSize="small" />
                        )
                      }
                      disabled={uploading}
                      onClick={() => audioInputRef.current?.click()}
                    >
                      {selected.audio_url ? "换一首音频" : "上传音频"}
                    </Button>
                    {selected.audio_url ? (
                      <Typography variant="caption" color="text.secondary" noWrap>
                        已挂音频
                      </Typography>
                    ) : null}
                  </Stack>
                ) : null}

                {selected.type === "counter" ? (
                  <Stack spacing={1}>
                    <TextField
                      label="标签"
                      size="small"
                      value={selected.label ?? ""}
                      onChange={(e) => updateElement(selected.id, { label: e.target.value })}
                    />
                    <TextField
                      label="数字"
                      size="small"
                      type="number"
                      value={selected.value ?? 0}
                      onChange={(e) =>
                        updateElement(selected.id, { value: Number(e.target.value) || 0 })
                      }
                    />
                    <TextField
                      label="单位（可选）"
                      size="small"
                      value={selected.suffix ?? ""}
                      onChange={(e) => updateElement(selected.id, { suffix: e.target.value })}
                    />
                  </Stack>
                ) : null}

                {selected.type === "board" ? (
                  <TextField
                    label="留言板标题"
                    size="small"
                    value={selected.title ?? ""}
                    onChange={(e) => updateElement(selected.id, { title: e.target.value })}
                  />
                ) : null}

                <Stack direction="row" spacing={1}>
                  <Tooltip title="上移一层">
                    <IconButton size="small" aria-label="上移一层" onClick={() => moveLayer(selected.id, -1)}>
                      <ArrowUpwardRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="下移一层">
                    <IconButton size="small" aria-label="下移一层" onClick={() => moveLayer(selected.id, 1)}>
                      <ArrowDownwardRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Box sx={{ flex: 1 }} />
                  <Typography variant="caption" color="text.secondary">
                    x {Math.round(selected.x)} · y {Math.round(selected.y)}
                  </Typography>
                </Stack>
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                点画布上的元素可以选中它，然后再调整大小、旋转或删除。
              </Typography>
            )}
          </CardContent>
        </Card>

        {/* 预览画布：左右两侧设计坐标 300px 宽 */}
        <Box sx={{ flex: 1, minWidth: 0, overflowX: "auto", pb: 2 }}>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: `${DECOR_CANVAS_WIDTH}px minmax(0, 1fr) ${DECOR_CANVAS_WIDTH}px`,
              columnGap: 2,
              alignItems: "start",
            }}
          >
            <DecorCanvas
              side="left"
              items={config.left}
              ownerId={userId}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                setSide("left");
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
            />
            <Box
              sx={{
                border: "1px dashed",
                borderColor: "divider",
                borderRadius: "16px",
                minHeight: 560,
                display: "grid",
                placeItems: "center",
                bgcolor: "action.hover",
                color: "text.secondary",
                textAlign: "center",
                px: 2,
              }}
            >
              <Stack spacing={1} sx={{ alignItems: "center" }}>
                <WidgetsRoundedIcon />
                <Typography variant="subtitle2">主页内容区</Typography>
                <Typography variant="caption" sx={{ maxWidth: 260 }}>
                  公开页这里是你用的 1080px 宽介绍、图片与沙盒块；两侧元素会围绕它等比缩放展示。
                </Typography>
              </Stack>
            </Box>
            <DecorCanvas
              side="right"
              items={config.right}
              ownerId={userId}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                setSide("right");
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
            />
          </Box>
        </Box>
      </Box>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void addImage(file);
        }}
      />
      <input
        ref={fillImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void addFillImage(file);
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm,.mp3,.m4a,.ogg,.wav"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void uploadAudio(file);
        }}
      />
    </Stack>
  );
}

function typeLabel(type: DecorElementType): string {
  switch (type) {
    case "image":
      return "图片";
    case "music":
      return "音乐";
    case "counter":
      return "计数牌";
    case "board":
      return "留言板";
    default:
      return type;
  }
}

function DecorCanvas({
  side,
  items,
  ownerId,
  selectedId,
  onSelect,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  side: "left" | "right";
  items: DecorElement[];
  ownerId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>, el: DecorElement) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
}) {
  return (
    <Box sx={{ position: "relative" }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75, fontWeight: 600 }}>
        {SIDE_LABEL[side]}（{DECOR_CANVAS_WIDTH} × {DECOR_CANVAS_HEIGHT}）
      </Typography>
      <Box
        sx={{
          position: "relative",
          width: DECOR_CANVAS_WIDTH,
          height: DECOR_CANVAS_HEIGHT,
          border: "1px dashed",
          borderColor: "primary.main",
          borderRadius: "16px",
          bgcolor: "action.hover",
          backgroundImage:
            "radial-gradient(circle, rgba(120,140,170,.28) 1px, transparent 1px)",
          backgroundSize: "20px 20px",
          overflow: "hidden",
          touchAction: "none",
          userSelect: "none",
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {items.length === 0 ? (
          <Box
            sx={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              px: 3,
              textAlign: "center",
              pointerEvents: "none",
            }}
          >
            <Stack spacing={1} sx={{ alignItems: "center", color: "text.secondary" }}>
              <WidgetsRoundedIcon />
              <Typography variant="caption" sx={{ fontWeight: 600 }}>
                从左边面板添加元素
              </Typography>
              <Typography variant="caption" sx={{ opacity: 0.7 }}>
                图片 / 音乐 / 计数牌 / 留言板
              </Typography>
            </Stack>
          </Box>
        ) : null}
        {items.map((item) => (
          <Box
            key={item.id}
            onPointerDown={(e) => onPointerDown(e, item)}
            onClick={() => onSelect(item.id)}
            sx={{
              position: "absolute",
              left: item.fill ? 0 : item.x,
              top: item.fill ? 0 : item.y,
              width: item.w,
              height: item.fill ? DECOR_CANVAS_HEIGHT : undefined,
              transform: `rotate(${item.rotate ?? 0}deg)`,
              cursor: "grab",
              borderRadius: "16px",
              outline: selectedId === item.id ? "2px solid" : "none",
              outlineColor: "primary.main",
              outlineOffset: 3,
              "&:hover": { outline: selectedId === item.id ? "2px solid" : "1px dashed", outlineColor: "primary.main" },
            }}
          >
            <DecorElementView item={item} ownerId={ownerId} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}
