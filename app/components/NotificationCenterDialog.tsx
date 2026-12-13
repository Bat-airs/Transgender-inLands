import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useSnackbar } from "notistack";
import Avatar from "@mui/material/Avatar";
import Badge from "@mui/material/Badge";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import NotificationsOutlinedIcon from "@mui/icons-material/NotificationsOutlined";
import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import NotificationsNoneOutlinedIcon from "@mui/icons-material/NotificationsNoneOutlined";
import DoneAllRoundedIcon from "@mui/icons-material/DoneAllRounded";
import DoneRoundedIcon from "@mui/icons-material/DoneRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import AlternateEmailRoundedIcon from "@mui/icons-material/AlternateEmailRounded";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import PersonAddAlt1RoundedIcon from "@mui/icons-material/PersonAddAlt1Rounded";
import SupportAgentRoundedIcon from "@mui/icons-material/SupportAgentRounded";
import VerifiedUserOutlinedIcon from "@mui/icons-material/VerifiedUserOutlined";
import CampaignOutlinedIcon from "@mui/icons-material/CampaignOutlined";
import { backendRequest } from "~/lib/client/api";
import { useAppSession, useRefreshAppSession } from "~/lib/client/session-context";
import { subscribeBackendSSE, type SSEConnectionState } from "~/lib/client/sse";
import { AdaptiveDialog } from "./AdaptiveDialog";

export type NotificationCategory = "interaction" | "social" | "system";
export type NotificationFilterTab = "all" | "unread" | NotificationCategory;

export interface NotificationItem {
  noti_id: string;
  user_id: string;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_avatar: string | null;
  category: NotificationCategory | string;
  event_type: string;
  title: string;
  body: string;
  link: string;
  target_type: string;
  target_id: string;
  is_read: boolean;
  read_at: number | null;
  created_at: number;
}

interface NotificationListResponse {
  items: NotificationItem[];
  unread_count: number;
  total_count: number;
}

const CATEGORY_LABEL: Record<string, string> = {
  interaction: "互动",
  social: "社交",
  system: "系统",
};

