import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  redirect,
  useLoaderData,
  useSearchParams,
  type LoaderFunctionArgs,
} from "react-router";
import { useSnackbar } from "notistack";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItemAvatar from "@mui/material/ListItemAvatar";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import SendRoundedIcon from "@mui/icons-material/SendRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import PersonOutlineRoundedIcon from "@mui/icons-material/PersonOutlineRounded";
import SupportAgentRoundedIcon from "@mui/icons-material/SupportAgentRounded";
import CheckCircleOutlineRoundedIcon from "@mui/icons-material/CheckCircleOutlineRounded";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import UnarchiveOutlinedIcon from "@mui/icons-material/UnarchiveOutlined";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import MoreVertRoundedIcon from "@mui/icons-material/MoreVertRounded";
import { alpha } from "@mui/material/styles";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { subscribeBackendSSE } from "~/lib/client/sse";
import { formatChatTimestamp, formatRelativeTime } from "~/lib/posts-shared";
import { AdaptiveDialog } from "~/components/AdaptiveDialog";
import { CircularLoader } from "~/components/CircularLoader";
import { GateRequiredView } from "~/components/GateRequiredView";

interface PeerSummary {
  user_id: string;
  display_name: string | null;
  avatar: string | null;
}

interface LastMessageSummary {
  body: string;
  created_at: number;
}

interface TicketSummary {
  ticket_id: string;
  status: "open" | "closed" | string;
  owner_user_id: string;
  owner_name: string | null;
}

interface ConversationItem {
  conv_id: string;
  kind: "dm" | "group" | "ticket";
  title: string;
  role: string;
  archived?: boolean;
  archived_at?: number | null;
  updated_at: number;
  peer: PeerSummary | null;
  ticket?: TicketSummary | null;
  last_message: LastMessageSummary | null;
}

interface ChatMessageItem {
  msg_id: string;
  conv_id: string;
  sender_user_id: string;
  sender_name: string | null;
  sender_avatar: string | null;
  sender_is_support?: boolean;
  body: string;
  created_at: number;
  is_mine: boolean;
}

interface SSEMessagePayload {
  msg_id: string;
  conv_id: string;
  sender_user_id: string;
  sender_name: string | null;
  sender_avatar: string | null;
  sender_is_support?: boolean;
  body: string;
  created_at: number;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/chat");
  const canNormalChat = hasPermission(session, RBAC_PERMS.CHAT_USE);

  const url = new URL(request.url);
  const requestedConv = url.searchParams.get("conv")?.trim() ?? "";

  const data = await backendServerGet<{ conversations: ConversationItem[] }>(
    "chat/conversations",
    session.accessToken,
  ).catch(() => ({ conversations: [] as ConversationItem[] }));

  const conversations = data.conversations ?? [];
  if (!canNormalChat && conversations.length === 0) {
    return {
      gateLocked: true,
      ticketOnlyMode: true,
      conversations: [] as ConversationItem[],
      initialConvId: "",
      initialMessages: [] as ChatMessageItem[],
      serverNow: Math.floor(Date.now() / 1000),
    };
  }
  const validRequested =
    requestedConv && isProjectIdentifier(requestedConv, "conv")
      ? requestedConv
      : "";
  const firstUnarchived = conversations.find((c) => !c.archived);
  const activeConvId =
    (validRequested && conversations.some((c) => c.conv_id === validRequested)
      ? validRequested
      : (firstUnarchived ?? conversations[0])?.conv_id) ?? "";

  let initialMessages: ChatMessageItem[] = [];
  if (activeConvId) {
    const msgData = await backendServerGet<{ messages: ChatMessageItem[] }>(
      `chat/conversations/${activeConvId}/messages`,
      session.accessToken,
    ).catch(() => ({ messages: [] as ChatMessageItem[] }));
    initialMessages = msgData.messages ?? [];
  }

  return {
    gateLocked: false,
    ticketOnlyMode: !canNormalChat,
    conversations,
    initialConvId: activeConvId,
    initialMessages,
    serverNow: Math.floor(Date.now() / 1000),
  };
}

function conversationDisplayName(c: ConversationItem): string {
  if (c.kind === "dm") {
    return c.peer?.display_name || "私信对话";
  }
  if (c.kind === "ticket") {
    return c.title || "工单支持会话";
  }
  return c.title || "群聊";
}

