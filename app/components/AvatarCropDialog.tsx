import { useCallback, useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Slider from "@mui/material/Slider";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import { AdaptiveDialog } from "./AdaptiveDialog";

export interface AvatarCropDialogProps {
  open: boolean;
  file: File | null;
  onClose: () => void;
  /** 用户点「重新选择」：由父组件重新触发文件选择 */
  onReselect: () => void;
  /** 裁切完成，返回 256×256 PNG Blob */
  onCropped: (blob: Blob) => void;
}

const VIEW = 248; // 裁切视窗边长（px）
const OUT = 256; // 输出头像边长（px）
const PREVIEW = 120; // 圆形预览直径（px）
const MIN_SCALE = 1;
const MAX_SCALE = 3;

function clampOffset(x: number, y: number, dw: number, dh: number) {
  const maxX = Math.max(0, (dw - VIEW) / 2);
  const maxY = Math.max(0, (dh - VIEW) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, x)),
    y: Math.min(maxY, Math.max(-maxY, y)),
  };
}

export function AvatarCropDialog({
  open,
  file,
  onClose,
  onReselect,
  onCropped,
}: AvatarCropDialogProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(MIN_SCALE);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragActive, setDragActive] = useState(false);

  // 文件变化时重新加载图片并复位视图
  useEffect(() => {
    if (!open || !file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setImageUrl(url);
      setScale(MIN_SCALE);
      setPos({ x: 0, y: 0 });
    };
    img.onerror = () => {
      imgRef.current = null;
      setImageUrl(null);
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
      imgRef.current = null;
      setImageUrl(null);
    };
  }, [file, open]);

  const dims = (() => {
    const img = imgRef.current;
    if (!img) return { dw: 0, dh: 0, base: 1 };
    const base = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
    return {
      dw: img.naturalWidth * base * scale,
      dh: img.naturalHeight * base * scale,
      base,
    };
  })();

  const applyClamp = useCallback((next: { x: number; y: number }, s: number) => {
    const img = imgRef.current;
    if (!img) return next;
    const base = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
    return clampOffset(next.x, next.y, img.naturalWidth * base * s, img.naturalHeight * base * s);
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!imageUrl) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y };
      setDragActive(true);
    },
    [imageUrl, pos.x, pos.y],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      setPos(
        applyClamp(
          { x: drag.x + (e.clientX - drag.px), y: drag.y + (e.clientY - drag.py) },
          scale,
        ),
      );
    },
    [applyClamp, scale],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setDragActive(false);
  }, []);

  const handleScale = useCallback(
    (_: Event, value: number | number[]) => {
      const next = Array.isArray(value) ? value[0] : value;
      setScale(next);
      setPos((prev) => applyClamp(prev, next));
    },
    [applyClamp],
  );

  const handleConfirm = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    const base = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
    const s = base * scale;
    const dw = img.naturalWidth * s;
    const dh = img.naturalHeight * s;
    const left = VIEW / 2 - dw / 2 + pos.x;
    const top = VIEW / 2 - dh / 2 + pos.y;
    const sw = VIEW / s;

    const canvas = document.createElement("canvas");
    canvas.width = OUT;
    canvas.height = OUT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, -left / s, -top / s, sw, sw, 0, 0, OUT, OUT);
    canvas.toBlob(
      (blob) => {
        if (blob) onCropped(blob);
      },
      "image/png",
      0.92,
    );
  }, [onCropped, pos.x, pos.y, scale]);

  const ratio = PREVIEW / VIEW;
  const imgStyle = {
    position: "absolute" as const,
    left: "50%",
    top: "50%",
    width: dims.dw,
    height: dims.dh,
    transform: `translate(-50%, -50%) translate(${pos.x}px, ${pos.y}px)`,
    maxWidth: "none",
    userSelect: "none" as const,
    pointerEvents: "none" as const,
  };

  return (
    <AdaptiveDialog
      open={open}
      onClose={onClose}
      title="修改头像"
      maxWidth="sm"
      actions={
        <>
          <Button
            size="small"
            startIcon={<RefreshRoundedIcon />}
            onClick={onReselect}
            disabled={!imageUrl}
          >
            重新选择
          </Button>
          <Stack direction="row" spacing={1}>
            <Button size="small" onClick={onClose}>
              取消
            </Button>
            <Button
              size="small"
              variant="contained"
              onClick={handleConfirm}
              disabled={!imageUrl}
            >
              确认使用
            </Button>
          </Stack>
        </>
      }
    >
      <Stack spacing={2.5} sx={{ py: 1 }}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={3}
          sx={{ alignItems: "center", justifyContent: "center" }}
        >
          <Box
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            sx={{
              position: "relative",
              width: VIEW,
              height: VIEW,
              flexShrink: 0,
              overflow: "hidden",
              borderRadius: 1.5,
              bgcolor: "#000",
              touchAction: "none",
              cursor: dragActive ? "grabbing" : "grab",
              border: "1px solid",
              borderColor: "divider",
            }}
          >
            {imageUrl && <img src={imageUrl} alt="待裁切头像" draggable={false} style={imgStyle} />}
            {/* 三分线参考 */}
            <Box
              sx={{
                position: "absolute",
                inset: 0,
                pointerEvents: "none",
                backgroundImage: `linear-gradient(to right, rgba(255,255,255,.28) 1px, transparent 1px),
                  linear-gradient(to bottom, rgba(255,255,255,.28) 1px, transparent 1px)`,
                backgroundSize: "33.333% 33.333%",
                backgroundPosition: "-1px -1px",
                boxShadow: "inset 0 0 0 1px rgba(255,255,255,.35)",
              }}
            />
          </Box>

          <Stack spacing={1} sx={{ alignItems: "center", flexShrink: 0 }}>
            <Box
              sx={{
                width: PREVIEW,
                height: PREVIEW,
                borderRadius: "50%",
                overflow: "hidden",
                position: "relative",
                bgcolor: "#000",
                border: "1px solid",
                borderColor: "divider",
              }}
            >
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt="头像预览"
                  draggable={false}
                  style={{
                    ...imgStyle,
                    width: dims.dw * ratio,
                    height: dims.dh * ratio,
                    transform: `translate(-50%, -50%) translate(${pos.x * ratio}px, ${pos.y * ratio}px)`,
                  }}
                />
              )}
            </Box>
            <Typography variant="body2" color="text.secondary">
              预览头像
            </Typography>
          </Stack>
        </Stack>

        <Stack direction="row" spacing={2} sx={{ alignItems: "center", px: 0.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
            缩放
          </Typography>
          <Slider
            min={MIN_SCALE}
            max={MAX_SCALE}
            step={0.01}
            value={scale}
            onChange={handleScale}
            aria-label="头像缩放"
            disabled={!imageUrl}
          />
        </Stack>

        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
          请选择图片上传：建议 180×180 像素，支持 JPG / PNG / WebP，图片需小于 5MB。拖动图片可调整位置，滑块可缩放。
        </Typography>
      </Stack>
    </AdaptiveDialog>
  );
}