function formatRelativeTime(unixSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  const d = new Date(unixSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderEventIcon(eventType: string, category: string) {
  switch (eventType) {
    case "post_like":
    case "comment_like":
      return <FavoriteRoundedIcon fontSize="small" color="error" />;
    case "mention":
      return <AlternateEmailRoundedIcon fontSize="small" color="primary" />;
    case "post_comment":
    case "comment_reply":
      return <ChatBubbleOutlineRoundedIcon fontSize="small" color="primary" />;
    case "friend_request":
      return <PersonAddAlt1RoundedIcon fontSize="small" color="secondary" />;
    case "ticket_reply":
      return <SupportAgentRoundedIcon fontSize="small" color="info" />;
    case "gate_passed":
    case "role_updated":
      return <VerifiedUserOutlinedIcon fontSize="small" color="success" />;
    default:
      if (category === "social") {
        return <PersonAddAlt1RoundedIcon fontSize="small" color="secondary" />;
      }
      if (category === "interaction") {
        return <ChatBubbleOutlineRoundedIcon fontSize="small" color="primary" />;
      }
      return <CampaignOutlinedIcon fontSize="small" color="warning" />;
  }
}

interface NotificationRowProps {
  item: NotificationItem;
  onSelect: (item: NotificationItem) => void;
  onMarkRead: (notiId: string) => void;
  onDelete: (notiId: string) => void;
}

const NotificationRow = memo(function NotificationRow({
  item,
  onSelect,
  onMarkRead,
  onDelete,
}: NotificationRowProps) {
  const categoryLabel = CATEGORY_LABEL[item.category] ?? "通知";

  return (
    <Box
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(item);
        }
      }}
      sx={(theme) => ({
        display: "flex",
        alignItems: "flex-start",
        gap: 1.5,
        px: 2.5,
        py: 1.75,
        cursor: item.link ? "pointer" : "default",
        bgcolor: item.is_read
          ? "transparent"
          : alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.12 : 0.06),
        transition: theme.transitions.create("background-color", {
          duration: theme.transitions.duration.shortest,
        }),
        "&:hover": {
          bgcolor: item.is_read
            ? "action.hover"
            : alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.18 : 0.1),
        },
        "&:focus-visible": {
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: "-2px",
        },
      })}
    >
      <Avatar
        src={item.actor_avatar ?? undefined}
        alt={item.actor_name ?? categoryLabel}
        sx={(theme) => ({
          width: 38,
          height: 38,
          mt: 0.25,
          flexShrink: 0,
          bgcolor: item.actor_avatar
            ? undefined
            : alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.18 : 0.1),
        })}
      >
        {item.actor_avatar ? null : renderEventIcon(item.event_type, item.category)}
      </Avatar>

      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.35 }}>
          {!item.is_read && (
            <Box
              component="span"
              aria-label="未读"
              sx={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                bgcolor: "primary.main",
                flexShrink: 0,
              }}
            />
          )}
          <Typography
            variant="body2"
            sx={{
              fontWeight: item.is_read ? 500 : 700,
              lineHeight: 1.4,
              wordBreak: "break-word",
            }}
          >
            {item.title}
          </Typography>
          <Chip
            size="small"
            variant="outlined"
            label={categoryLabel}
            sx={{ height: 19, fontSize: "0.68rem", "& .MuiChip-label": { px: 0.75 } }}
          />
        </Stack>

        {item.body && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              lineHeight: 1.5,
              wordBreak: "break-word",
            }}
          >
            {item.body}
          </Typography>
        )}

        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: "block", mt: 0.5, opacity: 0.85 }}
        >
          {formatRelativeTime(item.created_at)}
          {item.link ? " · 点击查看详情" : ""}
        </Typography>
      </Box>

      <Stack
        direction="row"
        spacing={0.25}
        sx={{ flexShrink: 0, alignSelf: "center" }}
        onClick={(e) => e.stopPropagation()}
      >
        {!item.is_read && (
          <Tooltip title="标为已读">
            <IconButton
              size="small"
              aria-label="标为已读"
              onClick={() => onMarkRead(item.noti_id)}
            >
              <DoneRoundedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        <Tooltip title="删除通知">
          <IconButton
            size="small"
            aria-label="删除通知"
            onClick={() => onDelete(item.noti_id)}
          >
            <DeleteOutlineRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
    </Box>
  );
});

interface NotificationCenterDialogProps {
  open: boolean;
  onClose: () => void;
  items: NotificationItem[];
  unreadCount: number;
  loading: boolean;
  busy: boolean;
  tab: NotificationFilterTab;
  sseState: SSEConnectionState;
  onTabChange: (next: NotificationFilterTab) => void;
  onRefresh: () => void;
  onSelect: (item: NotificationItem) => void;
  onMarkRead: (notiId: string) => void;
  onMarkAllRead: () => void;
  onDelete: (notiId: string) => void;
  onClearRead: () => void;
}

