import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useSnackbar } from "notistack";
import Button from "@mui/material/Button";
import Tooltip from "@mui/material/Tooltip";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import BookmarkBorderRoundedIcon from "@mui/icons-material/BookmarkBorderRounded";
import BookmarkRoundedIcon from "@mui/icons-material/BookmarkRounded";
import { ApiClientError, backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";

export function PostEngagementActions({
  postId,
  initialLiked = false,
  initialLikeCount = 0,
  initialBookmarked = false,
  initialBookmarkCount = 0,
  onBookmarkChange,
}: {
  postId: string;
  initialLiked?: boolean;
  initialLikeCount?: number;
  initialBookmarked?: boolean;
  initialBookmarkCount?: number;
  onBookmarkChange?: (bookmarked: boolean) => void;
}) {
  const session = useAppSession();
  const navigate = useNavigate();
  const { enqueueSnackbar } = useSnackbar();

  const [liked, setLiked] = useState(initialLiked);
  const [likeCount, setLikeCount] = useState(initialLikeCount);
  const [likeBusy, setLikeBusy] = useState(false);

  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [bookmarkCount, setBookmarkCount] = useState(initialBookmarkCount);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);

  useEffect(() => {
    setLiked(initialLiked);
    setLikeCount(initialLikeCount);
  }, [postId, initialLiked, initialLikeCount]);

  useEffect(() => {
    setBookmarked(initialBookmarked);
    setBookmarkCount(initialBookmarkCount);
  }, [postId, initialBookmarked, initialBookmarkCount]);

  const handleToggleLike = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!session) {
      enqueueSnackbar("请先登录后点赞", { variant: "info" });
      navigate(`/login?callbackUrl=${encodeURIComponent(`/feed/${postId}`)}`);
      return;
    }
    if (!hasPermission(session, RBAC_PERMS.POSTS_WRITE)) {
      enqueueSnackbar("完成准入答题后即可点赞互动", { variant: "warning" });
      navigate(`/gate?from=${encodeURIComponent(`/feed/${postId}`)}`);
      return;
    }
    if (likeBusy) return;

    const prevLiked = liked;
    const prevCount = likeCount;
    const nextLiked = !prevLiked;
    setLiked(nextLiked);
    setLikeCount(Math.max(0, prevCount + (nextLiked ? 1 : -1)));
    setLikeBusy(true);
    try {
      const res = await backendRequest<{ liked: boolean; like_count: number }>(
        `posts/${encodeURIComponent(postId)}/like`,
        { method: nextLiked ? "POST" : "DELETE" },
      );
      setLiked(res.liked);
      setLikeCount(res.like_count);
    } catch (err) {
      setLiked(prevLiked);
      setLikeCount(prevCount);
      enqueueSnackbar(
        err instanceof ApiClientError ? err.detail || err.message : "操作失败，请稍后重试",
        { variant: "error" },
      );
    } finally {
      setLikeBusy(false);
    }
  };

  const handleToggleBookmark = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!session) {
      enqueueSnackbar("请先登录后收藏书签", { variant: "info" });
      navigate(`/login?callbackUrl=${encodeURIComponent(`/feed/${postId}`)}`);
      return;
    }
    if (bookmarkBusy) return;

    const prevBookmarked = bookmarked;
    const prevCount = bookmarkCount;
    const nextBookmarked = !prevBookmarked;
    setBookmarked(nextBookmarked);
    setBookmarkCount(Math.max(0, prevCount + (nextBookmarked ? 1 : -1)));
    setBookmarkBusy(true);
    try {
      const res = await backendRequest<{ bookmarked: boolean; bookmark_count: number }>(
        `posts/${encodeURIComponent(postId)}/bookmark`,
        { method: nextBookmarked ? "POST" : "DELETE" },
      );
      setBookmarked(res.bookmarked);
      setBookmarkCount(res.bookmark_count);
      onBookmarkChange?.(res.bookmarked);
      enqueueSnackbar(res.bookmarked ? "已加入我的书签" : "已从书签移除", {
        variant: "success",
      });
    } catch (err) {
      setBookmarked(prevBookmarked);
      setBookmarkCount(prevCount);
      enqueueSnackbar(
        err instanceof ApiClientError ? err.detail || err.message : "操作失败，请稍后重试",
        { variant: "error" },
      );
    } finally {
      setBookmarkBusy(false);
    }
  };

  return (
    <>
      <Tooltip title={liked ? "取消点赞" : "点赞"}>
        <Button
          size="small"
          color="inherit"
          aria-pressed={liked}
          aria-label={liked ? "取消点赞" : "点赞"}
          onClick={handleToggleLike}
          startIcon={
            liked ? (
              <FavoriteRoundedIcon sx={{ fontSize: 18 }} />
            ) : (
              <FavoriteBorderRoundedIcon sx={{ fontSize: 18 }} />
            )
          }
          sx={{
            minWidth: 0,
            px: 1,
            color: liked ? "error.main" : "text.secondary",
            "&:hover": { color: "error.main" },
          }}
        >
          {likeCount}
        </Button>
      </Tooltip>

      <Tooltip title={bookmarked ? "取消书签" : "加入书签"}>
        <Button
          size="small"
          color="inherit"
          aria-pressed={bookmarked}
          aria-label={bookmarked ? "取消书签" : "加入书签"}
          onClick={handleToggleBookmark}
          startIcon={
            bookmarked ? (
              <BookmarkRoundedIcon sx={{ fontSize: 18 }} />
            ) : (
              <BookmarkBorderRoundedIcon sx={{ fontSize: 18 }} />
            )
          }
          sx={{
            minWidth: 0,
            px: 1,
            color: bookmarked ? "primary.main" : "text.secondary",
            "&:hover": { color: "primary.main" },
          }}
        >
          {bookmarkCount}
        </Button>
      </Tooltip>
    </>
  );
}
