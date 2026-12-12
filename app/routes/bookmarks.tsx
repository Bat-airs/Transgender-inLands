import { useEffect, useState } from "react";
import {
  Link,
  redirect,
  useLoaderData,
  useNavigate,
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
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import BookmarkBorderRoundedIcon from "@mui/icons-material/BookmarkBorderRounded";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import ExploreOutlinedIcon from "@mui/icons-material/ExploreOutlined";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { MarkdownView } from "~/components/MarkdownView";
import { PostEngagementActions } from "~/components/PostEngagementActions";
import {
  formatHandle,
  formatRelativeTime,
  type PostBoard,
  type PostItem,
} from "~/lib/posts-shared";

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/bookmarks");

  const data = await backendServerGet<{ items: PostItem[]; boards: PostBoard[] }>(
    "bookmarks",
    session.accessToken,
  ).catch(() => ({ items: [] as PostItem[], boards: [] as PostBoard[] }));

  return {
    items: data.items ?? [],
    boards: data.boards ?? [],
    serverNow: Math.floor(Date.now() / 1000),
  };
}

export default function BookmarksPage() {
  const { items: initialItems, boards, serverNow } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const { enqueueSnackbar } = useSnackbar();
  const [items, setItems] = useState<PostItem[]>(initialItems);

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  const boardNameMap = new Map(boards.map((b) => [b.key, b.name]));

  const handleSharePost = async (e: React.MouseEvent, postId: string) => {
    e.stopPropagation();
    const url = `${window.location.origin}/feed/${postId}`;
    try {
      await navigator.clipboard.writeText(url);
      enqueueSnackbar("已复制帖子链接", { variant: "success" });
    } catch {
      enqueueSnackbar(url, { variant: "info" });
    }
  };

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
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
            我的书签
          </Typography>
          <Typography variant="body2" color="text.secondary">
            你收藏的广场动态会保存在这里，仅自己可见，随时回顾或取消收藏。
          </Typography>
        </Box>
        <Chip
          variant="outlined"
          icon={<BookmarkBorderRoundedIcon fontSize="small" />}
          label={`共 ${items.length} 条收藏`}
        />
      </Stack>

      {items.length === 0 ? (
        <Card variant="outlined">
          <CardContent sx={{ py: 7, textAlign: "center" }}>
            <BookmarkBorderRoundedIcon
              sx={{ fontSize: 44, color: "text.disabled", mb: 1.25 }}
            />
            <Typography variant="h6" gutterBottom sx={{ fontWeight: 700 }}>
              还没有收藏任何书签
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
              在广场看到有用的医疗经验、攻略或喜欢的动态时，点一下书签图标就能存进这里。
            </Typography>
            <Button
              component={Link}
              to="/feed"
              variant="contained"
              startIcon={<ExploreOutlinedIcon fontSize="small" />}
            >
              去广场逛逛
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card variant="outlined" sx={{ overflow: "hidden" }}>
          {items.map((p, idx) => {
            const authorLabel = p.author_name || "匿名成员";
            const handle = formatHandle(p.author_handle, p.user_id);
            const boardLabel = boardNameMap.get(p.board) ?? p.board;

            return (
              <Box key={p.post_id}>
                {idx > 0 && <Divider />}
                <Box
                  onClick={() => navigate(`/feed/${p.post_id}`)}
                  sx={{
                    px: { xs: 2, sm: 2.5 },
                    py: 2,
                    cursor: "pointer",
                    transition: "background-color 140ms ease",
                    "&:hover": { bgcolor: "action.hover" },
                  }}
                >
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                    <Avatar
                      component={Link}
                      to={`/u/${p.user_id}`}
                      src={p.avatar ?? undefined}
                      alt={authorLabel}
                      onClick={(e: React.MouseEvent) => e.stopPropagation()}
                      sx={{
                        width: 42,
                        height: 42,
                        flexShrink: 0,
                        textDecoration: "none",
                      }}
                    >
                      {authorLabel.slice(0, 1).toUpperCase()}
                    </Avatar>

                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack
                        direction="row"
                        spacing={0.75}
                        sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.5 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Typography
                          component={Link}
                          to={`/u/${p.user_id}`}
                          variant="subtitle2"
                          sx={{
                            fontWeight: 700,
                            color: "text.primary",
                            textDecoration: "none",
                            "&:hover": { textDecoration: "underline" },
                          }}
                        >
                          {authorLabel}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" noWrap>
                          {handle}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          ·
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {formatRelativeTime(p.created_at, serverNow)}
                        </Typography>
                        <Chip
                          size="small"
                          label={boardLabel}
                          variant="outlined"
                          sx={{ height: 20, fontSize: "0.72rem" }}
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
                          {p.images.slice(0, 4).map((img) => (
                            <Box
                              key={img.file_id}
                              sx={{
                                bgcolor: "action.hover",
                                aspectRatio: p.images.length === 1 ? "16 / 9" : "4 / 3",
                                maxHeight: p.images.length === 1 ? 360 : 200,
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
                              component={Link}
                              to={`/feed?tag=${encodeURIComponent(t)}`}
                              size="small"
                              label={`#${t}`}
                              clickable
                              variant="outlined"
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
                          initialBookmarked={p.bookmarked ?? true}
                          initialBookmarkCount={p.bookmark_count ?? 1}
                          onBookmarkChange={(stillBookmarked) => {
                            if (!stillBookmarked) {
                              setItems((prev) => prev.filter((item) => item.post_id !== p.post_id));
                            }
                          }}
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
    </Stack>
  );
}
