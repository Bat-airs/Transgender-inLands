import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Divider from "@mui/material/Divider";
import Grid from "@mui/material/Grid";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { Theme } from "@mui/material/styles";

export type ProductSkeletonVariant =
  | "directory"
  | "feed"
  | "postDetail"
  | "memorial"
  | "meet"
  | "chat"
  | "quiz"
  | "account"
  | "login"
  | "coins"
  | "tickets"
  | "profile"
  | "themes"
  | "admin";

export function getProductSkeletonVariant(pathname: string): ProductSkeletonVariant {
  if (pathname.startsWith("/feed/")) return "postDetail";
  if (pathname === "/feed" || pathname.startsWith("/bookmarks")) return "feed";
  if (pathname.startsWith("/memorial")) return "memorial";
  if (pathname.startsWith("/meet")) return "meet";
  if (pathname.startsWith("/chat")) return "chat";
  if (pathname.startsWith("/gate")) return "quiz";
  if (pathname.startsWith("/account")) return "account";
  if (pathname.startsWith("/login")) return "login";
  if (pathname.startsWith("/coins")) return "coins";
  if (pathname.startsWith("/tickets")) return "tickets";
  if (pathname.startsWith("/u/")) return "profile";
  if (pathname.startsWith("/themes")) return "themes";
  if (pathname.startsWith("/admin")) return "admin";
  return "directory";
}

const blockRadius = (theme: Theme) =>
  `${Math.min(Number(theme.shape.borderRadius) || 0, 12)}px`;
const mediaRadius = (theme: Theme) =>
  `${Math.min(Number(theme.shape.borderRadius) || 0, 14)}px`;
const pillRadius = (theme: Theme) => {
  const base = Number(theme.shape.borderRadius) || 0;
  if (base === 0) return "0px";
  if (base <= 4) return "4px";
  return "9999px";
};

