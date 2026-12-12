import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useLoaderData,
  useNavigate,
  type LoaderFunctionArgs,
} from "react-router";
import { useSnackbar } from "notistack";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ReplyRoundedIcon from "@mui/icons-material/ReplyRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import AlternateEmailRoundedIcon from "@mui/icons-material/AlternateEmailRounded";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { ApiClientError, backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { CircularLoader } from "~/components/CircularLoader";
import { CommentLikeButton } from "~/components/CommentLikeButton";
import { GateRequiredView } from "~/components/GateRequiredView";
import { MarkdownView } from "~/components/MarkdownView";
import {
  MentionSuggestPopper,
  renderMentionText,
  useMentionAutocomplete,
} from "~/components/MentionAutocomplete";
import { PostEngagementActions } from "~/components/PostEngagementActions";
import { PostMenuAndReport } from "~/components/PostMenuAndReport";
import {
  formatDetailTime,
  formatHandle,
  formatRelativeTime,
  type PostBoard,
  type PostComment,
  type PostItem,
} from "~/lib/posts-shared";

interface PostDetailResponse extends PostItem {
  boards?: PostBoard[];
}

/**
 * SSR 仅返回帖子本体，不携带评论内容；
 * 评论区在客户端通过专门的 GET /backend-api/posts/:postId/comments 接口独立拉取。
 */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const postId = params.postId ?? "";
  if (!isProjectIdentifier(postId, "post")) {
    throw new Response("Not Found", { status: 404 });
  }
  const session = await getServerSession(request).catch(() => null);

  let post: PostDetailResponse;
  try {
    post = await backendServerGet<PostDetailResponse>(
      `posts/${postId}`,
      session?.accessToken,
    );
  } catch {
    throw new Response("Not Found", { status: 404 });
  }

  return {
    post,
    serverNow: Math.floor(Date.now() / 1000),
  };
}

interface CommentThreadGroup {
  root: PostComment;
  replies: PostComment[];
}

interface PostCommentsSectionProps {
  postId: string;
  initialCommentCount: number;
  serverNow: number;
  focusTrigger: number;
  onCountChange: (count: number) => void;
}

