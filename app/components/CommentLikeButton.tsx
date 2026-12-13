import { memo, useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useSnackbar } from "notistack";
import Button from "@mui/material/Button";
import Tooltip from "@mui/material/Tooltip";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import { ApiClientError, backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";

export interface CommentLikeButtonProps {
  postId: string;
  cmtId: string;
  initialLiked?: boolean;
  initialLikeCount?: number;
  compact?: boolean;
}

export const CommentLikeButton = memo(function CommentLikeButton({
  postId,
  cmtId,
  initialLiked = false,
  initialLikeCount = 0,
  compact = false,
}: CommentLikeButtonProps) {
  const session = useAppSession();
  const navigate = useNavigate();
  const location = useLocation();
  const { enqueueSnackbar } = useSnackbar();

  const [liked, setLiked] = useState(initialLiked);
  const [likeCount, setLikeCount] = useState(initialLikeCount);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setLiked(initialLiked);
  }, [initialLiked, cmtId]);

  useEffect(() => {
    setLikeCount(initialLikeCount);
  }, [initialLikeCount, cmtId]);

  const handleToggle = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!session) {
        enqueueSnackbar("请先登录后再点赞评论", { variant: "info" });
        navigate(`/login?callbackUrl=${encodeURIComponent(location.pathname + location.search)}`);
        return;
      }
      if (!hasPermission(session, RBAC_PERMS.POSTS_WRITE)) {
        enqueueSnackbar("通过准入答题成为正式成员后即可点赞评论", { variant: "warning" });
        return;
      }
      if (pending) return;

      const prevLiked = liked;
      const prevCount = likeCount;
      const nextLiked = !prevLiked;
      setLiked(nextLiked);
      setLikeCount(Math.max(0, prevCount + (nextLiked ? 1 : -1)));
      setPending(true);
      try {
        const res = await backendRequest<{ liked: boolean; like_count: number }>(
          `posts/${postId}/comments/${cmtId}/like`,
          { method: nextLiked ? "POST" : "DELETE" },
        );
        setLiked(Boolean(res.liked));
        if (typeof res.like_count === "number") {
          setLikeCount(res.like_count);
        }
      } catch (err) {
        setLiked(prevLiked);
        setLikeCount(prevCount);
        const msg =
          err instanceof ApiClientError ? err.message : "操作失败，请稍后重试";
        enqueueSnackbar(msg, { variant: "error" });
      } finally {
        setPending(false);
      }
    },
    [cmtId, enqueueSnackbar, likeCount, liked, location.pathname, location.search, navigate, pending, postId, session],
  );

  const iconSize = compact ? 15 : 16;

  return (
    <Tooltip title={liked ? "取消点赞" : "点赞评论"}>
      <Button
        size="small"
        color="inherit"
        disabled={pending}
        aria-pressed={liked}
        startIcon={
          liked ? (
            <FavoriteRoundedIcon sx={{ fontSize: iconSize }} />
          ) : (
            <FavoriteBorderRoundedIcon sx={{ fontSize: iconSize }} />
          )
        }
        onClick={handleToggle}
        sx={{
          minWidth: 0,
          px: 0.75,
          fontSize: compact ? "0.75rem" : "0.78rem",
          color: liked ? "error.main" : "text.secondary",
          "&:hover": { color: "error.main" },
        }}
      >
        {likeCount > 0 ? likeCount : "赞"}
      </Button>
    </Tooltip>
  );
});
