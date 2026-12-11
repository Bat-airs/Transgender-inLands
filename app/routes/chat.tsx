import { useCallback, useEffect, useRef, useState } from "react";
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
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItemAvatar from "@mui/material/ListItemAvatar";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import SendRoundedIcon from "@mui/icons-material/SendRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import PersonOutlineRoundedIcon from "@mui/icons-material/PersonOutlineRounded";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { subscribeBackendSSE } from "~/lib/client/sse";
import { formatChatTimestamp, formatRelativeTime } from "~/lib/posts-shared";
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

interface ConversationItem {
  conv_id: string;
  kind: "dm" | "group";
  title: string;
  role: string;
  updated_at: number;
  peer: PeerSummary | null;
  last_message: LastMessageSummary | null;
}

interface ChatMessageItem {
  msg_id: string;
  conv_id: string;
  sender_user_id: string;
  sender_name: string | null;
  sender_avatar: string | null;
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
  body: string;
  created_at: number;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/chat");
  if (!hasPermission(session, RBAC_PERMS.CHAT_USE)) {
    return {
      gateLocked: true,
      conversations: [] as ConversationItem[],
      initialConvId: "",
      initialMessages: [] as ChatMessageItem[],
      serverNow: Math.floor(Date.now() / 1000),
    };
  }

  const url = new URL(request.url);
  const requestedConv = url.searchParams.get("conv")?.trim() ?? "";

  const data = await backendServerGet<{ conversations: ConversationItem[] }>(
    "chat/conversations",
    session.accessToken,
  ).catch(() => ({ conversations: [] as ConversationItem[] }));

  const conversations = data.conversations ?? [];
  const validRequested =
    requestedConv && isProjectIdentifier(requestedConv, "conv")
      ? requestedConv
      : "";
  const activeConvId =
    (validRequested && conversations.some((c) => c.conv_id === validRequested)
      ? validRequested
      : conversations[0]?.conv_id) ?? "";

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
  return c.title || "群聊";
}

export default function ChatPage() {
  const {
    gateLocked,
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
  const [messages, setMessages] = useState<ChatMessageItem[]>(initialMessages);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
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
    gateLocked || Boolean(session && !hasPermission(session, RBAC_PERMS.CHAT_USE));

  // 静默维护后台 SSE 实时消息订阅（带自动重连与令牌续签，不向用户暴露底层传输状态）
  useEffect(() => {
    if (isGateBlocked) return;
    const unsubscribe = subscribeBackendSSE("chat/events", {
      onEvent: (eventName, rawData) => {
        if (eventName === "conversation.created") {
          void refreshConversations();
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

  if (isGateBlocked) {
    return (
      <Box sx={{ flex: 1, p: { xs: 2, sm: 3 }, overflowY: "auto" }}>
        <GateRequiredView featureName="消息聊天" />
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
            borderBottom: "1px solid",
            borderColor: "divider",
            flexShrink: 0,
          }}
        >
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            消息
          </Typography>
        </Box>

        <List disablePadding sx={{ p: 1, flex: 1, overflowY: "auto" }}>
          {conversations.map((c) => {
            const name = conversationDisplayName(c);
            const selected = c.conv_id === activeConvId;
            const timeStr = formatRelativeTime(
              c.last_message?.created_at ?? c.updated_at,
              serverNow,
            );
            return (
              <ListItemButton
                key={c.conv_id}
                selected={selected}
                onClick={() => selectConversation(c.conv_id)}
                sx={{ borderRadius: "12px", mb: 0.5, py: 1.25, alignItems: "center" }}
              >
                <ListItemAvatar sx={{ minWidth: 52 }}>
                  <Avatar
                    src={c.peer?.avatar ?? undefined}
                    alt={name}
                    sx={{ width: 42, height: 42 }}
                  >
                    {name.slice(0, 1)}
                  </Avatar>
                </ListItemAvatar>
                <ListItemText
                  primary={
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: "center", justifyContent: "space-between" }}
                    >
                      <Typography variant="subtitle2" noWrap sx={{ fontWeight: 600 }}>
                        {name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                        {timeStr}
                      </Typography>
                    </Stack>
                  }
                  secondary={c.last_message?.body || "暂无消息，打个招呼吧"}
                  slotProps={{
                    secondary: { noWrap: true, variant: "body2", sx: { fontSize: "0.82rem" } },
                  }}
                />
              </ListItemButton>
            );
          })}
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
                {activeConv.peer ? (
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
                      label={activeConv.kind === "dm" ? "私信" : `群聊 · ${activeConv.role}`}
                      variant="outlined"
                      sx={{ height: 20, fontSize: "0.72rem" }}
                    />
                  </Stack>
                </Box>
              </Stack>

              <Stack direction="row" spacing={0.5}>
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

              {loadingMsgs ? (
                <Box sx={{ m: "auto" }}>
                  <CircularProgress size={26} />
                </Box>
              ) : messages.length === 0 ? (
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
                        <Tooltip
                          title={formatChatTimestamp(m.created_at, serverNow)}
                          placement={m.is_mine ? "left" : "right"}
                          enterDelay={400}
                        >
                          <Box
                            sx={{
                              maxWidth: { xs: "80%", md: "62%" },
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
                      </Stack>
                    </Box>
                  );
                })
              )}
              <div ref={bottomRef} />
            </Box>

            <Divider />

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
                placeholder="输入消息，按 Enter 发送（Shift+Enter 换行）…"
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
          </>
        ) : (
          <Box sx={{ m: "auto", p: 4, textAlign: "center" }}>
            <Typography color="text.secondary">请选择左侧会话开始聊天</Typography>
          </Box>
        )}
      </Box>
    </Box>
  );
}