const NotificationCenterDialog = memo(function NotificationCenterDialog({
  open,
  onClose,
  items,
  unreadCount,
  loading,
  busy,
  tab,
  sseState,
  onTabChange,
  onRefresh,
  onSelect,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onClearRead,
}: NotificationCenterDialogProps) {
  const filteredItems = useMemo(() => {
    if (tab === "all") return items;
    if (tab === "unread") return items.filter((it) => !it.is_read);
    return items.filter((it) => it.category === tab);
  }, [items, tab]);

  const readCount = useMemo(
    () => items.reduce((acc, it) => acc + (it.is_read ? 1 : 0), 0),
    [items],
  );

  return (
    <AdaptiveDialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      contentPadding={0}
      title={
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", width: "100%", pr: 1 }}>
          <NotificationsOutlinedIcon fontSize="small" color="primary" />
          <Typography variant="h6" component="span" sx={{ fontWeight: 700, fontSize: "1.05rem" }}>
            通知中心
          </Typography>
          {unreadCount > 0 && (
            <Chip
              size="small"
              color="primary"
              label={`${unreadCount} 未读`}
              sx={{ height: 22, fontSize: "0.72rem", fontWeight: 600 }}
            />
          )}
          <Tooltip
            title={
              sseState === "connected"
                ? "实时推送已连接"
                : sseState === "connecting"
                  ? "正在连接实时推送..."
                  : "实时推送重连中..."
            }
          >
            <Box
              component="span"
              sx={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                bgcolor:
                  sseState === "connected"
                    ? "success.main"
                    : sseState === "connecting"
                      ? "warning.main"
                      : "text.disabled",
                flexShrink: 0,
              }}
            />
          </Tooltip>
          <Box sx={{ flex: 1 }} />
          <Tooltip title="刷新通知">
            <span>
              <IconButton size="small" aria-label="刷新通知" disabled={loading} onClick={onRefresh}>
                <RefreshRoundedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      }
      actions={
        <>
          <Button
            size="small"
            color="inherit"
            disabled={busy || readCount === 0}
            onClick={onClearRead}
          >
            清理已读
          </Button>
          <Stack direction="row" spacing={1}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<DoneAllRoundedIcon fontSize="small" />}
              disabled={busy || unreadCount === 0}
              onClick={onMarkAllRead}
            >
              全部已读
            </Button>
            <Button size="small" variant="contained" onClick={onClose}>
              关闭
            </Button>
          </Stack>
        </>
      }
    >
      <Box sx={{ borderBottom: 1, borderColor: "divider", px: 1.5 }}>
        <Tabs
          value={tab}
          onChange={(_e, val) => onTabChange(val as NotificationFilterTab)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{
            minHeight: 42,
            "& .MuiTab-root": { minHeight: 42, py: 1, px: 1.5, fontSize: "0.84rem" },
          }}
        >
          <Tab value="all" label="全部" />
          <Tab value="unread" label={unreadCount > 0 ? `未读 (${unreadCount})` : "未读"} />
          <Tab value="interaction" label="互动" />
          <Tab value="social" label="社交" />
          <Tab value="system" label="系统" />
        </Tabs>
      </Box>

      <Box sx={{ maxHeight: { xs: "none", sm: 460 }, overflowY: "auto" }}>
        {loading && items.length === 0 ? (
          <Stack divider={<Divider flexItem />} sx={{ py: 0.5 }}>
            {Array.from({ length: 4 }).map((_, idx) => (
              <Stack key={idx} direction="row" spacing={1.5} sx={{ px: 2.5, py: 1.75 }}>
                <Skeleton variant="circular" width={38} height={38} />
                <Box sx={{ flex: 1 }}>
                  <Skeleton width="55%" height={20} />
                  <Skeleton width="88%" height={18} sx={{ mt: 0.5 }} />
                  <Skeleton width="30%" height={14} sx={{ mt: 0.5 }} />
                </Box>
              </Stack>
            ))}
          </Stack>
        ) : filteredItems.length === 0 ? (
          <Stack
            spacing={1}
            sx={{
              alignItems: "center",
              justifyContent: "center",
              py: 7,
              px: 3,
              textAlign: "center",
            }}
          >
            <NotificationsNoneOutlinedIcon sx={{ fontSize: 42, color: "text.disabled" }} />
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
              {tab === "unread" ? "当前没有未读通知" : "暂时还没有通知"}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 320 }}>
              {tab === "unread"
                ? "所有消息都已查收完毕，有新互动或系统提醒时会第一时间在这里亮起。"
                : "当有人点赞/评论你的帖子、向你发送好友申请，或工单与权限有变动时，通知会实时送达这里。"}
            </Typography>
          </Stack>
        ) : (
          <Stack divider={<Divider flexItem />}>
            {filteredItems.map((item) => (
              <NotificationRow
                key={item.noti_id}
                item={item}
                onSelect={onSelect}
                onMarkRead={onMarkRead}
                onDelete={onDelete}
              />
            ))}
          </Stack>
        )}
      </Box>
    </AdaptiveDialog>
  );
});

interface NotificationBellButtonProps {
  userId: string;
}