export default function ChatPage() {
  const {
    gateLocked,
    ticketOnlyMode,
    conversations: loaderConvs,
    initialConvId,
    initialMessages,
    serverNow,
  } = useLoaderData<typeof loader>();
  const [searchParams, setSearchParams] = useSearchParams();
  const session = useAppSession();
  const { enqueueSnackbar } = useSnackbar();

  const [conversations, setConversations] = useState<ConversationItem[]>(loaderConvs);
  const [activeConvId, setActiveConvId] = useState<string>(initialConvId);
  const [listView, setListView] = useState<"active" | "archived">(() => {
    const initial = loaderConvs.find((c) => c.conv_id === initialConvId);
    if (initial?.archived) return "archived";
    if (!loaderConvs.some((c) => !c.archived) && loaderConvs.some((c) => c.archived)) {
      return "archived";
    }
    return "active";
  });
  const [messages, setMessages] = useState<ChatMessageItem[]>(initialMessages);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [closingTicket, setClosingTicket] = useState(false);
  const [archivingConvId, setArchivingConvId] = useState<string | null>(null);
  const [deletingConvId, setDeletingConvId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConversationItem | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    mouseX: number;
    mouseY: number;
    conv: ConversationItem;
  } | null>(null);
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(searchParams.get("conv")));

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const activeConvIdRef = useRef(activeConvId);
  activeConvIdRef.current = activeConvId;
  const currentUserIdRef = useRef(session?.user.user_id ?? "");
  currentUserIdRef.current = session?.user.user_id ?? "";

  useEffect(() => {
    setConversations(loaderConvs);
    if (initialConvId) {
      setActiveConvId(initialConvId);
      setMessages(initialMessages);
    }
  }, [loaderConvs, initialConvId, initialMessages]);

  const activeConv =
    conversations.find((c) => c.conv_id === activeConvId) ?? null;

  const fetchMessages = useCallback(
    async (convId: string, silent = false) => {
      if (!convId) return;
      if (!silent) setLoadingMsgs(true);
      try {
        const res = await backendRequest<{ messages: ChatMessageItem[] }>(
          `chat/conversations/${convId}/messages`,
        );
        setMessages(res.messages ?? []);
      } catch (err) {
        if (!silent) {
          enqueueSnackbar(err instanceof Error ? err.message : "加载消息失败", {
            variant: "error",
          });
        }
      } finally {
        if (!silent) setLoadingMsgs(false);
      }
    },
    [enqueueSnackbar],
  );

  const refreshConversations = useCallback(async () => {
    try {
      const res = await backendRequest<{ conversations: ConversationItem[] }>(
        "chat/conversations",
      );
      setConversations(res.conversations ?? []);
    } catch {
      // ignore silent refresh error
    }
  }, []);

  const isGateBlocked =
    gateLocked && conversations.length === 0;

  // 静默维护后台 SSE 实时消息订阅（带自动重连与令牌续签，不向用户暴露底层传输状态）
  useEffect(() => {
    if (isGateBlocked) return;
    const unsubscribe = subscribeBackendSSE("chat/events", {
      onEvent: (eventName, rawData) => {
        if (eventName === "conversation.created") {
          void refreshConversations();
          return;
        }
        if (eventName === "conversation.deleted") {
          try {
            const payload = JSON.parse(rawData) as { conv_id?: string };
            if (payload.conv_id) {
              setConversations((prev) => prev.filter((c) => c.conv_id !== payload.conv_id));
              if (activeConvIdRef.current === payload.conv_id) {
                setActiveConvId("");
                setMessages([]);
                setMobileShowThread(false);
              }
            }
          } catch {
            // ignore
          }
          return;
        }
        if (eventName === "conversation.archived") {
          try {
            const payload = JSON.parse(rawData) as {
              conv_id?: string;
              archived?: boolean;
              archived_at?: number | null;
            };
            if (payload.conv_id && typeof payload.archived === "boolean") {
              setConversations((prev) =>
                prev.map((c) =>
                  c.conv_id === payload.conv_id
                    ? { ...c, archived: payload.archived, archived_at: payload.archived_at ?? null }
                    : c,
                ),
              );
            }
          } catch {
            // ignore
          }
          return;
        }
        if (eventName === "ticket.updated") {
          try {
            const payload = JSON.parse(rawData) as { conv_id?: string; status?: string };
            if (payload.conv_id && payload.status) {
              setConversations((prev) =>
                prev.map((c) =>
                  c.conv_id === payload.conv_id && c.ticket
                    ? { ...c, ticket: { ...c.ticket, status: payload.status! } }
                    : c,
                ),
              );
            }
          } catch {
            // ignore
          }
          return;
        }
        if (eventName === "message.created") {
          let payload: SSEMessagePayload;
          try {
            payload = JSON.parse(rawData) as SSEMessagePayload;
          } catch {
            return;
          }
          const incoming: ChatMessageItem = {
            ...payload,
            is_mine: payload.sender_user_id === currentUserIdRef.current,
          };

          if (payload.conv_id === activeConvIdRef.current) {
            setMessages((prev) =>
              prev.some((m) => m.msg_id === incoming.msg_id)
                ? prev
                : [...prev, incoming],
            );
          }

          let foundInList = false;
          setConversations((prev) => {
            const next = prev.map((c) => {
              if (c.conv_id !== payload.conv_id) return c;
              foundInList = true;
              return {
                ...c,
                updated_at: payload.created_at,
                last_message: { body: payload.body, created_at: payload.created_at },
              };
            });
            return next.sort((a, b) => b.updated_at - a.updated_at);
          });
          if (!foundInList) {
            void refreshConversations();
          }
        }
      },
    });
    return unsubscribe;
  }, [isGateBlocked, refreshConversations]);

  const selectConversation = (convId: string) => {
    setActiveConvId(convId);
    setMobileShowThread(true);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("conv", convId);
        return next;
      },
      { replace: true },
    );
    void fetchMessages(convId);
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "auto" });
  }, [messages.length, activeConvId]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeConvId || sending) return;
    const text = draft.trim();
    if (!text) return;

    setSending(true);
    try {
      const created = await backendRequest<ChatMessageItem>(
        `chat/conversations/${activeConvId}/messages`,
        {
          method: "POST",
          body: { body: text },
        },
      );
      setDraft("");
      setMessages((prev) =>
        prev.some((m) => m.msg_id === created.msg_id) ? prev : [...prev, created],
      );
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.conv_id === activeConvId
            ? {
                ...c,
                updated_at: created.created_at,
                last_message: { body: created.body, created_at: created.created_at },
              }
            : c,
        );
        return next.sort((a, b) => b.updated_at - a.updated_at);
      });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "发送失败", {
        variant: "error",
      });
    } finally {
      setSending(false);
    }
  };

  const handleCloseActiveTicket = async () => {
    if (!activeConv?.ticket || activeConv.ticket.status === "closed" || closingTicket) return;
    setClosingTicket(true);
    try {
      await backendRequest(`tickets/${activeConv.ticket.ticket_id}/close`, { method: "POST" });
      setConversations((prev) =>
        prev.map((c) =>
          c.conv_id === activeConv.conv_id && c.ticket
            ? { ...c, ticket: { ...c.ticket, status: "closed" } }
            : c,
        ),
      );
      enqueueSnackbar("工单已关闭", { variant: "info" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "关闭工单失败", { variant: "error" });
    } finally {
      setClosingTicket(false);
    }
  };

  const activeList = useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations],
  );
  const archivedList = useMemo(
    () => conversations.filter((c) => Boolean(c.archived)),
    [conversations],
  );
  const visibleConversations = listView === "archived" ? archivedList : activeList;

  const handleToggleArchive = async (convId: string, nextArchived: boolean) => {
    if (archivingConvId === convId) return;
    setArchivingConvId(convId);
    const prevConvs = conversations;
    const nowSec = Math.floor(Date.now() / 1000);
    const nextConvs = conversations.map((c) =>
      c.conv_id === convId
        ? { ...c, archived: nextArchived, archived_at: nextArchived ? nowSec : null }
        : c,
    );
    setConversations(nextConvs);

    // 若当前查看的会话被移出当前视图，自动切到该视图下一条会话
    if (activeConvId === convId) {
      const remaining = nextConvs.filter((c) =>
        listView === "archived" ? Boolean(c.archived) : !c.archived,
      );
      const nextActive = remaining[0]?.conv_id ?? "";
      setActiveConvId(nextActive);
      if (nextActive) {
        setSearchParams(
          (prev) => {
            const p = new URLSearchParams(prev);
            p.set("conv", nextActive);
            return p;
          },
          { replace: true },
        );
        void fetchMessages(nextActive);
      } else {
        setMessages([]);
        setMobileShowThread(false);
      }
    }

    try {
      await backendRequest(`chat/conversations/${convId}/archive`, {
        method: nextArchived ? "POST" : "DELETE",
      });
      enqueueSnackbar(nextArchived ? "会话已归档" : "已取消归档", {
        variant: "info",
      });
    } catch (err) {
      setConversations(prevConvs);
      enqueueSnackbar(err instanceof Error ? err.message : "操作失败", {
        variant: "error",
      });
    } finally {
      setArchivingConvId(null);
    }
  };

  const handleOpenContextMenu = (
    e: React.MouseEvent,
    conv: ConversationItem,
  ) => {
    e.preventDefault();
    setContextMenu({
      mouseX: e.clientX + 2,
      mouseY: e.clientY - 4,
      conv,
    });
  };

  const handleConfirmDeleteConversation = async () => {
    if (!deleteTarget || deletingConvId) return;
    const convId = deleteTarget.conv_id;
    setDeletingConvId(convId);
    const prevConvs = conversations;
    const nextConvs = conversations.filter((c) => c.conv_id !== convId);
    setConversations(nextConvs);
    setDeleteTarget(null);

    if (activeConvId === convId) {
      const remaining = nextConvs.filter((c) =>
        listView === "archived" ? Boolean(c.archived) : !c.archived,
      );
      const nextActive = remaining[0]?.conv_id ?? "";
      setActiveConvId(nextActive);
      if (nextActive) {
        setSearchParams(
          (prev) => {
            const p = new URLSearchParams(prev);
            p.set("conv", nextActive);
            return p;
          },
          { replace: true },
        );
        void fetchMessages(nextActive);
      } else {
        setMessages([]);
        setMobileShowThread(false);
      }
    }

    try {
      await backendRequest(`chat/conversations/${convId}`, { method: "DELETE" });
      enqueueSnackbar("会话已删除", { variant: "info" });
    } catch (err) {
      setConversations(prevConvs);
      enqueueSnackbar(err instanceof Error ? err.message : "删除会话失败", {
        variant: "error",
      });
    } finally {
      setDeletingConvId(null);
    }
  };

  if (isGateBlocked) {
    return (
      <Box sx={{ flex: 1, p: { xs: 2, sm: 3 }, overflowY: "auto" }}>
        <GateRequiredView
          featureName="消息聊天"
          description="通过准入答题即可与成员私信聊天；如需人工申诉或求助，可直接前往「工单支持」开启专属工单会话。"
        />
      </Box>
    );
  }

  if (conversations.length === 0) {
    return (
      <Card
        variant="outlined"
        sx={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: { xs: 0, md: "12px" },
        }}
      >
        <CardContent sx={{ textAlign: "center", py: 6 }}>
          <Typography variant="h6" gutterBottom sx={{ fontWeight: 700 }}>
            还没有进行中的会话
          </Typography>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            去群岛名录看看，在任意成员主页点「发起聊天」即可开始对话～
          </Typography>
          <Button component={Link} to="/" variant="contained" sx={{ mt: 2 }}>
            浏览群岛名录
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Box
      sx={{
        flex: 1,
        minHeight: 0,
        width: "100%",
        height: "100%",
        display: "grid",
        gridTemplateColumns: { xs: "1fr", md: "320px 1fr" },
        overflow: "hidden",
        bgcolor: "transparent",
      }}
    >
      {/* 左侧会话列表 */}
      <Box
        sx={{
          display: { xs: mobileShowThread ? "none" : "flex", md: "flex" },
          flexDirection: "column",
          minHeight: 0,
        }}
      >
        <Box
          sx={{
            height: 60,
            boxSizing: "border-box",
            px: 2.25,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottom: "1px solid",
            borderColor: "divider",
            flexShrink: 0,
          }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {ticketOnlyMode ? "工单会话" : "消息"}
            </Typography>
            {ticketOnlyMode && (
              <Chip size="small" color="warning" variant="outlined" label="仅工单" sx={{ height: 20, fontSize: "0.7rem" }} />
            )}
          </Stack>
          <Button component={Link} to="/tickets" size="small" startIcon={<SupportAgentRoundedIcon fontSize="small" />}>
            工单
          </Button>
        </Box>

        <Box sx={{ borderBottom: "1px solid", borderColor: "divider", px: 1, flexShrink: 0 }}>
          <Tabs
            value={listView}
            onChange={(_e, v) => setListView(v as "active" | "archived")}
            variant="fullWidth"
            sx={{
              minHeight: 40,
              "& .MuiTab-root": { minHeight: 40, py: 0.75, fontSize: "0.82rem", fontWeight: 600 },
            }}
          >
            <Tab value="active" label={`进行中 (${activeList.length})`} />
            <Tab value="archived" label={`已归档 (${archivedList.length})`} />
          </Tabs>
        </Box>

        <List disablePadding sx={{ p: 1, flex: 1, overflowY: "auto" }}>
          {visibleConversations.length === 0 ? (
            <Stack spacing={1.25} sx={{ alignItems: "center", textAlign: "center", py: 6, px: 2 }}>
              <ArchiveOutlinedIcon sx={{ fontSize: 34, color: "text.disabled" }} />
              <Typography variant="body2" color="text.secondary">
                {listView === "archived"
                  ? "暂无已归档会话"
                  : archivedList.length > 0
                    ? "所有会话都已归档"
                    : "暂无进行中的会话"}
              </Typography>
              {listView === "active" && archivedList.length > 0 && (
                <Button size="small" variant="outlined" onClick={() => setListView("archived")}>
                  查看已归档 ({archivedList.length})
                </Button>
              )}
            </Stack>
          ) : (
          visibleConversations.map((c) => {
            const name = conversationDisplayName(c);
            const selected = c.conv_id === activeConvId;
            const isTicket = c.kind === "ticket";
            const ticketClosed = isTicket && c.ticket?.status === "closed";
            const isArchived = Boolean(c.archived);
            const timeStr = formatRelativeTime(
              c.last_message?.created_at ?? c.updated_at,
              serverNow,
            );
            return (
              <ListItemButton
                key={c.conv_id}
                selected={selected}
                onClick={() => selectConversation(c.conv_id)}
                onContextMenu={(e) => handleOpenContextMenu(e, c)}
                sx={{
                  borderRadius: "12px",
                  mb: 0.5,
                  py: 1.25,
                  alignItems: "center",
                }}
              >
                <ListItemAvatar sx={{ minWidth: 52 }}>
                  {isTicket ? (
                    <Avatar
                      sx={(theme) => ({
                        width: 42,
                        height: 42,
                        bgcolor: ticketClosed
                          ? "action.selected"
                          : alpha(theme.palette.info.main, theme.palette.mode === "dark" ? 0.24 : 0.14),
                        color: ticketClosed ? "text.secondary" : "info.main",
                      })}
                    >
                      <SupportAgentRoundedIcon fontSize="small" />
                    </Avatar>
                  ) : (
                    <Avatar
                      src={c.peer?.avatar ?? undefined}
                      alt={name}
                      sx={{ width: 42, height: 42 }}
                    >
                      {name.slice(0, 1)}
                    </Avatar>
                  )}
                </ListItemAvatar>
                <ListItemText
                  primary={
                    <Stack
                      direction="row"
                      spacing={0.75}
                      sx={{ alignItems: "center", justifyContent: "space-between" }}
                    >
                      <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", minWidth: 0 }}>
                        <Typography variant="subtitle2" noWrap sx={{ fontWeight: 600 }}>
                          {name}
                        </Typography>
                        {isTicket && (
                          <Chip
                            size="small"
                            color={ticketClosed ? "default" : "info"}
                            variant="outlined"
                            label={ticketClosed ? "已关闭" : "工单"}
                            sx={{ height: 18, fontSize: "0.66rem", "& .MuiChip-label": { px: 0.6 } }}
                          />
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                        {timeStr}
                      </Typography>
                    </Stack>
                  }
                  secondary={c.last_message?.body || (isTicket ? "专属工单支持会话" : "暂无消息，打个招呼吧")}
                  slotProps={{
                    secondary: { noWrap: true, variant: "body2", sx: { fontSize: "0.82rem" } },
                  }}
                />
              </ListItemButton>
            );
          })
          )}
        </List>
      </Box>

      {/* 右侧全高聊天窗口 */}
      <Box
        sx={{
          display: { xs: mobileShowThread ? "flex" : "none", md: "flex" },
          flexDirection: "column",
          minHeight: 0,
          height: "100%",
        }}
      >
        {activeConv ? (
          <>
            <Stack
              direction="row"
              spacing={1.5}
              sx={{
                height: 60,
                boxSizing: "border-box",
                px: 2.5,
                borderBottom: "1px solid",
                borderColor: "divider",
                alignItems: "center",
                justifyContent: "space-between",
                flexShrink: 0,
              }}
            >
              <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minWidth: 0 }}>
                <IconButton
                  size="small"
                  aria-label="返回会话列表"
                  onClick={() => setMobileShowThread(false)}
                  sx={{ display: { md: "none" } }}
                >
                  <ArrowBackRoundedIcon fontSize="small" />
                </IconButton>
                {activeConv.kind === "ticket" ? (
                  <Avatar
                    sx={(theme) => ({
                      width: 38,
                      height: 38,
                      bgcolor:
                        activeConv.ticket?.status === "closed"
                          ? "action.selected"
                          : alpha(theme.palette.info.main, theme.palette.mode === "dark" ? 0.24 : 0.14),
                      color: activeConv.ticket?.status === "closed" ? "text.secondary" : "info.main",
                    })}
                  >
                    <SupportAgentRoundedIcon fontSize="small" />
                  </Avatar>
                ) : activeConv.peer ? (
                  <Box
                    component={Link}
                    to={`/u/${activeConv.peer.user_id}`}
                    sx={{ textDecoration: "none", flexShrink: 0 }}
                  >
                    <Avatar
                      src={activeConv.peer.avatar ?? undefined}
                      sx={{ width: 38, height: 38 }}
                    >
                      {conversationDisplayName(activeConv).slice(0, 1)}
                    </Avatar>
                  </Box>
                ) : (
                  <Avatar sx={{ width: 38, height: 38 }}>
                    {conversationDisplayName(activeConv).slice(0, 1)}
                  </Avatar>
                )}
                <Box sx={{ minWidth: 0 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                    {activeConv.peer ? (
                      <Typography
                        component={Link}
                        to={`/u/${activeConv.peer.user_id}`}
                        variant="subtitle1"
                        noWrap
                        sx={{
                          fontWeight: 700,
                          color: "text.primary",
                          textDecoration: "none",
                          "&:hover": { textDecoration: "underline" },
                        }}
                      >
                        {conversationDisplayName(activeConv)}
                      </Typography>
                    ) : (
                      <Typography variant="subtitle1" noWrap sx={{ fontWeight: 700 }}>
                        {conversationDisplayName(activeConv)}
                      </Typography>
                    )}
                    <Chip
                      size="small"
                      color={
                        activeConv.kind === "ticket"
                          ? activeConv.ticket?.status === "closed"
                            ? "default"
                            : "info"
                          : "default"
                      }
                      label={
                        activeConv.kind === "dm"
                          ? "私信"
                          : activeConv.kind === "ticket"
                            ? activeConv.ticket?.status === "closed"
                              ? "工单 · 已关闭"
                              : "工单 · 处理中"
                            : `群聊 · ${activeConv.role}`
                      }
                      variant="outlined"
                      sx={{ height: 20, fontSize: "0.72rem" }}
                    />
                    {activeConv.archived && (
                      <Chip
                        size="small"
                        variant="outlined"
                        label="已归档"
                        sx={{ height: 20, fontSize: "0.7rem" }}
                      />
                    )}
                  </Stack>
                </Box>
              </Stack>

              <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
                {activeConv.kind === "ticket" && activeConv.ticket?.status === "open" && (
                  <Button
                    size="small"
                    color="inherit"
                    variant="outlined"
                    startIcon={<CheckCircleOutlineRoundedIcon fontSize="small" />}
                    disabled={closingTicket}
                    onClick={() => void handleCloseActiveTicket()}
                    sx={{ mr: 0.5 }}
                  >
                    {closingTicket ? "关闭中..." : "关闭工单"}
                  </Button>
                )}
                <Tooltip title="会话操作（归档 / 删除）">
                  <IconButton
                    size="small"
                    aria-label="会话操作"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setContextMenu({
                        mouseX: rect.left,
                        mouseY: rect.bottom + 4,
                        conv: activeConv,
                      });
                    }}
                  >
                    <MoreVertRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                {activeConv.peer && (
                  <Tooltip title="查看对方主页">
                    <IconButton
                      component={Link}
                      to={`/u/${activeConv.peer.user_id}`}
                      size="small"
                      aria-label="查看对方主页"
                    >
                      <PersonOutlineRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
                <Tooltip title="刷新消息">
                  <IconButton
                    size="small"
                    aria-label="刷新消息"
                    onClick={() => {
                      void fetchMessages(activeConv.conv_id);
                      void refreshConversations();
                    }}
                  >
                    <RefreshRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </Stack>
            </Stack>

            <Box
              sx={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                px: { xs: 2, sm: 3 },
                py: 2.5,
                display: "flex",
                flexDirection: "column",
              }}
            >
              {loadingMsgs ? (
                <Box
                  sx={{
                    flex: 1,
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <CircularLoader size={48} thickness={4} py={0} />
                </Box>
              ) : (
                <>
              {/* 顶部工单专属会话说明卡 */}
              {activeConv.kind === "ticket" && activeConv.ticket && (
                <Stack
                  spacing={1}
                  sx={{ alignItems: "center", textAlign: "center", pt: 1, pb: 3 }}
                >
                  <Avatar
                    sx={(theme) => ({
                      width: 52,
                      height: 52,
                      bgcolor: alpha(theme.palette.info.main, theme.palette.mode === "dark" ? 0.24 : 0.14),
                      color: "info.main",
                    })}
                  >
                    <SupportAgentRoundedIcon />
                  </Avatar>
                  <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                    {activeConv.title}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    工单编号：{activeConv.ticket.ticket_id}
                    {activeConv.ticket.owner_name ? ` · 发起人：${activeConv.ticket.owner_name}` : ""}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 420 }}>
                    这是一个专属的工单支持会话，管理员与支持团队的回复会实时送达这里。
                  </Typography>
                </Stack>
              )}

              {/* 顶部对方资料摘要（类似 X 私信顶部居中头卡） */}
              {activeConv.kind === "dm" && activeConv.peer && (
                <Stack
                  spacing={1}
                  sx={{ alignItems: "center", textAlign: "center", pt: 1, pb: 3 }}
                >
                  <Box
                    component={Link}
                    to={`/u/${activeConv.peer.user_id}`}
                    sx={{ textDecoration: "none" }}
                  >
                    <Avatar
                      src={activeConv.peer.avatar ?? undefined}
                      alt={conversationDisplayName(activeConv)}
                      sx={{ width: 56, height: 56 }}
                    >
                      {conversationDisplayName(activeConv).slice(0, 1)}
                    </Avatar>
                  </Box>
                  <Typography
                    component={Link}
                    to={`/u/${activeConv.peer.user_id}`}
                    variant="subtitle1"
                    sx={{
                      fontWeight: 700,
                      color: "text.primary",
                      textDecoration: "none",
                      "&:hover": { textDecoration: "underline" },
                    }}
                  >
                    {conversationDisplayName(activeConv)}
                  </Typography>
                  <Button
                    component={Link}
                    to={`/u/${activeConv.peer.user_id}`}
                    size="small"
                    variant="outlined"
                    color="inherit"
                    sx={{
                      borderRadius: "9999px",
                      px: 2.25,
                      borderColor: "divider",
                      bgcolor: "action.hover",
                      fontWeight: 600,
                    }}
                  >
                    查看个人资料
                  </Button>
                </Stack>
              )}

              {messages.length === 0 ? (
                <Box sx={{ m: "auto", textAlign: "center" }}>
                  <Typography variant="body2" color="text.secondary">
                    会话已建立，发送第一条消息打个招呼吧～
                  </Typography>
                </Box>
              ) : (
                messages.map((m, idx) => {
                  const prev = idx > 0 ? messages[idx - 1] : null;
                  const showTimestamp =
                    !prev || m.created_at - prev.created_at >= 300;
                  const sameSenderAsPrev =
                    Boolean(prev) &&
                    !showTimestamp &&
                    prev!.sender_user_id === m.sender_user_id;

                  return (
                    <Box key={m.msg_id}>
                      {showTimestamp && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{
                            display: "block",
                            textAlign: "center",
                            my: 2,
                            fontSize: "0.78rem",
                          }}
                        >
                          {formatChatTimestamp(m.created_at, serverNow)}
                        </Typography>
                      )}
                      <Stack
                        direction="row"
                        sx={{
                          justifyContent: m.is_mine ? "flex-end" : "flex-start",
                          mt: showTimestamp ? 0 : sameSenderAsPrev ? 0.5 : 1.75,
                        }}
                      >
                        <Box sx={{ maxWidth: { xs: "80%", md: "62%" } }}>
                          {activeConv.kind === "ticket" && !m.is_mine && !sameSenderAsPrev && (
                            <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", mb: 0.4, px: 0.5 }}>
                              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                                {m.sender_name || (m.sender_is_support ? "群岛支持" : "工单发起人")}
                              </Typography>
                              {m.sender_is_support && (
                                <Chip
                                  size="small"
                                  color="info"
                                  label="官方支持"
                                  sx={{ height: 17, fontSize: "0.65rem", "& .MuiChip-label": { px: 0.6 } }}
                                />
                              )}
                            </Stack>
                          )}
                          <Tooltip
                            title={formatChatTimestamp(m.created_at, serverNow)}
                            placement={m.is_mine ? "left" : "right"}
                            enterDelay={400}
                          >
                            <Box
                              sx={{
                                px: 2,
                                py: 1,
                                borderRadius: "20px",
                                bgcolor: m.is_mine ? "primary.main" : "action.hover",
                                color: m.is_mine ? "primary.contrastText" : "text.primary",
                              }}
                            >
                              <Typography
                                variant="body2"
                                sx={{
                                  whiteSpace: "pre-wrap",
                                  wordBreak: "break-word",
                                  lineHeight: 1.55,
                                  fontSize: "0.94rem",
                                }}
                              >
                                {m.body}
                              </Typography>
                            </Box>
                          </Tooltip>
                        </Box>
                      </Stack>
                    </Box>
                  );
                })
              )}
              <div ref={bottomRef} />
                </>
              )}
            </Box>

            <Divider />

            {activeConv.kind === "ticket" && activeConv.ticket?.status === "closed" ? (
              <Stack
                direction={{ xs: "column", sm: "row" }}
                spacing={1.25}
                sx={{
                  px: 2.5,
                  py: 1.75,
                  alignItems: { sm: "center" },
                  justifyContent: "space-between",
                  flexShrink: 0,
                  bgcolor: "action.hover",
                }}
              >
                <Typography variant="body2" color="text.secondary">
                  该工单已关闭，对话记录已归档。如需继续求助请前往工单支持开启新工单。
                </Typography>
                <Button component={Link} to="/tickets" size="small" variant="outlined" sx={{ flexShrink: 0 }}>
                  新建工单
                </Button>
              </Stack>
            ) : (
            <Box
              component="form"
              onSubmit={handleSend}
              sx={{
                px: 2.5,
                py: 1.75,
                display: "flex",
                gap: 1.25,
                alignItems: "flex-end",
                flexShrink: 0,
              }}
            >
              <TextField
                size="small"
                multiline
                maxRows={5}
                fullWidth
                placeholder={
                  activeConv.kind === "ticket"
                    ? "补充工单说明或回复支持团队，按 Enter 发送…"
                    : "输入消息，按 Enter 发送（Shift+Enter 换行）…"
                }
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
              />
              <Button
                type="submit"
                variant="contained"
                disabled={sending || !draft.trim()}
                endIcon={<SendRoundedIcon fontSize="small" />}
                sx={{ flexShrink: 0, height: 40, px: 2.5 }}
              >
                发送
              </Button>
            </Box>
            )}
          </>
        ) : (
          <Box sx={{ m: "auto", p: 4, textAlign: "center" }}>
            <Typography color="text.secondary">请选择左侧会话开始聊天</Typography>
          </Box>
        )}
      </Box>

      {/* 右键会话框上下文菜单：归档 / 删除 */}
      <Menu
        open={Boolean(contextMenu)}
        onClose={() => setContextMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={
          contextMenu
            ? { top: contextMenu.mouseY, left: contextMenu.mouseX }
            : undefined
        }
        slotProps={{
          paper: {
            elevation: 6,
            sx: { minWidth: 164, borderRadius: "12px", p: 0.5 },
          },
        }}
      >
        <MenuItem
          disabled={!contextMenu || archivingConvId === contextMenu.conv.conv_id}
          onClick={() => {
            if (!contextMenu) return;
            const target = contextMenu.conv;
            setContextMenu(null);
            void handleToggleArchive(target.conv_id, !Boolean(target.archived));
          }}
          sx={{ borderRadius: "8px", py: 0.9 }}
        >
          <ListItemIcon>
            {contextMenu?.conv.archived ? (
              <UnarchiveOutlinedIcon fontSize="small" />
            ) : (
              <ArchiveOutlinedIcon fontSize="small" />
            )}
          </ListItemIcon>
          <ListItemText
            primary={contextMenu?.conv.archived ? "取消归档" : "归档会话"}
            slotProps={{ primary: { variant: "body2", sx: { fontWeight: 500 } } }}
          />
        </MenuItem>
        <MenuItem
          disabled={!contextMenu || deletingConvId === contextMenu.conv.conv_id}
          onClick={() => {
            if (!contextMenu) return;
            const target = contextMenu.conv;
            setContextMenu(null);
            setDeleteTarget(target);
          }}
          sx={{ borderRadius: "8px", py: 0.9, color: "error.main" }}
        >
          <ListItemIcon sx={{ color: "error.main" }}>
            <DeleteOutlineRoundedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary="删除会话"
            slotProps={{ primary: { variant: "body2", sx: { fontWeight: 600 } } }}
          />
        </MenuItem>
      </Menu>

      <AdaptiveDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="确认删除该会话？"
        maxWidth="xs"
        loading={Boolean(deletingConvId)}
        actions={
          <>
            <Box />
            <Stack direction="row" spacing={1}>
              <Button disabled={Boolean(deletingConvId)} onClick={() => setDeleteTarget(null)}>
                取消
              </Button>
              <Button
                color="error"
                variant="contained"
                disabled={Boolean(deletingConvId)}
                onClick={() => void handleConfirmDeleteConversation()}
              >
                确认删除
              </Button>
            </Stack>
          </>
        }
      >
        <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>
          删除「{deleteTarget ? conversationDisplayName(deleteTarget) : ""}」后，该会话及此前聊天记录将从你的列表中清除（不影响对方保存的历史记录）。确定继续吗？
        </Typography>
      </AdaptiveDialog>
    </Box>
  );
}
