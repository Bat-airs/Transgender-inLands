import { useEffect, useRef, useState } from "react";
import {
  Link,
  useLoaderData,
  useNavigate,
  useRevalidator,
  useSearchParams,
  type LoaderFunctionArgs,
} from "react-router";
import { useSnackbar } from "notistack";
import Autocomplete from "@mui/material/Autocomplete";
import Avatar from "@mui/material/Avatar";
import Badge from "@mui/material/Badge";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import FormControl from "@mui/material/FormControl";
import IconButton from "@mui/material/IconButton";
import InputLabel from "@mui/material/InputLabel";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import EditNoteRoundedIcon from "@mui/icons-material/EditNoteRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import DraftsOutlinedIcon from "@mui/icons-material/DraftsOutlined";
import AddPhotoAlternateOutlinedIcon from "@mui/icons-material/AddPhotoAlternateOutlined";
import FormatBoldRoundedIcon from "@mui/icons-material/FormatBoldRounded";
import FormatItalicRoundedIcon from "@mui/icons-material/FormatItalicRounded";
import CodeRoundedIcon from "@mui/icons-material/CodeRounded";
import FormatQuoteRoundedIcon from "@mui/icons-material/FormatQuoteRounded";
import FormatListBulletedRoundedIcon from "@mui/icons-material/FormatListBulletedRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import TagRoundedIcon from "@mui/icons-material/TagRounded";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import AlternateEmailRoundedIcon from "@mui/icons-material/AlternateEmailRounded";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";
import { ApiClientError, backendRequest, backendUploadFile } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { AdaptiveDialog } from "~/components/AdaptiveDialog";
import { MarkdownView } from "~/components/MarkdownView";
import {
  MentionSuggestPopper,
  useMentionAutocomplete,
} from "~/components/MentionAutocomplete";
import { PostEngagementActions } from "~/components/PostEngagementActions";
import { PostMenuAndReport } from "~/components/PostMenuAndReport";
import {
  buildDraftSnapshot,
  formatHandle,
  formatRelativeTime,
  normalizePostTags,
  type PostBoard,
  type PostDraft,
  type PostImage,
  type PostItem,
  type PostTag,
} from "~/lib/posts-shared";

const AUTOSAVE_INTERVAL_MS = 5000;

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const board = url.searchParams.get("board") ?? "";
  const tag = url.searchParams.get("tag") ?? "";
  const session = await getServerSession(request).catch(() => null);

  const params = new URLSearchParams();
  if (board) params.set("board", board);
  if (tag) params.set("tag", tag);
  const qs = params.toString() ? `?${params.toString()}` : "";

  const [postsData, tagsData, draftsData] = await Promise.all([
    backendServerGet<{ items: PostItem[]; boards: PostBoard[] }>(
      `posts${qs}`,
      session?.accessToken,
    ).catch(() => ({ items: [], boards: [] })),
    backendServerGet<{ tags: PostTag[] }>("tags", session?.accessToken).catch(() => ({
      tags: [],
    })),
    session?.accessToken && hasPermission(session, RBAC_PERMS.POSTS_WRITE)
      ? backendServerGet<{ drafts: PostDraft[] }>(
          "posts/drafts",
          session.accessToken,
        ).catch(() => ({ drafts: [] }))
      : Promise.resolve({ drafts: [] as PostDraft[] }),
  ]);

  return {
    items: postsData.items ?? [],
    boards: postsData.boards ?? [],
    tags: tagsData.tags ?? [],
    drafts: draftsData.drafts ?? [],
    activeBoard: board,
    activeTag: tag,
    serverNow: Math.floor(Date.now() / 1000),
  };
}

