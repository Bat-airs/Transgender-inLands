import { useState } from "react";
import { useSnackbar } from "notistack";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import FormControl from "@mui/material/FormControl";
import IconButton from "@mui/material/IconButton";
import InputLabel from "@mui/material/InputLabel";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import SentimentDissatisfiedOutlinedIcon from "@mui/icons-material/SentimentDissatisfiedOutlined";
import OutlinedFlagRoundedIcon from "@mui/icons-material/OutlinedFlagRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import { ApiClientError, backendRequest } from "~/lib/client/api";
import { AdaptiveDialog } from "./AdaptiveDialog";

export const REPORT_REASONS = [
  { value: "spam", label: "垃圾广告或刷屏" },
  { value: "harassment", label: "骚扰、人身攻击或仇恨言论" },
  { value: "scam", label: "诈骗、引流或可疑交易" },
  { value: "rules", label: "违反社区规范或隐私泄露" },
  { value: "other", label: "其他原因" },
] as const;

export interface PostMenuAndReportProps {
  targetType: "post" | "comment";
  targetId: string;
  isAuthor: boolean;
  isSignedIn: boolean;
  onNotInterested?: (postId: string) => void;
  onDelete?: () => Promise<void> | void;
}

export function PostMenuAndReport({
  targetType,
  targetId,
  isAuthor,
  isSignedIn,
  onNotInterested,
  onDelete,
}: PostMenuAndReportProps) {
  const { enqueueSnackbar, closeSnackbar } = useSnackbar();
  const theme = useTheme();

  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState<string>("spam");
  const [detail, setDetail] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const menuOpen = Boolean(anchorEl);

  const handleOpenMenu = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    setAnchorEl(e.currentTarget);
  };

  const handleCloseMenu = () => {
    setAnchorEl(null);
  };

  const handleNotInterested = async () => {
    handleCloseMenu();
    if (!isSignedIn) {
      enqueueSnackbar("请先登录后操作", { variant: "warning" });
      return;
    }
    try {
      await backendRequest(`posts/${targetId}/not-interested`, { method: "POST" });
      onNotInterested?.(targetId);
      const snackKey = enqueueSnackbar("已标记对此帖子不感兴趣，将为你减少展示", {
        variant: "info",
        action: (
          <Button
            size="small"
            color="inherit"
            onClick={async () => {
              closeSnackbar(snackKey);
              try {
                await backendRequest(`posts/${targetId}/not-interested`, {
                  method: "DELETE",
                });
                enqueueSnackbar("已撤销不感兴趣标记", { variant: "success" });
                onNotInterested?.("");
              } catch {
                // ignore
              }
            }}
          >
            撤销
          </Button>
        ),
      });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "操作失败", {
        variant: "error",
      });
    }
  };

  const handleOpenReport = () => {
    handleCloseMenu();
    if (!isSignedIn) {
      enqueueSnackbar("请先登录后再举报", { variant: "warning" });
      return;
    }
    setFieldErrors({});
    setReason("spam");
    setDetail("");
    setReportOpen(true);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFieldErrors({});
    try {
      await backendRequest("reports", {
        method: "POST",
        body: {
          target_type: targetType,
          target_id: targetId,
          reason,
          detail: detail.trim(),
        },
      });
      setReportOpen(false);
      enqueueSnackbar("举报已提交，感谢你维护群岛社区氛围", { variant: "success" });
    } catch (err) {
      if (err instanceof ApiClientError && err.fieldErrors.length > 0) {
        const next: Record<string, string> = {};
        for (const fe of err.fieldErrors) next[fe.field] = fe.message;
        setFieldErrors(next);
      }
      enqueueSnackbar(err instanceof Error ? err.message : "举报提交失败", {
        variant: "error",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClick = async () => {
    handleCloseMenu();
    await onDelete?.();
  };

  return (
    <>
      <IconButton
        size="small"
        aria-label={targetType === "post" ? "更多帖子操作" : "更多评论操作"}
        onClick={handleOpenMenu}
        sx={{
          color: "text.secondary",
          "&:hover": { color: "primary.main", bgcolor: "action.hover" },
        }}
      >
        <MoreHorizRoundedIcon fontSize="small" />
      </IconButton>

      <Menu
        anchorEl={anchorEl}
        open={menuOpen}
        onClose={handleCloseMenu}
        onClick={(e) => e.stopPropagation()}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            sx: {
              minWidth: 210,
              borderRadius: "12px",
              boxShadow: theme.shadows[6],
              mt: 0.5,
            },
          },
        }}
      >
        {targetType === "post" && (
          <MenuItem onClick={handleNotInterested} sx={{ py: 1.1 }}>
            <ListItemIcon>
              <SentimentDissatisfiedOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText
              primary="对此帖子不感兴趣"
              slotProps={{ primary: { variant: "body2", sx: { fontWeight: 500 } } }}
            />
          </MenuItem>
        )}
        <MenuItem onClick={handleOpenReport} sx={{ py: 1.1 }}>
          <ListItemIcon>
            <OutlinedFlagRoundedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary={targetType === "post" ? "举报帖子" : "举报评论"}
            slotProps={{ primary: { variant: "body2", sx: { fontWeight: 500 } } }}
          />
        </MenuItem>
        {isAuthor && onDelete && (
          <Box>
            <Divider sx={{ my: 0.5 }} />
            <MenuItem
              onClick={handleDeleteClick}
              sx={{ py: 1.1, color: "error.main" }}
            >
              <ListItemIcon sx={{ color: "error.main" }}>
                <DeleteOutlineRoundedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={targetType === "post" ? "删除帖子" : "删除评论"}
                slotProps={{ primary: { variant: "body2", sx: { fontWeight: 600 } } }}
              />
            </MenuItem>
          </Box>
        )}
      </Menu>

      <AdaptiveDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={targetType === "post" ? "举报帖子" : "举报评论"}
        maxWidth="xs"
        loading={submitting}
        stopPropagation
        onFormSubmit={handleSubmitReport}
        actions={
          <>
            <Box />
            <Stack direction="row" spacing={1}>
              <Button onClick={() => setReportOpen(false)} disabled={submitting}>
                取消
              </Button>
              <Button type="submit" variant="contained" color="error" disabled={submitting}>
                {submitting ? "提交中..." : "提交举报"}
              </Button>
            </Stack>
          </>
        }
      >
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            请选择最符合的举报原因，我们会尽快核实处理。
          </Typography>
          <FormControl size="small" fullWidth error={Boolean(fieldErrors.reason)}>
            <InputLabel>举报原因</InputLabel>
            <Select
              label="举报原因"
              value={reason}
              onChange={(e) => {
                setReason(String(e.target.value));
                if (fieldErrors.reason) setFieldErrors((p) => ({ ...p, reason: "" }));
              }}
            >
              {REPORT_REASONS.map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>
                  {opt.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <TextField
            label="补充说明（可选）"
            multiline
            minRows={3}
            value={detail}
            onChange={(e) => {
              setDetail(e.target.value);
              if (fieldErrors.detail) setFieldErrors((p) => ({ ...p, detail: "" }));
            }}
            error={Boolean(fieldErrors.detail)}
            helperText={fieldErrors.detail || `${detail.length} / 500`}
            fullWidth
          />
        </Stack>
      </AdaptiveDialog>
    </>
  );
}
