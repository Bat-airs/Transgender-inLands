import { useId, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Dialog, { type DialogProps } from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import { AutoHeight } from "./AutoHeight";

export interface AdaptiveDialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  maxWidth?: DialogProps["maxWidth"];
  /** 处于提交/保存等阻塞状态时禁止 Escape、遮罩与关闭按钮关闭 */
  loading?: boolean;
  /** 若内容为表单，传入 onSubmit 将整个弹窗内容与操作栏包裹在同一 <form noValidate> 中 */
  onFormSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  /** 是否在 DialogContent 周围显示分割线，默认 true */
  dividers?: boolean;
  /** 是否允许点击遮罩触发关闭（仅在非 loading 时有效），默认 true */
  closeOnBackdrop?: boolean;
  /** DialogContent 自定义内边距 */
  contentPadding?: number;
  /** 点击弹窗时是否阻止事件冒泡（用于卡片内部触发的弹窗） */
  stopPropagation?: boolean;
}

/**
 * Cloudreve 规范的自适应 Dialog：
 * - 保留 MUI 9.2 默认 Fade 过渡（减少动态效果时生命周期时长归零）；
 * - 移动端自动切换 fullScreen，桌面端在 DialogContent 内接入 AutoHeight 实现内容驱动平滑伸缩；
 * - Title 与 Actions 固定在测量容器外部，确保滚动与键盘焦点始终稳定；
 * - loading 期间锁定遮罩/Escape/关闭按钮防止误关与重复提交。
 */
export function AdaptiveDialog({
  open,
  onClose,
  title,
  children,
  actions,
  maxWidth = "sm",
  loading = false,
  onFormSubmit,
  dividers = true,
  closeOnBackdrop = true,
  contentPadding,
  stopPropagation = false,
}: AdaptiveDialogProps) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const titleId = useId();

  const handleDialogClose: DialogProps["onClose"] = (_event, reason) => {
    if (loading) return;
    if (reason === "backdropClick" && !closeOnBackdrop) return;
    onClose();
  };

  const innerContent = (
    <>
      <DialogTitle
        id={titleId}
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1.5,
          pr: 1.5,
          flexShrink: 0,
        }}
      >
        <Box sx={{ minWidth: 0, flex: 1, display: "flex", alignItems: "center", gap: 1 }}>
          {title}
        </Box>
        <IconButton
          size="small"
          aria-label="关闭弹窗"
          disabled={loading}
          onClick={() => !loading && onClose()}
        >
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent
        dividers={dividers}
        sx={{
          ...(contentPadding !== undefined ? { p: contentPadding } : {}),
          overflowY: "auto",
        }}
      >
        <AutoHeight disabled={isMobile} reducedMotion={reducedMotion}>
          {children}
        </AutoHeight>
      </DialogContent>

      {actions && (
        <DialogActions
          sx={{
            px: 3,
            py: 2,
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 1,
            flexShrink: 0,
          }}
        >
          {actions}
        </DialogActions>
      )}
    </>
  );

  return (
    <Dialog
      open={open}
      onClose={handleDialogClose}
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
      fullScreen={isMobile}
      fullWidth
      maxWidth={maxWidth}
      aria-labelledby={titleId}
      transitionDuration={reducedMotion ? 0 : undefined}
      slotProps={{
        paper: {
          sx: {
            borderRadius: isMobile ? 0 : "12px",
          },
        },
      }}
    >
      {onFormSubmit ? (
        <Box
          component="form"
          noValidate
          onSubmit={onFormSubmit}
          sx={{
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            maxHeight: "100%",
            height: isMobile ? "100%" : "auto",
          }}
        >
          {innerContent}
        </Box>
      ) : (
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            maxHeight: "100%",
            height: isMobile ? "100%" : "auto",
          }}
        >
          {innerContent}
        </Box>
      )}
    </Dialog>
  );
}
