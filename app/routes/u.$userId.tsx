import { useState } from "react";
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
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { MarkdownView } from "~/components/MarkdownView";

interface PublicProfileDetail {
  user_id: string;
  name: string | null;
  display_name: string | null;
  avatar: string | null;
  city: string;
  region: string;
  bio: string;
  gender_label?: string;
  hrt_start?: string;
  birthday?: string;
  twitter?: string;
  home_md?: string;
  offline: boolean;
  is_self: boolean;
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const userId = params.userId ?? "";
  if (!isProjectIdentifier(userId, "user")) {
    throw new Response("无效的用户标识符", { status: 404 });
  }
  const session = await getServerSession(request).catch(() => null);
  try {
    const profile = await backendServerGet<PublicProfileDetail>(
      `profiles/${userId}`,
      session?.accessToken,
    );
    return { profile };
  } catch {
    throw new Response("未找到该用户资料", { status: 404 });
  }
}

export default function UserProfilePage() {
  const { profile } = useLoaderData<typeof loader>();
  const session = useAppSession();
  const navigate = useNavigate();
  const { enqueueSnackbar } = useSnackbar();
  const [startingChat, setStartingChat] = useState(false);

  const title = profile.display_name ?? profile.name ?? "群岛成员";
  const isSelf = profile.is_self || session?.user.user_id === profile.user_id;

  const handleStartChat = async () => {
    if (startingChat) return;
    setStartingChat(true);
    try {
      const res = await backendRequest<{ conv_id: string }>("chat/conversations", {
        method: "POST",
        body: { target_user_id: profile.user_id },
      });
      navigate(`/chat?conv=${encodeURIComponent(res.conv_id)}`);
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "发起聊天失败", {
        variant: "error",
      });
    } finally {
      setStartingChat(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Card variant="outlined">
        <CardContent>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={2.5}
            sx={{ alignItems: { sm: "center" } }}
          >
            <Avatar src={profile.avatar ?? undefined} alt={title} sx={{ width: 72, height: 72 }}>
              {title.slice(0, 1)}
            </Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <Typography variant="h5" sx={{ fontWeight: 700 }}>
                  {title}
                </Typography>
                {profile.gender_label && <Chip size="small" label={profile.gender_label} />}
                {profile.offline && <Chip size="small" color="warning" label="已隐藏联系方式" />}
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {[profile.city, profile.region].filter(Boolean).join(" · ") || "地区未填"}
                {profile.hrt_start ? ` · HRT 始于 ${profile.hrt_start}` : ""}
                {profile.twitter ? ` · X @${profile.twitter}` : ""}
              </Typography>
            </Box>

            <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
              {isSelf ? (
                <Button
                  component={Link}
                  to="/account"
                  variant="outlined"
                  startIcon={<EditOutlinedIcon fontSize="small" />}
                >
                  编辑我的资料
                </Button>
              ) : session ? (
                hasPermission(session, RBAC_PERMS.CHAT_USE) ? (
                  <Button
                    variant="contained"
                    disabled={startingChat}
                    startIcon={
                      startingChat ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : (
                        <ChatBubbleOutlineRoundedIcon fontSize="small" />
                      )
                    }
                    onClick={handleStartChat}
                  >
                    {startingChat ? "正在进入..." : "发起聊天"}
                  </Button>
                ) : (
                  <Button
                    component={Link}
                    to={`/gate?from=${encodeURIComponent(`/u/${profile.user_id}`)}`}
                    variant="outlined"
                    startIcon={<ChatBubbleOutlineRoundedIcon fontSize="small" />}
                  >
                    通过准入答题后聊
                  </Button>
                )
              ) : (
                <Button
                  component={Link}
                  to={`/login?callbackUrl=${encodeURIComponent(`/u/${profile.user_id}`)}`}
                  variant="contained"
                  startIcon={<ChatBubbleOutlineRoundedIcon fontSize="small" />}
                >
                  登录后发起聊天
                </Button>
              )}
            </Stack>
          </Stack>

          <Divider sx={{ my: 2 }} />
          <Typography variant="body1" sx={{ whiteSpace: "pre-wrap" }}>
            {profile.bio || "这位成员还没有填写简介。"}
          </Typography>
        </CardContent>
      </Card>

      {profile.home_md && (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="subtitle1" gutterBottom sx={{ fontWeight: 600 }}>
              个人主页
            </Typography>
            <MarkdownView content={profile.home_md} />
          </CardContent>
        </Card>
      )}
    </Stack>
  );
}
