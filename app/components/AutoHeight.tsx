import { useEffect, useRef, useState, type ReactNode } from "react";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";

export interface AutoHeightProps {
  children: ReactNode;
  /** 当外层已是 fullScreen 固定高度等场景时可禁用高度测量动画 */
  disabled?: boolean;
  /** 可选覆盖外部减少动态效果偏好 */
  reducedMotion?: boolean;
}

/**
 * Cloudreve 规范的内容驱动自适应高度容器（dialog-auto-height.md）：
 * - 初始渲染为 "auto"，保持 SSR 与首次水合一致且不播放多余入场高度补间；
 * - 通过 ResizeObserver 监听内层自然高度节点的 clientHeight，将目标像素高度交给外层动画容器；
 * - 使用宿主主题的 transitions.duration.standard 与 transitions.easing.easeInOut；
 * - 高度为 0 时不隐藏子树（disableDisplayNone 语义），确保后续内容出现时可正常恢复测量；
 * - prefers-reduced-motion 生效时立即应用目标高度且时长为 0ms，同时持续保持测量。
 */
export function AutoHeight({
  children,
  disabled = false,
  reducedMotion: reducedMotionProp,
}: AutoHeightProps) {
  const theme = useTheme();
  const prefersReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const reducedMotion = reducedMotionProp ?? prefersReduced;

  const contentRef = useRef<HTMLDivElement | null>(null);
  const hasMeasuredRef = useRef(false);
  const [height, setHeight] = useState<number | "auto">("auto");
  const [animateTransition, setAnimateTransition] = useState(false);

  useEffect(() => {
    if (disabled) {
      hasMeasuredRef.current = false;
      setAnimateTransition(false);
      setHeight("auto");
      return;
    }

    const node = contentRef.current;
    if (!node) return;

    const updateHeight = () => {
      const next = node.clientHeight;
      setHeight((prev) => {
        if (prev === next) return prev;
        // 首次测量仅锁定基准高度，不触发无意义入场补间；后续变化启用过渡动画
        if (hasMeasuredRef.current) {
          setAnimateTransition(true);
        } else {
          hasMeasuredRef.current = true;
        }
        return next;
      });
    };

    updateHeight();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      updateHeight();
    });
    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [disabled]);

  if (disabled) {
    return <Box>{children}</Box>;
  }

  const durationMs = reducedMotion || !animateTransition ? 0 : theme.transitions.duration.standard;
  const easing = theme.transitions.easing.easeInOut;

  return (
    <Box
      sx={{
        height: typeof height === "number" ? `${height}px` : "auto",
        overflow: "hidden",
        transition:
          durationMs > 0 ? `height ${durationMs}ms ${easing}` : "none",
      }}
    >
      <Box
        ref={contentRef}
        sx={{
          // 防止子元素外边距穿透导致测量高度跳变
          display: "flow-root",
        }}
      >
        {children}
      </Box>
    </Box>
  );
}