/**
 * 独立 memo 化的 AppBar 通知铃铛与 Dialog 容器：
 * 将实时 SSE 状态、未读数与通知列表完全隔离在组件内部，
 * 收到新通知或开关 Dialog 时不会引发 WorkspaceShell 与主页面重渲染。
 */
export const NotificationBellButton = memo(function NotificationBellButton({
  userId,
}: NotificationBellButtonProps) {
  const navigate = useNavigate();
  const { enqueueSnackbar } = useSnackbar();
  const appSession = useAppSession();
  const refreshAppSession = useRefreshAppSession();
  const currentSessionIdRef = useRef<string | null>(appSession?.session_id ?? null);
  currentSessionIdRef.current = appSession?.session_id ?? null;

  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<NotificationFilterTab>("all");
  const [sseState, setSseState] = useState<SSEConnectionState>("connecting");

  const openRef = useRef(open);
  openRef.current = open;

  const fetchNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const data = await backendRequest<NotificationListResponse>("notifications?limit=60");
      setItems(data.items ?? []);
      setUnreadCount(typeof data.unread_count === "number" ? data.unread_count : 0);
    } catch {
      // 静默忽略网络抖动，保留已有列表
    } finally {
      setLoading(false);
    }
  }, []);

  // 登录后建立用户级通知 SSE 长连接，实时同步未读徽标与多标签页状态
  useEffect(() => {
    if (!userId) return;
    setItems([]);
    setUnreadCount(0);

    const unsubscribe = subscribeBackendSSE("notifications/events", {
      onStateChange: setSseState,
      onEvent: (event, raw) => {
        try {
          const payload = JSON.parse(raw) as Record<string, unknown>;
          if (event === "ready") {
            if (typeof payload.unread_count === "number") {
              setUnreadCount(payload.unread_count);
            }
          } else if (event === "notification.new") {
            if (typeof payload.unread_count === "number") {
              setUnreadCount(payload.unread_count);
            }
            const noti = payload.notification as NotificationItem | undefined;
            if (noti?.noti_id) {
              setItems((prev) => {
                if (prev.some((x) => x.noti_id === noti.noti_id)) return prev;
                return [noti, ...prev].slice(0, 100);
              });
              if (!openRef.current) {
                enqueueSnackbar(noti.title, { variant: "info" });
              }
            }
          } else if (event === "notification.sync") {
            if (typeof payload.unread_count === "number") {
              setUnreadCount(payload.unread_count);
            }
            if (payload.read_all === true) {
              setItems((prev) =>
                prev.map((x) => (x.is_read ? x : { ...x, is_read: true, read_at: Math.floor(Date.now() / 1000) })),
              );
            } else if (typeof payload.read_noti_id === "string") {
              const rid = payload.read_noti_id;
              setItems((prev) =>
                prev.map((x) => (x.noti_id === rid ? { ...x, is_read: true } : x)),
              );
            } else if (typeof payload.deleted_noti_id === "string") {
              const did = payload.deleted_noti_id;
              setItems((prev) => prev.filter((x) => x.noti_id !== did));
            }
          } else if (event === "session.revoked") {
            const revokedIds = Array.isArray(payload.session_ids)
              ? payload.session_ids.filter((x): x is string => typeof x === "string")
              : [];
            const activeSid = currentSessionIdRef.current;
            if (activeSid && revokedIds.includes(activeSid)) {
              const reason = typeof payload.reason === "string" ? payload.reason : "";
              void refreshAppSession().then((next) => {
                if (!next) {
                  if (reason === "account_banned") {
                    window.location.replace("/login");
                    return;
                  }
                  enqueueSnackbar(
                    reason === "backchannel_logout"
                      ? "您的登录会话已被身份提供方注销，请重新登录"
                      : "当前登录会话已被注销，请重新登录",
                    { variant: "warning" },
                  );
                }
              });
            }
          }
        } catch {
          // ignore malformed SSE JSON
        }
      },
    });

    return () => {
      unsubscribe();
    };
  }, [enqueueSnackbar, refreshAppSession, userId]);

  const handleOpen = useCallback(() => {
    setHasOpened(true);
    setOpen(true);
    void fetchNotifications();
  }, [fetchNotifications]);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);

  const handleMarkRead = useCallback(async (notiId: string) => {
    setItems((prev) => prev.map((x) => (x.noti_id === notiId ? { ...x, is_read: true } : x)));
    setUnreadCount((c) => Math.max(0, c - 1));
    try {
      const res = await backendRequest<{ unread_count: number }>(`notifications/${notiId}/read`, {
        method: "POST",
      });
      if (typeof res.unread_count === "number") {
        setUnreadCount(res.unread_count);
      }
    } catch {
      void fetchNotifications();
    }
  }, [fetchNotifications]);

  const handleSelect = useCallback(
    (item: NotificationItem) => {
      if (!item.is_read) {
        void handleMarkRead(item.noti_id);
      }
      if (item.link && item.link.startsWith("/") && !item.link.startsWith("//")) {
        setOpen(false);
        navigate(item.link);
      }
    },
    [handleMarkRead, navigate],
  );

  const handleMarkAllRead = useCallback(async () => {
    setBusy(true);
    try {
      await backendRequest("notifications/read-all", { method: "POST" });
      setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
      setUnreadCount(0);
      enqueueSnackbar("已全部标为已读", { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "操作失败", { variant: "error" });
    } finally {
      setBusy(false);
    }
  }, [enqueueSnackbar]);

  const handleDelete = useCallback(
    async (notiId: string) => {
      const target = items.find((x) => x.noti_id === notiId);
      setItems((prev) => prev.filter((x) => x.noti_id !== notiId));
      if (target && !target.is_read) {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
      try {
        const res = await backendRequest<{ unread_count: number }>(`notifications/${notiId}`, {
          method: "DELETE",
        });
        if (typeof res.unread_count === "number") {
          setUnreadCount(res.unread_count);
        }
      } catch (err) {
        enqueueSnackbar(err instanceof Error ? err.message : "删除失败", { variant: "error" });
        void fetchNotifications();
      }
    },
    [enqueueSnackbar, fetchNotifications, items],
  );

  const handleClearRead = useCallback(async () => {
    setBusy(true);
    try {
      const res = await backendRequest<{ deleted_count: number; unread_count: number }>(
        "notifications/read",
        { method: "DELETE" },
      );
      setItems((prev) => prev.filter((x) => !x.is_read));
      if (typeof res.unread_count === "number") {
        setUnreadCount(res.unread_count);
      }
      enqueueSnackbar(`已清理 ${res.deleted_count ?? 0} 条已读通知`, { variant: "info" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "清理失败", { variant: "error" });
    } finally {
      setBusy(false);
    }
  }, [enqueueSnackbar]);

  return (
    <>
      <Tooltip title={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : "通知中心"}>
        <IconButton
          aria-label={unreadCount > 0 ? `打开通知中心，${unreadCount} 条未读` : "打开通知中心"}
          aria-haspopup="dialog"
          aria-expanded={open ? "true" : undefined}
          onClick={handleOpen}
        >
          <Badge
            badgeContent={unreadCount}
            max={99}
            color="error"
            overlap="circular"
            sx={{
              "& .MuiBadge-badge": {
                fontSize: "0.66rem",
                minWidth: 17,
                height: 17,
                px: 0.4,
              },
            }}
          >
            {unreadCount > 0 ? (
              <NotificationsActiveOutlinedIcon fontSize="small" />
            ) : (
              <NotificationsOutlinedIcon fontSize="small" />
            )}
          </Badge>
        </IconButton>
      </Tooltip>

      {hasOpened && (
        <NotificationCenterDialog
          open={open}
          onClose={handleClose}
          items={items}
          unreadCount={unreadCount}
          loading={loading}
          busy={busy}
          tab={tab}
          sseState={sseState}
          onTabChange={setTab}
          onRefresh={fetchNotifications}
          onSelect={handleSelect}
          onMarkRead={handleMarkRead}
          onMarkAllRead={handleMarkAllRead}
          onDelete={handleDelete}
          onClearRead={handleClearRead}
        />
      )}
    </>
  );
});