export default function FeedPage() {
  const { items, boards, tags, drafts, activeBoard, activeTag, serverNow } =
    useLoaderData<typeof loader>();
  const [, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const session = useAppSession();
  const revalidator = useRevalidator();
  const { enqueueSnackbar } = useSnackbar();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const [hiddenPostIds, setHiddenPostIds] = useState<string[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);

  // Composer state
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [board, setBoard] = useState(activeBoard || "chat");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [images, setImages] = useState<PostImage[]>([]);
  const [editorTab, setEditorTab] = useState<"edit" | "preview">("edit");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState<"active" | "draft" | null>(null);
  const [autosaveStatus, setAutosaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [lastSavedTime, setLastSavedTime] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyAnchorRef = useRef<HTMLDivElement | null>(null);

  const postMentionAC = useMentionAutocomplete({
    value: body,
    onChange: (next) => {
      setBody(next);
      if (fieldErrors.body) {
        setFieldErrors((prev) => ({ ...prev, body: "" }));
      }
    },
    inputRef: bodyInputRef,
    enabled: Boolean(session && composerOpen && editorTab === "edit"),
  });

  // 自动保存竞态保护与脏快照追踪
  const editingDraftIdRef = useRef<string | null>(null);
  const lastSavedSnapshotRef = useRef<string>("");
  const composerSessionRef = useRef<number>(0);
  const autosavingRef = useRef<boolean>(false);
  const dirtyAfterAutosaveRef = useRef<boolean>(false);
  const latestFormRef = useRef({
    board,
    title,
    body,
    selectedTags,
    tagInput,
    images,
    uploading,
    submitting,
  });
  latestFormRef.current = {
    board,
    title,
    body,
    selectedTags,
    tagInput,
    images,
    uploading,
    submitting,
  };

  const boardList = boards.length ? boards : [{ key: "chat", name: "日常交流" }];
  const visibleItems = items.filter((p) => !hiddenPostIds.includes(p.post_id));

  const formatClockTime = () => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  const resetComposer = (defaultBoard?: string) => {
    composerSessionRef.current += 1;
    editingDraftIdRef.current = null;
    lastSavedSnapshotRef.current = "";
    dirtyAfterAutosaveRef.current = false;
    setEditingDraftId(null);
    setBoard(defaultBoard || activeBoard || "chat");
    setTitle("");
    setBody("");
    setSelectedTags([]);
    setTagInput("");
    setImages([]);
    setEditorTab("edit");
    setFieldErrors({});
    setAutosaveStatus("idle");
    setLastSavedTime("");
  };

  const handleOpenNewComposer = () => {
    resetComposer(activeBoard || "chat");
    setComposerOpen(true);
  };

  const handleOpenDraftInComposer = (d: PostDraft) => {
    composerSessionRef.current += 1;
    editingDraftIdRef.current = d.post_id;
    dirtyAfterAutosaveRef.current = false;
    const draftTags = d.tags ?? [];
    const draftImages = d.images ?? [];
    lastSavedSnapshotRef.current = buildDraftSnapshot({
      board: d.board || "chat",
      title: d.title || "",
      body: d.body || "",
      tags: draftTags,
      imageIds: draftImages.map((img) => img.file_id),
    });
    setEditingDraftId(d.post_id);
    setBoard(d.board || "chat");
    setTitle(d.title || "");
    setBody(d.body || "");
    setSelectedTags(draftTags);
    setTagInput("");
    setImages(draftImages);
    setEditorTab("edit");
    setFieldErrors({});
    setAutosaveStatus("idle");
    setLastSavedTime("");
    setDraftsOpen(false);
    setComposerOpen(true);
  };

  const handleCloseComposer = () => {
    if (submitting || uploading) return;
    composerSessionRef.current += 1;
    setComposerOpen(false);
    if (dirtyAfterAutosaveRef.current) {
      dirtyAfterAutosaveRef.current = false;
      revalidator.revalidate();
    }
  };

  // 每 5 秒自动保存草稿（仅当有可保存内容且相对上次保存发生变化时触发）
  useEffect(() => {
    if (!composerOpen || !session) return;

    const timer = window.setInterval(async () => {
      const f = latestFormRef.current;
      if (autosavingRef.current || f.submitting || f.uploading) return;

      const trimmedTitle = f.title.trim();
      const trimmedBody = f.body.trim();
      if (!trimmedTitle && !trimmedBody && f.images.length === 0) return;

      const tagsForDraft = f.tagInput.trim()
        ? normalizePostTags([...f.selectedTags, f.tagInput])
        : normalizePostTags(f.selectedTags);
      const imageIds = f.images.map((img) => img.file_id);
      const snapshot = buildDraftSnapshot({
        board: f.board,
        title: trimmedTitle,
        body: trimmedBody,
        tags: tagsForDraft,
        imageIds,
      });

      if (snapshot === lastSavedSnapshotRef.current) return;

      const gen = composerSessionRef.current;
      autosavingRef.current = true;
      setAutosaveStatus("saving");
      try {
        const res = await backendRequest<{ post_id: string; status: string }>("posts", {
          method: "POST",
          body: {
            ...(editingDraftIdRef.current ? { post_id: editingDraftIdRef.current } : {}),
            board: f.board,
            title: trimmedTitle,
            body: trimmedBody,
            tags: tagsForDraft,
            image_ids: imageIds,
            status: "draft",
          },
        });
        if (gen !== composerSessionRef.current) return;
        editingDraftIdRef.current = res.post_id;
        lastSavedSnapshotRef.current = snapshot;
        dirtyAfterAutosaveRef.current = true;
        setEditingDraftId(res.post_id);
        setAutosaveStatus("saved");
        setLastSavedTime(formatClockTime());
      } catch {
        if (gen === composerSessionRef.current) {
          setAutosaveStatus("error");
        }
      } finally {
        autosavingRef.current = false;
      }
    }, AUTOSAVE_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [composerOpen, session]);

  const updateFilter = (nextBoard: string, nextTag: string) => {
    const next = new URLSearchParams();
    if (nextBoard) next.set("board", nextBoard);
    if (nextTag) next.set("tag", nextTag);
    setSearchParams(next);
  };

  const insertMarkdownSnippet = (prefix: string, suffix = "", placeholder = "文本") => {
    const el = bodyInputRef.current;
    if (!el) {
      setBody((prev) => `${prev}${prev && !prev.endsWith("\n") ? "\n" : ""}${prefix}${placeholder}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const selected = body.slice(start, end) || placeholder;
    const next = body.slice(0, start) + prefix + selected + suffix + body.slice(end);
    setBody(next);
    if (fieldErrors.body) setFieldErrors((p) => ({ ...p, body: "" }));
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + prefix.length + selected.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    if (images.length + files.length > 9) {
      enqueueSnackbar("每篇帖子最多上传 9 张图片", { variant: "warning" });
      return;
    }
    setUploading(true);
    try {
      const uploaded: PostImage[] = [];
      for (const file of files) {
        const res = await backendUploadFile<PostImage>(file);
        uploaded.push({
          file_id: res.file_id,
          url: res.url,
          filename: res.filename,
        });
      }
      setImages((prev) => [...prev, ...uploaded]);
      enqueueSnackbar(`已上传 ${uploaded.length} 张图片`, { variant: "success" });
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "图片上传失败", {
        variant: "error",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitPost = async (targetStatus: "active" | "draft") => {
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    const pendingTags = tagInput.trim()
      ? normalizePostTags([...selectedTags, tagInput])
      : normalizePostTags(selectedTags);

    const localErrors: Record<string, string> = {};
    if (targetStatus === "active") {
      if (!trimmedTitle) localErrors.title = "发布动态时标题为必填项";
      if (!trimmedBody) localErrors.body = "正文不能为空";
    } else {
      if (!trimmedTitle && !trimmedBody && images.length === 0) {
        localErrors.title = "草稿至少填写标题、正文或上传图片";
      }
    }
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setEditorTab("edit");
      return;
    }

    const gen = ++composerSessionRef.current;
    const draftIdToUse = editingDraftIdRef.current ?? editingDraftId;
    const imageIds = images.map((img) => img.file_id);

    setFieldErrors({});
    setSubmitting(targetStatus);
    try {
      const res = await backendRequest<{ post_id: string; status: string }>("posts", {
        method: "POST",
        body: {
          ...(draftIdToUse ? { post_id: draftIdToUse } : {}),
          board,
          title: trimmedTitle,
          body: trimmedBody,
          tags: pendingTags,
          image_ids: imageIds,
          status: targetStatus,
        },
      });
      if (gen !== composerSessionRef.current) return;
      if (targetStatus === "draft") {
        editingDraftIdRef.current = res.post_id;
        lastSavedSnapshotRef.current = buildDraftSnapshot({
          board,
          title: trimmedTitle,
          body: trimmedBody,
          tags: pendingTags,
          imageIds,
        });
        dirtyAfterAutosaveRef.current = false;
        setEditingDraftId(res.post_id);
        setSelectedTags(pendingTags);
        setTagInput("");
        setAutosaveStatus("saved");
        setLastSavedTime(formatClockTime());
        enqueueSnackbar("草稿已保存（仅自己可见，自定义标签发布后才会公开）", {
          variant: "info",
        });
      } else {
        resetComposer(activeBoard || "chat");
        setComposerOpen(false);
        enqueueSnackbar("发布成功", { variant: "success" });
      }
      revalidator.revalidate();
    } catch (err) {
      if (err instanceof ApiClientError && err.fieldErrors.length > 0) {
        const next: Record<string, string> = {};
        for (const fe of err.fieldErrors) next[fe.field] = fe.message;
        setFieldErrors(next);
      }
      enqueueSnackbar(
        err instanceof Error
          ? err.message
          : targetStatus === "draft"
            ? "保存草稿失败"
            : "发布失败",
        { variant: "error" },
      );
    } finally {
      setSubmitting(null);
    }
  };

  const handleDeletePost = async (postId: string) => {
    try {
      await backendRequest(`posts/${postId}`, { method: "DELETE" });
      enqueueSnackbar("已删除", { variant: "info" });
      if (editingDraftIdRef.current === postId || editingDraftId === postId) {
        editingDraftIdRef.current = null;
        setEditingDraftId(null);
      }
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "删除失败", {
        variant: "error",
      });
    }
  };

  const handleSharePost = async (e: React.MouseEvent, postId: string) => {
    e.stopPropagation();
    const url = `${window.location.origin}/feed/${postId}`;
    try {
      await navigator.clipboard.writeText(url);
      enqueueSnackbar("帖子链接已复制", { variant: "success" });
    } catch {
      enqueueSnackbar(url, { variant: "info" });
    }
  };

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
      {/* Header */}
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={2}
        sx={{
          alignItems: { xs: "flex-start", sm: "center" },
          justifyContent: "space-between",
        }}
      >
        <Box>
          <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
            广场交流
          </Typography>
          <Typography variant="body2" color="text.secondary">
            日常交流、医疗互助、生活分享与紧急求助。点进任意帖子参与评论串讨论。
          </Typography>
        </Box>
        {session ? (
          hasPermission(session, RBAC_PERMS.POSTS_WRITE) ? (
            <Stack direction="row" spacing={1.25} sx={{ flexShrink: 0, alignItems: "center" }}>
              <Badge badgeContent={drafts.length} color="primary" max={20}>
                <Button
                  variant="outlined"
                  startIcon={<DraftsOutlinedIcon />}
                  onClick={() => setDraftsOpen(true)}
                >
                  草稿箱
                </Button>
              </Badge>
              <Button
                variant="contained"
                startIcon={<EditNoteRoundedIcon />}
                onClick={handleOpenNewComposer}
              >
                发布动态
              </Button>
            </Stack>
          ) : (
            <Button
              component={Link}
              to="/gate?from=/feed"
              variant="contained"
              startIcon={<EditNoteRoundedIcon />}
              sx={{ flexShrink: 0 }}
            >
              通过准入答题即可发帖
            </Button>
          )
        ) : (
          <Button
            component={Link}
            to="/login?callbackUrl=/feed"
            variant="outlined"
            startIcon={<EditNoteRoundedIcon />}
            sx={{ flexShrink: 0 }}
          >
            登录后发帖
          </Button>
        )}
      </Stack>

      {/* Board filters */}
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
        <Chip
          label="全部板块"
          clickable
          color={activeBoard === "" ? "primary" : "default"}
          variant={activeBoard === "" ? "filled" : "outlined"}
          onClick={() => updateFilter("", activeTag)}
        />
        {boardList.map((b) => (
          <Chip
            key={b.key}
            label={b.name}
            clickable
            color={activeBoard === b.key ? "primary" : "default"}
            variant={activeBoard === b.key ? "filled" : "outlined"}
            onClick={() => updateFilter(b.key, activeTag)}
          />
        ))}
      </Stack>

      {/* Published Tag filters */}
      {(tags.length > 0 || activeTag) && (
        <Stack
          direction="row"
          spacing={0.75}
          useFlexGap
          sx={{ flexWrap: "wrap", alignItems: "center" }}
        >
          <TagRoundedIcon fontSize="small" sx={{ color: "text.secondary", mr: 0.25 }} />
          {activeTag && (
            <Chip
              size="small"
              label={`#${activeTag}`}
              color="primary"
              onDelete={() => updateFilter(activeBoard, "")}
            />
          )}
          {tags
            .filter((t) => t.name !== activeTag)
            .slice(0, 14)
            .map((t) => (
              <Chip
                key={t.tag_id}
                size="small"
                variant="outlined"
                clickable
                label={`#${t.name} (${t.use_count})`}
                onClick={() => updateFilter(activeBoard, t.name)}
              />
            ))}
        </Stack>
      )}

      {/* X-style Timeline Feed */}
      {visibleItems.length === 0 ? (
        <Card variant="outlined">
          <CardContent sx={{ textAlign: "center", py: 6 }}>
            <Typography color="text.secondary" gutterBottom>
              {activeTag
                ? `标签 #${activeTag} 下还没有公开动态～`
                : "广场里还没有动态，来发第一条吧～"}
            </Typography>
            {session && (
              <Button
                variant="outlined"
                startIcon={<EditNoteRoundedIcon />}
                onClick={handleOpenNewComposer}
                sx={{ mt: 1 }}
              >
                发布动态
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card variant="outlined" sx={{ overflow: "hidden" }}>
          {visibleItems.map((p, idx) => {
            const boardLabel =
              boards.find((b) => b.key === p.board)?.name ?? p.board;
            const handle = formatHandle(p.author_handle, p.user_id);
            const relTime = formatRelativeTime(p.created_at, serverNow);
            return (
              <Box key={p.post_id}>
                {idx > 0 && <Divider />}
                <Box
                  role="article"
                  onClick={() => navigate(`/feed/${p.post_id}`)}
                  sx={{
                    px: { xs: 2, sm: 2.5 },
                    py: 2,
                    cursor: "pointer",
                    transition: reducedMotion ? "none" : "background-color 140ms ease",
                    "&:hover": { bgcolor: "action.hover" },
                  }}
                >
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                    <Box
                      component={Link}
                      to={`/u/${p.user_id}`}
                      onClick={(e: React.MouseEvent) => e.stopPropagation()}
                      sx={{ flexShrink: 0, mt: 0.25, textDecoration: "none" }}
                    >
                      <Avatar
                        src={p.avatar ?? undefined}
                        sx={{ width: 42, height: 42 }}
                      >
                        {(p.author_name ?? "?").slice(0, 1)}
                      </Avatar>
                    </Box>

                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack
                        direction="row"
                        spacing={0.75}
                        sx={{
                          alignItems: "center",
                          justifyContent: "space-between",
                          mb: 0.5,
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
                            to={`/u/${p.user_id}`}
                            onClick={(e: React.MouseEvent) => e.stopPropagation()}
                            variant="subtitle2"
                            noWrap
                            sx={{
                              fontWeight: 700,
                              color: "text.primary",
                              textDecoration: "none",
                              "&:hover": { textDecoration: "underline" },
                            }}
                          >
                            {p.author_name ?? "群岛成员"}
                          </Typography>
                          <Typography
                            variant="body2"
                            color="text.secondary"
                            noWrap
                            sx={{ fontSize: "0.84rem" }}
                          >
                            {handle} · {relTime}
                          </Typography>
                          <Chip
                            size="small"
                            label={boardLabel}
                            variant="outlined"
                            sx={{ height: 20, fontSize: "0.72rem" }}
                          />
                        </Stack>

                        <PostMenuAndReport
                          targetType="post"
                          targetId={p.post_id}
                          isAuthor={session?.user.user_id === p.user_id}
                          isSignedIn={Boolean(session)}
                          onNotInterested={(hiddenId) => {
                            if (hiddenId) {
                              setHiddenPostIds((prev) => [...prev, hiddenId]);
                            } else {
                              setHiddenPostIds([]);
                              revalidator.revalidate();
                            }
                          }}
                          onDelete={() => handleDeletePost(p.post_id)}
                        />
                      </Stack>

                      <Typography
                        variant="subtitle1"
                        sx={{ fontWeight: 700, mb: 0.5, lineHeight: 1.4 }}
                      >
                        {p.title}
                      </Typography>

                      <MarkdownView content={p.body} compact />

                      {p.images && p.images.length > 0 && (
                        <Box
                          sx={{
                            mt: 1.25,
                            display: "grid",
                            gap: 0.75,
                            gridTemplateColumns:
                              p.images.length === 1 ? "1fr" : "repeat(2, 1fr)",
                            borderRadius: "14px",
                            overflow: "hidden",
                            border: "1px solid",
                            borderColor: "divider",
                          }}
                        >
                          {p.images.slice(0, 4).map((img, imgIdx) => (
                            <Box
                              key={img.file_id}
                              sx={{
                                position: "relative",
                                bgcolor: "action.hover",
                                aspectRatio: p.images.length === 1 ? "16 / 9" : "4 / 3",
                                maxHeight: p.images.length === 1 ? 380 : 220,
                                overflow: "hidden",
                              }}
                            >
                              <Box
                                component="img"
                                src={img.url}
                                alt={img.filename || "帖子图片"}
                                loading="lazy"
                                sx={{
                                  width: "100%",
                                  height: "100%",
                                  objectFit: "cover",
                                  display: "block",
                                }}
                              />
                              {imgIdx === 3 && p.images.length > 4 && (
                                <Box
                                  sx={{
                                    position: "absolute",
                                    inset: 0,
                                    bgcolor: "rgba(0,0,0,0.52)",
                                    color: "#fff",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    fontWeight: 700,
                                    fontSize: "1.25rem",
                                  }}
                                >
                                  +{p.images.length - 4}
                                </Box>
                              )}
                            </Box>
                          ))}
                        </Box>
                      )}

                      {p.tags && p.tags.length > 0 && (
                        <Stack
                          direction="row"
                          spacing={0.75}
                          useFlexGap
                          sx={{ flexWrap: "wrap", mt: 1.25 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {p.tags.map((t) => (
                            <Chip
                              key={t}
                              size="small"
                              label={`#${t}`}
                              clickable
                              color={activeTag === t ? "primary" : "default"}
                              variant={activeTag === t ? "filled" : "outlined"}
                              onClick={() => updateFilter(activeBoard, t)}
                              sx={{ height: 24, fontSize: "0.76rem" }}
                            />
                          ))}
                        </Stack>
                      )}

                      <Stack
                        direction="row"
                        spacing={1.5}
                        sx={{ mt: 1.25, alignItems: "center", color: "text.secondary" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          component={Link}
                          to={`/feed/${p.post_id}#reply`}
                          size="small"
                          color="inherit"
                          startIcon={<ChatBubbleOutlineRoundedIcon fontSize="small" />}
                          sx={{
                            minWidth: 0,
                            px: 1,
                            color: "text.secondary",
                            "&:hover": { color: "primary.main" },
                          }}
                        >
                          {p.comment_count ?? 0}
                        </Button>
                        <PostEngagementActions
                          postId={p.post_id}
                          initialLiked={Boolean(p.liked)}
                          initialLikeCount={p.like_count ?? 0}
                          initialBookmarked={Boolean(p.bookmarked)}
                          initialBookmarkCount={p.bookmark_count ?? 0}
                        />
                        <Tooltip title="复制帖子链接">
                          <IconButton
                            size="small"
                            aria-label="复制帖子链接"
                            onClick={(e) => handleSharePost(e, p.post_id)}
                            sx={{
                              color: "text.secondary",
                              "&:hover": { color: "primary.main" },
                            }}
                          >
                            <IosShareRoundedIcon sx={{ fontSize: 18 }} />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    </Box>
                  </Stack>
                </Box>
              </Box>
            );
          })}
        </Card>
      )}

      {/* Adaptive Drafts Dialog */}
      <AdaptiveDialog
        open={draftsOpen}
        onClose={() => setDraftsOpen(false)}
        title={`草稿箱 (${drafts.length})`}
        maxWidth="sm"
        contentPadding={drafts.length === 0 ? 3 : 0}
        actions={
          <>
            <Box />
            <Stack direction="row" spacing={1}>
              <Button onClick={() => setDraftsOpen(false)}>关闭</Button>
              <Button
                variant="contained"
                onClick={() => {
                  setDraftsOpen(false);
                  handleOpenNewComposer();
                }}
              >
                新建帖子
              </Button>
            </Stack>
          </>
        }
      >
        {drafts.length === 0 ? (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ textAlign: "center", py: 3 }}
          >
            还没有保存的草稿，在发帖弹窗中编辑内容后每 5 秒会自动保存，也可以手动点击「保存草稿」。
          </Typography>
        ) : (
          <List disablePadding>
            {drafts.map((d, idx) => (
              <Box key={d.post_id}>
                {idx > 0 && <Divider />}
                <ListItem
                  disablePadding
                  secondaryAction={
                    <IconButton
                      edge="end"
                      aria-label="删除草稿"
                      color="error"
                      onClick={() => handleDeletePost(d.post_id)}
                    >
                      <DeleteOutlineRoundedIcon fontSize="small" />
                    </IconButton>
                  }
                >
                  <ListItemButton onClick={() => handleOpenDraftInComposer(d)}>
                    <ListItemText
                      primary={d.title || "（无标题草稿）"}
                      secondary={`${
                        boardList.find((b) => b.key === d.board)?.name ?? d.board
                      } · ${formatRelativeTime(d.updated_at || d.created_at, serverNow)} · ${
                        d.body.slice(0, 48) ||
                        (d.images.length ? `[${d.images.length}张图片]` : "空正文")
                      }`}
                      slotProps={{
                        primary: { sx: { fontWeight: 600 } },
                        secondary: { noWrap: true },
                      }}
                    />
                  </ListItemButton>
                </ListItem>
              </Box>
            ))}
          </List>
        )}
      </AdaptiveDialog>

      {/* Adaptive Markdown + Image Upload + 5s Autosave Draft + Tag Composer Dialog */}
      <AdaptiveDialog
        open={composerOpen}
        onClose={handleCloseComposer}
        maxWidth="md"
        loading={Boolean(submitting) || uploading}
        title={
          <>
            <span>{editingDraftId ? "编辑草稿" : "发布动态"}</span>
            {editingDraftId && (
              <Chip size="small" label="草稿" color="info" variant="outlined" />
            )}
          </>
        }
        onFormSubmit={(e) => {
          e.preventDefault();
          void handleSubmitPost("active");
        }}
        actions={
          <>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Button
                variant="outlined"
                startIcon={<SaveOutlinedIcon />}
                disabled={Boolean(submitting) || uploading}
                onClick={() => void handleSubmitPost("draft")}
              >
                {submitting === "draft" ? "保存中..." : "保存草稿"}
              </Button>
              <Typography variant="caption" color="text.secondary" role="status">
                {autosaveStatus === "saving"
                  ? "正在自动保存草稿…"
                  : autosaveStatus === "saved" && lastSavedTime
                    ? `已自动保存于 ${lastSavedTime}`
                    : autosaveStatus === "error"
                      ? "自动保存失败，请手动保存"
                      : "每 5 秒自动保存草稿"}
              </Typography>
            </Stack>

            <Stack direction="row" spacing={1}>
              <Button
                onClick={handleCloseComposer}
                disabled={Boolean(submitting) || uploading}
              >
                取消
              </Button>
              <Button
                type="submit"
                variant="contained"
                disabled={Boolean(submitting) || uploading}
              >
                {submitting === "active" ? "发布中..." : "发布动态"}
              </Button>
            </Stack>
          </>
        }
      >
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {/* Board + Required Title */}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <FormControl
              size="small"
              sx={{ minWidth: 160 }}
              error={Boolean(fieldErrors.board)}
            >
              <InputLabel>板块</InputLabel>
              <Select
                label="板块"
                value={board}
                onChange={(e) => {
                  setBoard(String(e.target.value));
                  setFieldErrors((prev) => ({ ...prev, board: "" }));
                }}
              >
                {boardList.map((b) => (
                  <MenuItem key={b.key} value={b.key}>
                    {b.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <TextField
              size="small"
              required
              label="标题（必填）"
              placeholder="给帖子起一个清晰的标题…"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (fieldErrors.title) {
                  setFieldErrors((prev) => ({ ...prev, title: "" }));
                }
              }}
              error={Boolean(fieldErrors.title)}
              helperText={fieldErrors.title}
              fullWidth
            />
          </Stack>

          {/* Tag Selector */}
          <Autocomplete
            multiple
            freeSolo
            size="small"
            options={tags.map((t) => t.name)}
            value={selectedTags}
            inputValue={tagInput}
            onInputChange={(_, val) => setTagInput(val)}
            onChange={(_, val) => {
              const next = normalizePostTags(val.map((v) => String(v)));
              setSelectedTags(next);
              if (fieldErrors.tags) {
                setFieldErrors((prev) => ({ ...prev, tags: "" }));
              }
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="标签 Tag（可选，最多 5 个）"
                placeholder={
                  selectedTags.length >= 5
                    ? "已达 5 个标签上限"
                    : "选择已有标签或输入新标签按回车添加…"
                }
                error={Boolean(fieldErrors.tags)}
                helperText={
                  fieldErrors.tags ||
                  "支持自行添加新标签；新标签仅在正式发布后才会被其他人看见并选择（保存草稿不会公开）。"
                }
              />
            )}
          />

          {/* Markdown Editor Tabs + Toolbar */}
          <Box
            sx={{
              border: "1px solid",
              borderColor: fieldErrors.body ? "error.main" : "divider",
              borderRadius: "12px",
              overflow: "hidden",
            }}
          >
            <Stack
              direction="row"
              sx={{
                px: 1,
                borderBottom: "1px solid",
                borderColor: "divider",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                bgcolor: "action.hover",
              }}
            >
              <Tabs
                value={editorTab}
                onChange={(_, v) => setEditorTab(v)}
                sx={{ minHeight: 40 }}
              >
                <Tab value="edit" label="Markdown 编辑" sx={{ minHeight: 40, py: 0.5 }} />
                <Tab value="preview" label="效果预览" sx={{ minHeight: 40, py: 0.5 }} />
              </Tabs>

              <Stack direction="row" spacing={0.25} sx={{ alignItems: "center", py: 0.5 }}>
                {editorTab === "edit" && (
                  <>
                    <Tooltip title="加粗">
                      <IconButton
                        size="small"
                        onClick={() => insertMarkdownSnippet("**", "**", "加粗文字")}
                      >
                        <FormatBoldRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="斜体">
                      <IconButton
                        size="small"
                        onClick={() => insertMarkdownSnippet("*", "*", "斜体文字")}
                      >
                        <FormatItalicRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="行内代码">
                      <IconButton
                        size="small"
                        onClick={() => insertMarkdownSnippet("`", "`", "code")}
                      >
                        <CodeRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="引用">
                      <IconButton
                        size="small"
                        onClick={() => insertMarkdownSnippet("\n> ", "", "引用内容")}
                      >
                        <FormatQuoteRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="列表">
                      <IconButton
                        size="small"
                        onClick={() => insertMarkdownSnippet("\n- ", "", "列表项")}
                      >
                        <FormatListBulletedRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="提及成员 (@)">
                      <IconButton
                        size="small"
                        aria-label="提及成员"
                        onClick={postMentionAC.triggerAtCaret}
                      >
                        <AlternateEmailRoundedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </>
                )}
                <Tooltip title="上传图片（PNG/JPG/WebP/GIF，单张 ≤ 5MB）">
                  <span>
                    <Button
                      size="small"
                      startIcon={
                        uploading ? (
                          <CircularProgress size={14} />
                        ) : (
                          <AddPhotoAlternateOutlinedIcon fontSize="small" />
                        )
                      }
                      disabled={uploading || images.length >= 9}
                      onClick={() => fileInputRef.current?.click()}
                      sx={{ ml: 0.5 }}
                    >
                      {uploading ? "上传中..." : `上传图片 (${images.length}/9)`}
                    </Button>
                  </span>
                </Tooltip>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  hidden
                  onChange={handleUploadFiles}
                />
              </Stack>
            </Stack>

            {editorTab === "edit" ? (
              <Box ref={bodyAnchorRef}>
                <TextField
                  inputRef={bodyInputRef}
                  placeholder="支持 Markdown 语法（标题、加粗、列表、引用、代码块、链接），输入 @ 可提及成员…"
                  multiline
                  minRows={6}
                  maxRows={14}
                  value={body}
                  onChange={(e) => {
                    const v = e.target.value;
                    setBody(v);
                    if (fieldErrors.body) {
                      setFieldErrors((prev) => ({ ...prev, body: "" }));
                    }
                    postMentionAC.syncFromInput(v, e.target.selectionStart);
                  }}
                  onKeyUp={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    postMentionAC.syncFromInput(target.value, target.selectionStart);
                  }}
                  onClick={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    postMentionAC.syncFromInput(target.value, target.selectionStart);
                  }}
                  onKeyDown={postMentionAC.handleKeyDown}
                  onBlur={postMentionAC.close}
                  fullWidth
                  variant="standard"
                  slotProps={{
                    input: {
                      disableUnderline: true,
                      sx: { px: 2, py: 1.5, fontSize: "0.94rem", lineHeight: 1.65 },
                    },
                  }}
                />
                <MentionSuggestPopper
                  open={postMentionAC.open}
                  anchorEl={bodyAnchorRef.current}
                  users={postMentionAC.users}
                  loading={postMentionAC.loading}
                  activeIndex={postMentionAC.activeIndex}
                  onSelect={postMentionAC.selectUser}
                />
              </Box>
            ) : (
              <Box sx={{ p: 2, minHeight: 120 }}>
                {body.trim() ? (
                  <MarkdownView content={body} />
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    暂无正文内容，切回「Markdown 编辑」输入内容吧～
                  </Typography>
                )}
              </Box>
            )}
          </Box>

          <Stack
            direction="row"
            sx={{ justifyContent: "space-between", alignItems: "center", mt: -1 }}
          >
            <Typography
              variant="caption"
              color={fieldErrors.body ? "error" : "text.secondary"}
            >
              {fieldErrors.body || "支持 Markdown 语法与本地图片上传"}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {body.length} / 10000
            </Typography>
          </Stack>

          {/* Uploaded image thumbnails */}
          {images.length > 0 && (
            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", mb: 1 }}
              >
                已上传配图（会展示在帖子下方，也可点「插正文」嵌入 Markdown 任意位置）：
              </Typography>
              <Stack direction="row" spacing={1.25} useFlexGap sx={{ flexWrap: "wrap" }}>
                {images.map((img) => (
                  <Box
                    key={img.file_id}
                    sx={{
                      width: 108,
                      borderRadius: "10px",
                      overflow: "hidden",
                      border: "1px solid",
                      borderColor: "divider",
                      bgcolor: "background.paper",
                    }}
                  >
                    <Box
                      sx={{
                        position: "relative",
                        width: "100%",
                        height: 76,
                        bgcolor: "action.hover",
                      }}
                    >
                      <Box
                        component="img"
                        src={img.url}
                        alt={img.filename}
                        sx={{
                          width: "100%",
                          height: "100%",
                          objectFit: "cover",
                          display: "block",
                        }}
                      />
                      <IconButton
                        size="small"
                        aria-label="移除图片"
                        onClick={() =>
                          setImages((prev) =>
                            prev.filter((item) => item.file_id !== img.file_id),
                          )
                        }
                        sx={{
                          position: "absolute",
                          top: 2,
                          right: 2,
                          bgcolor: "rgba(0,0,0,0.6)",
                          color: "#fff",
                          p: 0.25,
                          "&:hover": { bgcolor: "rgba(0,0,0,0.8)" },
                        }}
                      >
                        <CloseRoundedIcon sx={{ fontSize: 14 }} />
                      </IconButton>
                    </Box>
                    <Button
                      size="small"
                      fullWidth
                      onClick={() => {
                        setEditorTab("edit");
                        insertMarkdownSnippet(
                          `\n![${img.filename || "图片"}](${img.url})\n`,
                          "",
                          "",
                        );
                      }}
                      sx={{ fontSize: "0.72rem", py: 0.25, borderRadius: 0 }}
                    >
                      插正文
                    </Button>
                  </Box>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      </AdaptiveDialog>
    </Stack>
  );
}