const PostCommentsSection = memo(function PostCommentsSection({
  postId,
  initialCommentCount,
  serverNow,
  focusTrigger,
  onCountChange,
}: PostCommentsSectionProps) {
  const session = useAppSession();
  const { enqueueSnackbar } = useSnackbar();

  const [comments, setComments] = useState<PostComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [nowTs, setNowTs] = useState(serverNow);

  const [replyBody, setReplyBody] = useState("");
  const [replyTarget, setReplyTarget] = useState<{
    cmtId: string;
    authorName: string;
  } | null>(null);
  const [replyError, setReplyError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const replyAnchorRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);
  const isSignedIn = Boolean(session);

  const mentionAC = useMentionAutocomplete({
    value: replyBody,
    onChange: (next) => {
      setReplyBody(next);
      if (replyError) setReplyError("");
    },
    inputRef: replyInputRef,
    enabled: Boolean(session && hasPermission(session, RBAC_PERMS.POSTS_WRITE)),
  });

  const fetchComments = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setLoadError("");
      try {
        const res = await backendRequest<{ comments: PostComment[] }>(
          `posts/${postId}/comments`,
          { authenticated: isSignedIn, signal },
        );
        if (signal?.aborted || seq !== requestSeqRef.current) return;
        const nextList = res.comments ?? [];
        setComments(nextList);
        setLoaded(true);
        setNowTs(Math.floor(Date.now() / 1000));
        onCountChange(nextList.length);
      } catch (err) {
        if (signal?.aborted || seq !== requestSeqRef.current) return;
        setLoadError(err instanceof Error ? err.message : "评论加载失败");
      } finally {
        if (!signal?.aborted && seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [isSignedIn, onCountChange, postId],
  );

  // 客户端通过专门的评论 API 独立拉取评论列表
  useEffect(() => {
    const controller = new AbortController();
    setComments([]);
    setLoaded(false);
    setReplyTarget(null);
    setReplyError("");
    void fetchComments(controller.signal);
    return () => {
      controller.abort();
    };
  }, [fetchComments]);

  // 响应 Post 卡片上的「回复」按钮点击聚焦
  useEffect(() => {
    if (focusTrigger === 0) return;
    setReplyTarget(null);
    setReplyError("");
    requestAnimationFrame(() => {
      replyInputRef.current?.focus();
    });
  }, [focusTrigger]);

  // 将平铺评论组装成「主评论 + 子回复评论串」，不视作独立帖子
  const threadGroups = useMemo<CommentThreadGroup[]>(() => {
    const roots: PostComment[] = [];
    const byRoot = new Map<string, PostComment[]>();
    const rootSet = new Set<string>();

    for (const c of comments) {
      if (!c.parent_cmt_id) {
        roots.push(c);
        rootSet.add(c.cmt_id);
      }
    }
    const orphanReplies: PostComment[] = [];
    for (const c of comments) {
      if (!c.parent_cmt_id) continue;
      const rootKey = c.root_cmt_id || c.parent_cmt_id;
      if (rootSet.has(rootKey)) {
        const list = byRoot.get(rootKey) ?? [];
        list.push(c);
        byRoot.set(rootKey, list);
      } else {
        orphanReplies.push(c);
      }
    }

    const groups: CommentThreadGroup[] = roots.map((r) => ({
      root: r,
      replies: byRoot.get(r.cmt_id) ?? [],
    }));
    for (const orphan of orphanReplies) {
      groups.push({ root: orphan, replies: [] });
    }
    return groups;
  }, [comments]);

  const focusReplyBox = useCallback(
    (target: { cmtId: string; authorName: string } | null) => {
      setReplyTarget(target);
      setReplyError("");
      requestAnimationFrame(() => {
        replyInputRef.current?.focus();
      });
    },
    [],
  );

  const handleSubmitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) {
      enqueueSnackbar("请先登录后发表回复", { variant: "warning" });
      return;
    }
    const trimmed = replyBody.trim();
    if (!trimmed) {
      setReplyError("回复内容不能为空");
      return;
    }
    setSubmitting(true);
    setReplyError("");
    try {
      await backendRequest(`posts/${postId}/comments`, {
        method: "POST",
        body: {
          ...(replyTarget ? { parent_cmt_id: replyTarget.cmtId } : {}),
          body: trimmed,
        },
      });
      setReplyBody("");
      setReplyTarget(null);
      enqueueSnackbar("回复成功", { variant: "success" });
      await fetchComments();
    } catch (err) {
      if (err instanceof ApiClientError && err.fieldErrors.length > 0) {
        setReplyError(err.fieldErrors[0].message);
      }
      enqueueSnackbar(err instanceof Error ? err.message : "回复失败", {
        variant: "error",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteComment = useCallback(
    async (cmtId: string) => {
      try {
        await backendRequest(`posts/${postId}/comments/${cmtId}`, {
          method: "DELETE",
        });
        enqueueSnackbar("已删除评论", { variant: "info" });
        await fetchComments();
      } catch (err) {
        enqueueSnackbar(err instanceof Error ? err.message : "删除评论失败", {
          variant: "error",
        });
      }
    },
    [enqueueSnackbar, fetchComments, postId],
  );

  const displayCount = loaded ? comments.length : initialCommentCount;

  return (
    <Card variant="outlined" sx={{ overflow: "hidden" }}>
      {/* Comments Header */}
      <Stack
        direction="row"
        sx={{
          px: { xs: 2, sm: 3 },
          py: 1.5,
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            评论
          </Typography>
          <Chip size="small" variant="outlined" label={displayCount} sx={{ height: 22 }} />
        </Stack>
        <Tooltip title="刷新评论">
          <span>
            <IconButton
              size="small"
              aria-label="刷新评论"
              disabled={loading}
              onClick={() => void fetchComments()}
            >
              <RefreshRoundedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>

      <Divider />

      {/* X-style inline reply composer */}
      <Box
        id="reply"
        component="form"
        noValidate
        onSubmit={handleSubmitReply}
        sx={{ px: { xs: 2, sm: 3 }, py: 2 }}
      >
        {session ? (
          !hasPermission(session, RBAC_PERMS.POSTS_WRITE) ? (
            <GateRequiredView
              compact
              featureName="发表评论与回复"
              description="完成准入答题成为正式成员后，即可参与帖子讨论。"
            />
          ) : (
            <Stack spacing={1.25}>
              {replyTarget && (
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", pl: 6.5 }}>
                  <Chip
                    size="small"
                    color="primary"
                    variant="outlined"
                    label={`正在回复 @${replyTarget.authorName}`}
                    onDelete={() => setReplyTarget(null)}
                  />
                </Stack>
              )}
              <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                <Avatar
                  src={session.user.avatar ?? undefined}
                  sx={{ width: 40, height: 40, flexShrink: 0 }}
                >
                  {(session.user.displayName ?? session.user.name ?? "?").slice(0, 1)}
                </Avatar>
                <Box ref={replyAnchorRef} sx={{ flex: 1 }}>
                  <TextField
                    inputRef={replyInputRef}
                    placeholder={
                      replyTarget
                        ? `回复 @${replyTarget.authorName}…（输入 @ 可提及成员）`
                        : "发布你的回复（输入 @ 可提及成员）"
                    }
                    multiline
                    minRows={1}
                    maxRows={8}
                    fullWidth
                    variant="standard"
                    value={replyBody}
                    onChange={(e) => {
                      const v = e.target.value;
                      setReplyBody(v);
                      if (replyError) setReplyError("");
                      mentionAC.syncFromInput(v, e.target.selectionStart);
                    }}
                    onKeyUp={(e) => {
                      const target = e.target as HTMLTextAreaElement;
                      mentionAC.syncFromInput(target.value, target.selectionStart);
                    }}
                    onClick={(e) => {
                      const target = e.target as HTMLTextAreaElement;
                      mentionAC.syncFromInput(target.value, target.selectionStart);
                    }}
                    onKeyDown={mentionAC.handleKeyDown}
                    onBlur={mentionAC.close}
                    error={Boolean(replyError)}
                    helperText={replyError}
                    slotProps={{
                      input: {
                        disableUnderline: true,
                        sx: { fontSize: "1rem", py: 0.75 },
                      },
                    }}
                  />
                  <MentionSuggestPopper
                    open={mentionAC.open}
                    anchorEl={replyAnchorRef.current}
                    users={mentionAC.users}
                    loading={mentionAC.loading}
                    activeIndex={mentionAC.activeIndex}
                    onSelect={mentionAC.selectUser}
                  />
                </Box>
                <Tooltip title="提及成员 (@)">
                  <IconButton
                    size="small"
                    aria-label="提及成员"
                    onClick={mentionAC.triggerAtCaret}
                    sx={{ alignSelf: "flex-end", mb: 0.25, color: "text.secondary" }}
                  >
                    <AlternateEmailRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Button
                  type="submit"
                  variant="contained"
                  disabled={submitting || !replyBody.trim()}
                  sx={{
                    borderRadius: "9999px",
                    px: 2.5,
                    flexShrink: 0,
                    alignSelf: "flex-end",
                  }}
                >
                  {submitting ? "回复中..." : "回复"}
                </Button>
              </Stack>
            </Stack>
          )
        ) : (
          <Stack
            direction="row"
            spacing={1.5}
            sx={{ alignItems: "center", justifyContent: "space-between" }}
          >
            <Typography variant="body2" color="text.secondary">
              登录后即可加入评论串讨论
            </Typography>
            <Button
              component={Link}
              to={`/login?callbackUrl=${encodeURIComponent(`/feed/${postId}`)}`}
              variant="contained"
              size="small"
              sx={{ borderRadius: "9999px", px: 2.25 }}
            >
              去登录
            </Button>
          </Stack>
        )}
      </Box>

      <Divider />

      {/* Threaded comments — 使用环形加载器，不使用骨架屏 */}
      {loading && !loaded ? (
        <CircularLoader label="正在加载评论..." py={6} />
      ) : loadError && !loaded ? (
        <Stack spacing={1.5} sx={{ py: 5, px: 3, alignItems: "center", textAlign: "center" }}>
          <Typography variant="body2" color="text.secondary">
            {loadError}
          </Typography>
          <Button
            size="small"
            variant="outlined"
            startIcon={<RefreshRoundedIcon fontSize="small" />}
            onClick={() => void fetchComments()}
          >
            重新加载评论
          </Button>
        </Stack>
      ) : threadGroups.length === 0 ? (
        <Box sx={{ py: 5, textAlign: "center" }}>
          <Typography variant="body2" color="text.secondary">
            还没有回复，来写第一条评论吧～
          </Typography>
        </Box>
      ) : (
        threadGroups.map((group, gIdx) => {
          const root = group.root;
          const rootName = root.author_name ?? "群岛成员";
          const hasReplies = group.replies.length > 0;

          return (
            <Box key={root.cmt_id}>
              {gIdx > 0 && <Divider />}
              <Box sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
                {/* Root comment */}
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                  <Stack sx={{ alignItems: "center", flexShrink: 0 }}>
                    <Box component={Link} to={`/u/${root.user_id}`} sx={{ textDecoration: "none" }}>
                      <Avatar src={root.avatar ?? undefined} sx={{ width: 38, height: 38 }}>
                        {rootName.slice(0, 1)}
                      </Avatar>
                    </Box>
                    {hasReplies && (
                      <Box
                        sx={{
                          width: 2,
                          flex: 1,
                          minHeight: 16,
                          bgcolor: "divider",
                          mt: 0.75,
                          borderRadius: 1,
                        }}
                      />
                    )}
                  </Stack>

                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack
                      direction="row"
                      spacing={0.75}
                      sx={{
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <Stack
                        direction="row"
                        spacing={0.75}
                        sx={{ alignItems: "center", minWidth: 0, flexWrap: "wrap" }}
                      >
                        <Typography
                          component={Link}
                          to={`/u/${root.user_id}`}
                          variant="subtitle2"
                          noWrap
                          sx={{
                            fontWeight: 700,
                            color: "text.primary",
                            textDecoration: "none",
                            "&:hover": { textDecoration: "underline" },
                          }}
                        >
                          {rootName}
                        </Typography>
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          noWrap
                          sx={{ fontSize: "0.82rem" }}
                        >
                          {formatHandle(root.author_handle, root.user_id)} ·{" "}
                          {formatRelativeTime(root.created_at, nowTs)}
                        </Typography>
                      </Stack>

                      <PostMenuAndReport
                        targetType="comment"
                        targetId={root.cmt_id}
                        isAuthor={session?.user.user_id === root.user_id}
                        isSignedIn={Boolean(session)}
                        onDelete={() => handleDeleteComment(root.cmt_id)}
                      />
                    </Stack>

                    {root.reply_to_name && (
                      <Typography
                        variant="caption"
                        color="primary"
                        sx={{ display: "block", mb: 0.25 }}
                      >
                        回复 @{root.reply_to_name}
                      </Typography>
                    )}

                    <Typography
                      variant="body2"
                      sx={{
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        lineHeight: 1.6,
                        mt: 0.25,
                      }}
                    >
                      {renderMentionText(root.body, root.mentions)}
                    </Typography>

                    <Stack direction="row" spacing={1} sx={{ mt: 0.75, alignItems: "center" }}>
                      <CommentLikeButton
                        postId={postId}
                        cmtId={root.cmt_id}
                        initialLiked={Boolean(root.liked)}
                        initialLikeCount={root.like_count ?? 0}
                      />
                      <Button
                        size="small"
                        color="inherit"
                        startIcon={<ReplyRoundedIcon sx={{ fontSize: 16 }} />}
                        onClick={() =>
                          focusReplyBox({ cmtId: root.cmt_id, authorName: rootName })
                        }
                        sx={{
                          minWidth: 0,
                          px: 0.75,
                          fontSize: "0.78rem",
                          color: "text.secondary",
                          "&:hover": { color: "primary.main" },
                        }}
                      >
                        回复{hasReplies ? ` (${group.replies.length})` : ""}
                      </Button>
                    </Stack>

                    {/* Nested thread replies */}
                    {hasReplies && (
                      <Stack
                        spacing={1.5}
                        sx={{
                          mt: 1.5,
                          pl: 2,
                          borderLeft: "2px solid",
                          borderColor: "divider",
                        }}
                      >
                        {group.replies.map((rep) => {
                          const repName = rep.author_name ?? "群岛成员";
                          return (
                            <Stack
                              key={rep.cmt_id}
                              direction="row"
                              spacing={1.25}
                              sx={{ alignItems: "flex-start" }}
                            >
                              <Box
                                component={Link}
                                to={`/u/${rep.user_id}`}
                                sx={{ textDecoration: "none", flexShrink: 0, mt: 0.25 }}
                              >
                                <Avatar
                                  src={rep.avatar ?? undefined}
                                  sx={{ width: 30, height: 30 }}
                                >
                                  {repName.slice(0, 1)}
                                </Avatar>
                              </Box>
                              <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Stack
                                  direction="row"
                                  spacing={0.5}
                                  sx={{
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                  }}
                                >
                                  <Stack
                                    direction="row"
                                    spacing={0.75}
                                    sx={{
                                      alignItems: "center",
                                      minWidth: 0,
                                      flexWrap: "wrap",
                                    }}
                                  >
                                    <Typography
                                      component={Link}
                                      to={`/u/${rep.user_id}`}
                                      variant="subtitle2"
                                      noWrap
                                      sx={{
                                        fontWeight: 700,
                                        fontSize: "0.84rem",
                                        color: "text.primary",
                                        textDecoration: "none",
                                        "&:hover": { textDecoration: "underline" },
                                      }}
                                    >
                                      {repName}
                                    </Typography>
                                    <Typography
                                      variant="caption"
                                      color="text.secondary"
                                      noWrap
                                    >
                                      {formatHandle(rep.author_handle, rep.user_id)} ·{" "}
                                      {formatRelativeTime(rep.created_at, nowTs)}
                                    </Typography>
                                  </Stack>

                                  <PostMenuAndReport
                                    targetType="comment"
                                    targetId={rep.cmt_id}
                                    isAuthor={session?.user.user_id === rep.user_id}
                                    isSignedIn={Boolean(session)}
                                    onDelete={() => handleDeleteComment(rep.cmt_id)}
                                  />
                                </Stack>

                                {rep.reply_to_name && (
                                  <Typography
                                    variant="caption"
                                    color="primary"
                                    sx={{ display: "block" }}
                                  >
                                    回复 @{rep.reply_to_name}
                                  </Typography>
                                )}

                                <Typography
                                  variant="body2"
                                  sx={{
                                    whiteSpace: "pre-wrap",
                                    wordBreak: "break-word",
                                    lineHeight: 1.55,
                                    mt: 0.25,
                                  }}
                                >
                                  {renderMentionText(rep.body, rep.mentions)}
                                </Typography>

                                <Stack direction="row" spacing={0.5} sx={{ mt: 0.25, alignItems: "center" }}>
                                  <CommentLikeButton
                                    postId={postId}
                                    cmtId={rep.cmt_id}
                                    initialLiked={Boolean(rep.liked)}
                                    initialLikeCount={rep.like_count ?? 0}
                                    compact
                                  />
                                  <Button
                                    size="small"
                                    color="inherit"
                                    startIcon={<ReplyRoundedIcon sx={{ fontSize: 15 }} />}
                                    onClick={() =>
                                      focusReplyBox({
                                        cmtId: rep.cmt_id,
                                        authorName: repName,
                                      })
                                    }
                                    sx={{
                                      minWidth: 0,
                                      px: 0.75,
                                      fontSize: "0.75rem",
                                      color: "text.secondary",
                                      "&:hover": { color: "primary.main" },
                                    }}
                                  >
                                    回复
                                  </Button>
                                </Stack>
                              </Box>
                            </Stack>
                          );
                        })}
                      </Stack>
                    )}
                  </Box>
                </Stack>
              </Box>
            </Box>
          );
        })
      )}
    </Card>
  );
});

export default function FeedPostDetailPage() {
  const { post, serverNow } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const session = useAppSession();
  const { enqueueSnackbar } = useSnackbar();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const [commentCount, setCommentCount] = useState(post.comment_count ?? 0);
  const [replyFocusTrigger, setReplyFocusTrigger] = useState(0);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    setCommentCount(post.comment_count ?? 0);
  }, [post.comment_count, post.post_id]);

  const boardLabel =
    post.boards?.find((b) => b.key === post.board)?.name ?? post.board;

  const handleDeletePost = useCallback(async () => {
    try {
      await backendRequest(`posts/${post.post_id}`, { method: "DELETE" });
      enqueueSnackbar("已删除帖子", { variant: "info" });
      navigate("/feed");
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "删除失败", {
        variant: "error",
      });
    }
  }, [enqueueSnackbar, navigate, post.post_id]);

  const handleShare = useCallback(async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      enqueueSnackbar("帖子链接已复制", { variant: "success" });
    } catch {
      enqueueSnackbar(url, { variant: "info" });
    }
  }, [enqueueSnackbar]);

  return (
    <Stack spacing={2} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
      {/* Top back bar */}
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <IconButton
          component={Link}
          to="/feed"
          size="small"
          aria-label="返回广场"
        >
          <ArrowBackRoundedIcon />
        </IconButton>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          帖子
        </Typography>
      </Stack>

      {/* Main Post Card (SSR) */}
      <Card variant="outlined" sx={{ overflow: "hidden" }}>
        <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2.5, pb: 2 }}>
          <Stack
            direction="row"
            spacing={1.5}
            sx={{ alignItems: "center", justifyContent: "space-between", mb: 2 }}
          >
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minWidth: 0 }}>
              <Box component={Link} to={`/u/${post.user_id}`} sx={{ textDecoration: "none", flexShrink: 0 }}>
                <Avatar src={post.avatar ?? undefined} sx={{ width: 44, height: 44 }}>
                  {(post.author_name ?? "?").slice(0, 1)}
                </Avatar>
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <Typography
                    component={Link}
                    to={`/u/${post.user_id}`}
                    variant="subtitle1"
                    noWrap
                    sx={{
                      fontWeight: 700,
                      color: "text.primary",
                      textDecoration: "none",
                      "&:hover": { textDecoration: "underline" },
                    }}
                  >
                    {post.author_name ?? "群岛成员"}
                  </Typography>
                  <Chip size="small" label={boardLabel} variant="outlined" sx={{ height: 22 }} />
                </Stack>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {formatHandle(post.author_handle, post.user_id)}
                </Typography>
              </Box>
            </Stack>

            <PostMenuAndReport
              targetType="post"
              targetId={post.post_id}
              isAuthor={session?.user.user_id === post.user_id}
              isSignedIn={Boolean(session)}
              onNotInterested={(hiddenId) => {
                if (hiddenId) navigate("/feed");
              }}
              onDelete={handleDeletePost}
            />
          </Stack>

          {/* Title */}
          <Typography variant="h5" sx={{ fontWeight: 700, mb: 1.5, lineHeight: 1.35 }}>
            {post.title}
          </Typography>

          {/* Full Markdown Content */}
          <MarkdownView content={post.body} mentions={post.mentions} />

          {/* Images */}
          {post.images && post.images.length > 0 && (
            <Box
              sx={{
                mt: 2,
                display: "grid",
                gap: 1,
                gridTemplateColumns:
                  post.images.length === 1 ? "1fr" : "repeat(2, 1fr)",
                borderRadius: "14px",
                overflow: "hidden",
                border: "1px solid",
                borderColor: "divider",
              }}
            >
              {post.images.map((img) => (
                <Box
                  key={img.file_id}
                  onClick={() => setLightboxUrl(img.url)}
                  sx={{
                    cursor: "zoom-in",
                    bgcolor: "action.hover",
                    maxHeight: post.images.length === 1 ? 520 : 280,
                    overflow: "hidden",
                  }}
                >
                  <Box
                    component="img"
                    src={img.url}
                    alt={img.filename || "帖子配图"}
                    sx={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      display: "block",
                    }}
                  />
                </Box>
              ))}
            </Box>
          )}

          {/* Tags */}
          {post.tags && post.tags.length > 0 && (
            <Stack
              direction="row"
              spacing={0.75}
              useFlexGap
              sx={{ flexWrap: "wrap", mt: 2 }}
            >
              {post.tags.map((t) => (
                <Chip
                  key={t}
                  component={Link}
                  to={`/feed?tag=${encodeURIComponent(t)}`}
                  size="small"
                  clickable
                  label={`#${t}`}
                  variant="outlined"
                />
              ))}
            </Stack>
          )}

          {/* X-style timestamp & stats */}
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mt: 2, mb: 1.5, fontSize: "0.88rem" }}
          >
            {formatDetailTime(post.created_at)}
          </Typography>

          <Divider />

          <Stack
            direction="row"
            spacing={2}
            sx={{ pt: 1.25, alignItems: "center", color: "text.secondary" }}
          >
            <Button
              size="small"
              color="inherit"
              startIcon={<ChatBubbleOutlineRoundedIcon fontSize="small" />}
              onClick={() => setReplyFocusTrigger((n) => n + 1)}
              sx={{ color: "text.secondary", "&:hover": { color: "primary.main" } }}
            >
              {commentCount} 条回复
            </Button>
            <PostEngagementActions
              postId={post.post_id}
              initialLiked={Boolean(post.liked)}
              initialLikeCount={post.like_count ?? 0}
              initialBookmarked={Boolean(post.bookmarked)}
              initialBookmarkCount={post.bookmark_count ?? 0}
            />
            <Tooltip title="复制帖子链接">
              <IconButton
                size="small"
                aria-label="复制帖子链接"
                onClick={handleShare}
                sx={{ color: "text.secondary", "&:hover": { color: "primary.main" } }}
              >
                <IosShareRoundedIcon sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
          </Stack>
        </Box>
      </Card>

      {/* Independent Comments Card (Client API + Circular Loader) */}
      <PostCommentsSection
        postId={post.post_id}
        initialCommentCount={post.comment_count ?? 0}
        serverNow={serverNow}
        focusTrigger={replyFocusTrigger}
        onCountChange={setCommentCount}
      />

      {/* Image Lightbox */}
      <Dialog
        open={Boolean(lightboxUrl)}
        onClose={() => setLightboxUrl(null)}
        maxWidth="lg"
        transitionDuration={reducedMotion ? 0 : undefined}
        slotProps={{
          paper: {
            sx: {
              bgcolor: "transparent",
              boxShadow: "none",
              overflow: "visible",
            },
          },
        }}
      >
        <Box sx={{ position: "relative" }}>
          <IconButton
            aria-label="关闭大图"
            onClick={() => setLightboxUrl(null)}
            sx={{
              position: "absolute",
              top: 8,
              right: 8,
              bgcolor: "rgba(0,0,0,0.6)",
              color: "#fff",
              "&:hover": { bgcolor: "rgba(0,0,0,0.8)" },
            }}
          >
            <CloseRoundedIcon />
          </IconButton>
          {lightboxUrl && (
            <Box
              component="img"
              src={lightboxUrl}
              alt="放大预览"
              sx={{
                maxWidth: "90vw",
                maxHeight: "86vh",
                borderRadius: "12px",
                display: "block",
              }}
            />
          )}
        </Box>
      </Dialog>
    </Stack>
  );
}
