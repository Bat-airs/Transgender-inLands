import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Divider from "@mui/material/Divider";
import Grid from "@mui/material/Grid";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

export type ProductSkeletonVariant =
  | "directory"
  | "feed"
  | "postDetail"
  | "quiz"
  | "form"
  | "detail";

export function getProductSkeletonVariant(pathname: string): ProductSkeletonVariant {
  if (pathname.startsWith("/feed/")) return "postDetail";
  if (pathname === "/feed") return "feed";
  if (pathname.startsWith("/gate")) return "quiz";
  if (pathname.startsWith("/account") || pathname.startsWith("/login")) return "form";
  if (
    pathname.startsWith("/u/") ||
    pathname.startsWith("/chat") ||
    pathname.startsWith("/meet") ||
    pathname.startsWith("/coins") ||
    pathname.startsWith("/tickets")
  ) {
    return "detail";
  }
  return "directory";
}

export function ProductPageSkeleton({
  reducedMotion = false,
  variant = "directory",
}: {
  reducedMotion?: boolean;
  variant?: ProductSkeletonVariant;
}) {
  const anim = reducedMotion ? false : "wave";

  return (
    <Box role="status" aria-busy="true" aria-label="页面加载中">
      <Box aria-hidden="true">
        {variant === "feed" ? (
          <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
            {/* Header + right buttons */}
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
                <Skeleton animation={anim} variant="rounded" width={92} height={36} sx={{ borderRadius: "12px" }} />
                <Skeleton animation={anim} variant="rounded" width={108} height={36} sx={{ borderRadius: "12px" }} />
              </Stack>
            </Stack>

            {/* Board filter chips */}
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
              {[76, 84, 84, 84, 84].map((w, i) => (
                <Skeleton
                  key={i}
                  animation={anim}
                  variant="rounded"
                  width={w}
                  height={32}
                  sx={{ borderRadius: "16px" }}
                />
              ))}
            </Stack>

            {/* X-style single-column timeline card */}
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
                            sx={{ mt: 1.25, borderRadius: "14px" }}
                          />
                        )}
                        <Stack direction="row" spacing={2} sx={{ mt: 1.5 }}>
                          <Skeleton animation={anim} variant="rounded" width={48} height={24} sx={{ borderRadius: "8px" }} />
                          <Skeleton animation={anim} variant="rounded" width={32} height={24} sx={{ borderRadius: "8px" }} />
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
                  sx={{ mt: 2, borderRadius: "14px" }}
                />
                <Skeleton animation={anim} variant="text" width={170} height={20} sx={{ mt: 2 }} />
              </Box>

              <Divider />

              {/* Inline reply bar placeholder */}
              <Box sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <Skeleton animation={anim} variant="circular" width={40} height={40} />
                  <Skeleton animation={anim} variant="text" sx={{ flex: 1 }} height={28} />
                  <Skeleton animation={anim} variant="rounded" width={72} height={36} sx={{ borderRadius: "9999px" }} />
                </Stack>
              </Box>

              <Divider />

              {/* Threaded comment preview rows */}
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
                    <Skeleton animation={anim} variant="rounded" width={120} height={10} sx={{ borderRadius: "9999px" }} />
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
                      sx={{ borderRadius: "12px" }}
                    />
                  ))}
                  <Stack direction="row" spacing={1.5} sx={{ justifyContent: "flex-end", pt: 0.5 }}>
                    <Skeleton animation={anim} variant="rounded" width={116} height={38} sx={{ borderRadius: "12px" }} />
                    <Skeleton animation={anim} variant="rounded" width={96} height={38} sx={{ borderRadius: "12px" }} />
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        ) : variant === "form" ? (
          <Stack spacing={2.5}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={200} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width={340} />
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
                  <Skeleton animation={anim} variant="rounded" height={48} sx={{ borderRadius: "12px" }} />
                  <Skeleton animation={anim} variant="rounded" height={48} sx={{ borderRadius: "12px" }} />
                  <Skeleton animation={anim} variant="rounded" height={96} sx={{ borderRadius: "12px" }} />
                  <Skeleton animation={anim} variant="rounded" width={132} height={40} sx={{ borderRadius: "12px" }} />
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        ) : variant === "detail" ? (
          <Stack spacing={2.5}>
            <Box>
              <Typography variant="h4">
                <Skeleton animation={anim} width={180} />
              </Typography>
              <Typography variant="body2">
                <Skeleton animation={anim} width={300} />
              </Typography>
            </Box>
            <Card variant="outlined">
              <CardContent>
                <Stack direction="row" spacing={2} sx={{ mb: 2, alignItems: "center" }}>
                  <Skeleton animation={anim} variant="circular" width={56} height={56} />
                  <Box sx={{ flex: 1 }}>
                    <Skeleton animation={anim} variant="text" width="35%" height={26} />
                    <Skeleton animation={anim} variant="text" width="52%" height={20} />
                  </Box>
                </Stack>
                <Skeleton animation={anim} variant="rounded" height={140} sx={{ borderRadius: "12px" }} />
              </CardContent>
            </Card>
          </Stack>
        ) : (
          /* directory (群岛名录 / 纪念墙) */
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
              <Skeleton animation={anim} variant="rounded" width={180} height={40} sx={{ borderRadius: "12px" }} />
              <Skeleton animation={anim} variant="rounded" width={88} height={32} sx={{ borderRadius: "16px" }} />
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