export function ProductPageSkeleton({
  reducedMotion = false,
  variant = "directory",
}: {
  reducedMotion?: boolean;
  variant?: ProductSkeletonVariant;
}) {
  const anim = reducedMotion ? false : "wave";
  const isChat = variant === "chat";

  return (
    <Box
      role="status"
      aria-busy="true"
      aria-label="页面加载中"
      sx={
        isChat
          ? {
              flex: 1,
              minHeight: 0,
              width: "100%",
              height: "100%",
              display: "flex",
              flexDirection: "column",
            }
          : undefined
      }
    >
      <Box
        aria-hidden="true"
        sx={
          isChat
            ? {
                flex: 1,
                minHeight: 0,
                width: "100%",
                height: "100%",
                display: "flex",
                flexDirection: "column",
              }
            : undefined
        }
      >
        {variant === "feed" ? (
          <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={2}
              sx={{ alignItems: { xs: "flex-start", sm: "center" }, justifyContent: "space-between" }}
            >
              <Box sx={{ width: { xs: "100%", sm: 320 } }}>
                <Typography variant="h4">
                  <Skeleton animation={anim} width={148} />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="90%" />
                </Typography>
              </Box>
              <Stack direction="row" spacing={1.25}>
                <Skeleton animation={anim} variant="rounded" width={92} height={36} sx={{ borderRadius: blockRadius }} />
                <Skeleton animation={anim} variant="rounded" width={108} height={36} sx={{ borderRadius: blockRadius }} />
              </Stack>
            </Stack>

            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
              {[76, 84, 84, 84, 84].map((w, i) => (
                <Skeleton
                  key={i}
                  animation={anim}
                  variant="rounded"
                  width={w}
                  height={32}
                  sx={{ borderRadius: pillRadius }}
                />
              ))}
            </Stack>

            <Card variant="outlined" sx={{ overflow: "hidden" }}>
              {[0, 1, 2].map((idx) => (
                <Box key={idx}>
                  {idx > 0 && <Divider />}
                  <Box sx={{ px: { xs: 2, sm: 2.5 }, py: 2 }}>
                    <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                      <Skeleton animation={anim} variant="circular" width={42} height={42} sx={{ flexShrink: 0 }} />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.75 }}>
                          <Skeleton animation={anim} variant="text" width={96} height={20} />
                          <Skeleton animation={anim} variant="text" width={128} height={18} />
                        </Stack>
                        <Typography variant="subtitle1">
                          <Skeleton animation={anim} width={idx === 1 ? "58%" : "72%"} />
                        </Typography>
                        <Typography variant="body2">
                          <Skeleton animation={anim} width="96%" />
                        </Typography>
                        <Typography variant="body2">
                          <Skeleton animation={anim} width={idx === 0 ? "80%" : "68%"} />
                        </Typography>
                        {idx === 0 && (
                          <Skeleton
                            animation={anim}
                            variant="rounded"
                            height={210}
                            sx={{ mt: 1.25, borderRadius: mediaRadius }}
                          />
                        )}
                        <Stack direction="row" spacing={2} sx={{ mt: 1.5 }}>
                          <Skeleton animation={anim} variant="rounded" width={48} height={24} sx={{ borderRadius: blockRadius }} />
                          <Skeleton animation={anim} variant="rounded" width={32} height={24} sx={{ borderRadius: blockRadius }} />
                        </Stack>
                      </Box>
                    </Stack>
                  </Box>
                </Box>
              ))}
            </Card>
          </Stack>
        ) : variant === "postDetail" ? (
          <Stack spacing={2} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
              <Skeleton animation={anim} variant="circular" width={32} height={32} />
              <Typography variant="h6">
                <Skeleton animation={anim} width={64} />
              </Typography>
            </Stack>

            <Card variant="outlined" sx={{ overflow: "hidden" }}>
              <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2.5, pb: 2 }}>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 2 }}>
                  <Skeleton animation={anim} variant="circular" width={44} height={44} />
                  <Box sx={{ flex: 1 }}>
                    <Skeleton animation={anim} variant="text" width={132} height={22} />
                    <Skeleton animation={anim} variant="text" width={104} height={18} />
                  </Box>
                </Stack>
                <Typography variant="h5" sx={{ mb: 1.25 }}>
                  <Skeleton animation={anim} width="70%" />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="100%" />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="94%" />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="78%" />
                </Typography>
                <Skeleton
                  animation={anim}
                  variant="rounded"
                  height={240}
                  sx={{ mt: 2, borderRadius: mediaRadius }}
                />
                <Skeleton animation={anim} variant="text" width={170} height={20} sx={{ mt: 2 }} />
              </Box>

              <Divider />

              <Box sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <Skeleton animation={anim} variant="circular" width={40} height={40} />
                  <Skeleton animation={anim} variant="text" sx={{ flex: 1 }} height={28} />
                  <Skeleton animation={anim} variant="rounded" width={72} height={36} sx={{ borderRadius: pillRadius }} />
                </Stack>
              </Box>

              <Divider />

              {[0, 1].map((idx) => (
                <Box key={idx}>
                  {idx > 0 && <Divider />}
                  <Box sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
                    <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
                      <Skeleton animation={anim} variant="circular" width={38} height={38} />
                      <Box sx={{ flex: 1 }}>
                        <Skeleton animation={anim} variant="text" width={160} height={20} />
                        <Skeleton animation={anim} variant="text" width="88%" height={20} />
                        <Skeleton animation={anim} variant="text" width="62%" height={20} />
                      </Box>
                    </Stack>
                  </Box>
                </Box>
              ))}
            </Card>
          </Stack>
        ) : variant === "chat" ? (
          /* 全视口双栏聊天骨架（与 /chat 的 320px + 1fr 布局严格对齐） */
          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              width: "100%",
              height: "100%",
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "320px 1fr" },
              overflow: "hidden",
            }}
          >
            {/* 左侧会话列表 */}
            <Box
              sx={{
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
                borderRight: { md: "1px solid" },
                borderColor: "divider",
              }}
            >
              <Box
                sx={{
                  height: 60,
                  px: 2.25,
                  display: "flex",
                  alignItems: "center",
                  borderBottom: "1px solid",
                  borderColor: "divider",
                  flexShrink: 0,
                }}
              >
                <Skeleton animation={anim} variant="text" width={72} height={26} />
              </Box>
              <Stack spacing={1} sx={{ p: 1.5, flex: 1 }}>
                {[0, 1, 2, 3, 4].map((idx) => (
                  <Stack
                    key={idx}
                    direction="row"
                    spacing={1.5}
                    sx={{ p: 1, alignItems: "center" }}
                  >
                    <Skeleton animation={anim} variant="circular" width={42} height={42} sx={{ flexShrink: 0 }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                        <Skeleton animation={anim} variant="text" width="46%" height={20} />
                        <Skeleton animation={anim} variant="text" width={36} height={16} />
                      </Stack>
                      <Skeleton animation={anim} variant="text" width="78%" height={18} />
                    </Box>
                  </Stack>
                ))}
              </Stack>
            </Box>

            {/* 右侧消息流 */}
            <Box
              sx={{
                display: { xs: "none", md: "flex" },
                flexDirection: "column",
                minHeight: 0,
                height: "100%",
              }}
            >
              <Stack
                direction="row"
                spacing={1.5}
                sx={{
                  height: 60,
                  px: 2.5,
                  alignItems: "center",
                  borderBottom: "1px solid",
                  borderColor: "divider",
                  flexShrink: 0,
                }}
              >
                <Skeleton animation={anim} variant="circular" width={36} height={36} />
                <Box sx={{ flex: 1 }}>
                  <Skeleton animation={anim} variant="text" width={120} height={22} />
                </Box>
                <Skeleton animation={anim} variant="circular" width={32} height={32} />
              </Stack>

              <Stack spacing={2.25} sx={{ flex: 1, p: 3, justifyContent: "flex-end" }}>
                <Stack direction="row" spacing={1.25} sx={{ alignItems: "flex-end" }}>
                  <Skeleton animation={anim} variant="circular" width={32} height={32} />
                  <Skeleton animation={anim} variant="rounded" width="42%" height={54} sx={{ borderRadius: mediaRadius }} />
                </Stack>
                <Stack direction="row" sx={{ justifyContent: "flex-end" }}>
                  <Skeleton animation={anim} variant="rounded" width="36%" height={44} sx={{ borderRadius: mediaRadius }} />
                </Stack>
                <Stack direction="row" spacing={1.25} sx={{ alignItems: "flex-end" }}>
                  <Skeleton animation={anim} variant="circular" width={32} height={32} />
                  <Skeleton animation={anim} variant="rounded" width="52%" height={68} sx={{ borderRadius: mediaRadius }} />
                </Stack>
                <Stack direction="row" sx={{ justifyContent: "flex-end" }}>
                  <Skeleton animation={anim} variant="rounded" width="28%" height={40} sx={{ borderRadius: mediaRadius }} />
                </Stack>
              </Stack>

              <Stack
                direction="row"
                spacing={1.5}
                sx={{
                  px: 2.5,
                  py: 1.5,
                  alignItems: "center",
                  borderTop: "1px solid",
                  borderColor: "divider",
                  flexShrink: 0,
                }}
              >
                <Skeleton animation={anim} variant="rounded" height={42} sx={{ flex: 1, borderRadius: blockRadius }} />
                <Skeleton animation={anim} variant="rounded" width={80} height={42} sx={{ borderRadius: blockRadius }} />
              </Stack>
            </Box>
          </Box>
        ) : variant === "meet" ? (
          /* 漂流瓶：标题 + 安全提示条 + 扔瓶表单卡 + 漂流瓶列表 */
          <Stack spacing={3}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={132} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width={280} />
              </Typography>
            </Box>

            <Skeleton
              animation={anim}
              variant="rounded"
              height={112}
              sx={{ borderRadius: blockRadius }}
            />

            <Card variant="outlined">
              <CardContent>
                <Stack spacing={2}>
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                    <Skeleton animation={anim} variant="rounded" width={140} height={40} sx={{ borderRadius: blockRadius }} />
                    <Skeleton animation={anim} variant="rounded" width={150} height={40} sx={{ borderRadius: blockRadius }} />
                    <Skeleton animation={anim} variant="rounded" width={180} height={40} sx={{ borderRadius: blockRadius }} />
                  </Stack>
                  <Skeleton animation={anim} variant="rounded" height={96} sx={{ borderRadius: blockRadius }} />
                  <Skeleton animation={anim} variant="rounded" width={116} height={38} sx={{ borderRadius: blockRadius }} />
                </Stack>
              </CardContent>
            </Card>

            <Stack spacing={2}>
              {[0, 1, 2].map((idx) => (
                <Card key={idx} variant="outlined">
                  <CardContent>
                    <Stack direction="row" spacing={1.25} sx={{ mb: 1.25, alignItems: "center" }}>
                      <Skeleton animation={anim} variant="rounded" width={76} height={24} sx={{ borderRadius: pillRadius }} />
                      <Skeleton animation={anim} variant="text" width={168} height={18} />
                    </Stack>
                    <Typography variant="body2">
                      <Skeleton animation={anim} width={idx === 1 ? "78%" : "92%"} />
                    </Typography>
                    <Typography variant="body2">
                      <Skeleton animation={anim} width="54%" />
                    </Typography>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          </Stack>
        ) : variant === "coins" ? (
          /* 鱼板币：标题 + 余额与签到卡片 + 最近流水列表卡片 */
          <Stack spacing={3}>
            <Typography variant="h4">
              <Skeleton animation={anim} width={112} />
            </Typography>

            <Card variant="outlined">
              <CardContent>
                <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                  <Box>
                    <Skeleton animation={anim} variant="text" width={72} height={20} />
                    <Skeleton animation={anim} variant="text" width={96} height={52} />
                  </Box>
                  <Skeleton animation={anim} variant="rounded" width={128} height={40} sx={{ borderRadius: blockRadius }} />
                </Stack>
              </CardContent>
            </Card>

            <Card variant="outlined">
              <CardContent>
                <Skeleton animation={anim} variant="text" width={88} height={26} sx={{ mb: 1.5 }} />
                <Stack divider={<Divider />} spacing={1.5}>
                  {[0, 1, 2, 3].map((idx) => (
                    <Stack key={idx} direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                      <Box sx={{ flex: 1 }}>
                        <Skeleton animation={anim} variant="text" width={164} height={20} />
                        <Skeleton animation={anim} variant="text" width={120} height={16} />
                      </Box>
                      <Skeleton animation={anim} variant="text" width={72} height={22} />
                    </Stack>
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        ) : variant === "tickets" ? (
          /* 工单支持：标题 + 提交工单表单卡 + 历史工单列表 */
          <Stack spacing={3}>
            <Typography variant="h4">
              <Skeleton animation={anim} width={132} />
            </Typography>

            <Card variant="outlined">
              <CardContent>
                <Stack spacing={2}>
                  <Skeleton animation={anim} variant="rounded" height={40} sx={{ borderRadius: blockRadius }} />
                  <Skeleton animation={anim} variant="rounded" height={96} sx={{ borderRadius: blockRadius }} />
                  <Skeleton animation={anim} variant="rounded" width={104} height={38} sx={{ borderRadius: blockRadius }} />
                </Stack>
              </CardContent>
            </Card>

            <Stack spacing={1.5}>
              {[0, 1, 2].map((idx) => (
                <Card key={idx} variant="outlined">
                  <CardContent>
                    <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                      <Box sx={{ flex: 1 }}>
                        <Skeleton animation={anim} variant="text" width="46%" height={24} />
                        <Skeleton animation={anim} variant="text" width="32%" height={18} />
                      </Box>
                      <Skeleton animation={anim} variant="rounded" width={64} height={24} sx={{ borderRadius: pillRadius }} />
                    </Stack>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          </Stack>
        ) : variant === "profile" ? (
          /* 用户公开主页：大头像头卡 + 个人主页内容卡 */
          <Stack spacing={3}>
            <Card variant="outlined">
              <CardContent>
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={2}
                  sx={{ alignItems: { xs: "flex-start", sm: "center" }, justifyContent: "space-between" }}
                >
                  <Stack direction="row" spacing={2} sx={{ alignItems: "center", flex: 1 }}>
                    <Skeleton animation={anim} variant="circular" width={64} height={64} sx={{ flexShrink: 0 }} />
                    <Box sx={{ flex: 1 }}>
                      <Skeleton animation={anim} variant="text" width={148} height={28} />
                      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                        <Skeleton animation={anim} variant="rounded" width={72} height={22} sx={{ borderRadius: pillRadius }} />
                        <Skeleton animation={anim} variant="rounded" width={56} height={22} sx={{ borderRadius: pillRadius }} />
                      </Stack>
                    </Box>
                  </Stack>
                  <Skeleton animation={anim} variant="rounded" width={116} height={38} sx={{ borderRadius: blockRadius }} />
                </Stack>

                <Divider sx={{ my: 2 }} />
                <Typography variant="body1">
                  <Skeleton animation={anim} width="90%" />
                </Typography>
                <Typography variant="body1">
                  <Skeleton animation={anim} width="64%" />
                </Typography>
              </CardContent>
            </Card>

            <Card variant="outlined">
              <CardContent>
                <Skeleton animation={anim} variant="text" width={92} height={24} sx={{ mb: 1.5 }} />
                <Typography variant="body2">
                  <Skeleton animation={anim} width="96%" />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="84%" />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="72%" />
                </Typography>
              </CardContent>
            </Card>
          </Stack>
        ) : variant === "memorial" ? (
          /* 纪念墙：标题 + 垂直悼念卡片列表 */
          <Stack spacing={3}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={116} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width={240} />
              </Typography>
            </Box>
            <Stack spacing={2}>
              {[0, 1, 2].map((idx) => (
                <Card key={idx} variant="outlined">
                  <CardContent>
                    <Typography variant="h6">
                      <Skeleton animation={anim} width={180} />
                    </Typography>
                    <Typography variant="body2" sx={{ mt: 1 }}>
                      <Skeleton animation={anim} width="94%" />
                    </Typography>
                    <Typography variant="body2">
                      <Skeleton animation={anim} width="72%" />
                    </Typography>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          </Stack>
        ) : variant === "themes" ? (
          /* 外观主题画廊：双列成套预设卡 + 自由混搭网格 + 色卡网格 */
          <Stack spacing={3.5}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={168} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width="62%" />
              </Typography>
            </Box>
            <Grid container spacing={2}>
              {[0, 1].map((idx) => (
                <Grid key={idx} size={{ xs: 12, sm: 6 }}>
                  <Card variant="outlined">
                    <CardContent>
                      <Skeleton animation={anim} variant="text" width={120} height={26} />
                      <Skeleton animation={anim} variant="text" width="80%" height={18} sx={{ mb: 1.5 }} />
                      <Skeleton animation={anim} variant="rounded" height={124} sx={{ borderRadius: mediaRadius }} />
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
            <Grid container spacing={1.5}>
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <Grid key={idx} size={{ xs: 6, sm: 4, md: 2 }}>
                  <Skeleton animation={anim} variant="rounded" height={76} sx={{ borderRadius: blockRadius }} />
                </Grid>
              ))}
            </Grid>
          </Stack>
        ) : variant === "login" ? (
          /* 登录页：居中 480px 卡片 */
          <Box sx={{ maxWidth: 480, mx: "auto", py: 3 }}>
            <Stack spacing={3}>
              <Box>
                <Typography variant="h4">
                  <Skeleton animation={anim} width={180} />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="94%" />
                </Typography>
                <Typography variant="body2">
                  <Skeleton animation={anim} width="72%" />
                </Typography>
              </Box>
              <Card variant="outlined">
                <CardContent>
                  <Stack spacing={2}>
                    <Skeleton animation={anim} variant="rounded" height={42} sx={{ borderRadius: blockRadius }} />
                    <Skeleton animation={anim} variant="rounded" height={44} sx={{ borderRadius: blockRadius }} />
                    <Skeleton animation={anim} variant="text" width="60%" height={18} sx={{ mx: "auto" }} />
                  </Stack>
                </CardContent>
              </Card>
            </Stack>
          </Box>
        ) : variant === "quiz" ? (
          <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={220} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width="76%" />
              </Typography>
            </Box>
            <Card variant="outlined">
              <CardContent>
                <Stack spacing={2}>
                  <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                    <Skeleton animation={anim} variant="text" width={110} height={22} />
                    <Skeleton animation={anim} variant="rounded" width={120} height={10} sx={{ borderRadius: pillRadius }} />
                  </Stack>
                  <Typography variant="subtitle1">
                    <Skeleton animation={anim} width="82%" />
                  </Typography>
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton
                      key={i}
                      animation={anim}
                      variant="rounded"
                      height={48}
                      sx={{ borderRadius: blockRadius }}
                    />
                  ))}
                  <Stack direction="row" spacing={1.5} sx={{ justifyContent: "flex-end", pt: 0.5 }}>
                    <Skeleton animation={anim} variant="rounded" width={116} height={38} sx={{ borderRadius: blockRadius }} />
                    <Skeleton animation={anim} variant="rounded" width={96} height={38} sx={{ borderRadius: blockRadius }} />
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        ) : variant === "account" ? (
          /* 我的资料与会话：头像表单卡 + 会话管理卡 */
          <Stack spacing={2.5}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={200} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width={320} />
              </Typography>
            </Box>
            <Card variant="outlined">
              <CardContent>
                <Stack spacing={2}>
                  <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
                    <Skeleton animation={anim} variant="circular" width={52} height={52} />
                    <Box sx={{ flex: 1 }}>
                      <Skeleton animation={anim} variant="text" width={160} height={24} />
                      <Skeleton animation={anim} variant="text" width={220} height={18} />
                    </Box>
                  </Stack>
                  <Grid container spacing={2}>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <Skeleton animation={anim} variant="rounded" height={44} sx={{ borderRadius: blockRadius }} />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <Skeleton animation={anim} variant="rounded" height={44} sx={{ borderRadius: blockRadius }} />
                    </Grid>
                  </Grid>
                  <Skeleton animation={anim} variant="rounded" height={96} sx={{ borderRadius: blockRadius }} />
                  <Skeleton animation={anim} variant="rounded" width={132} height={40} sx={{ borderRadius: blockRadius }} />
                </Stack>
              </CardContent>
            </Card>
            <Card variant="outlined">
              <CardContent>
                <Skeleton animation={anim} variant="text" width={112} height={24} sx={{ mb: 1.5 }} />
                <Stack spacing={1.25}>
                  <Skeleton animation={anim} variant="rounded" height={48} sx={{ borderRadius: blockRadius }} />
                  <Skeleton animation={anim} variant="rounded" height={48} sx={{ borderRadius: blockRadius }} />
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        ) : variant === "admin" ? (
          /* 管理后台：KPI 概览卡 + 列表管理面板 */
          <Stack spacing={3}>
            <Typography variant="h4">
              <Skeleton animation={anim} width={148} />
            </Typography>
            <Grid container spacing={2}>
              {[0, 1, 2, 3].map((idx) => (
                <Grid key={idx} size={{ xs: 6, md: 3 }}>
                  <Card variant="outlined">
                    <CardContent>
                      <Skeleton animation={anim} variant="text" width="55%" height={18} />
                      <Skeleton animation={anim} variant="text" width="42%" height={36} />
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
            <Card variant="outlined">
              <CardContent>
                <Stack divider={<Divider />} spacing={1.5}>
                  {[0, 1, 2, 3].map((idx) => (
                    <Stack key={idx} direction="row" spacing={2} sx={{ alignItems: "center" }}>
                      <Skeleton animation={anim} variant="text" width="28%" height={22} />
                      <Skeleton animation={anim} variant="text" width="44%" height={20} />
                      <Box sx={{ flex: 1 }} />
                      <Skeleton animation={anim} variant="rounded" width={72} height={28} sx={{ borderRadius: blockRadius }} />
                    </Stack>
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        ) : (
          /* directory (群岛名录) */
          <Stack spacing={3}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={164} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width="68%" />
              </Typography>
            </Box>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
              <Skeleton animation={anim} variant="rounded" width={180} height={40} sx={{ borderRadius: blockRadius }} />
              <Skeleton animation={anim} variant="rounded" width={88} height={32} sx={{ borderRadius: pillRadius }} />
            </Stack>
            <Grid container spacing={2}>
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <Grid key={idx} size={{ xs: 12, sm: 6, md: 4 }}>
                  <Card variant="outlined">
                    <CardContent>
                      <Stack direction="row" spacing={1.5} sx={{ mb: 1.5, alignItems: "center" }}>
                        <Skeleton animation={anim} variant="circular" width={42} height={42} />
                        <Box sx={{ flex: 1 }}>
                          <Skeleton animation={anim} variant="text" width="60%" />
                          <Skeleton animation={anim} variant="text" width="42%" />
                        </Box>
                      </Stack>
                      <Skeleton animation={anim} variant="text" width="92%" />
                      <Skeleton animation={anim} variant="text" width="74%" />
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Stack>
        )}
      </Box>
    </Box>
  );
}
