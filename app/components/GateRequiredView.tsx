import { Link, useLocation } from "react-router";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import QuizOutlinedIcon from "@mui/icons-material/QuizOutlined";
import VerifiedUserOutlinedIcon from "@mui/icons-material/VerifiedUserOutlined";

export function GateRequiredView({
  featureName,
  description,
  compact = false,
}: {
  featureName: string;
  description?: string;
  compact?: boolean;
}) {
  const location = useLocation();
  const fromPath = `${location.pathname}${location.search}`;
  const gateHref = fromPath && fromPath !== "/" ? `/gate?from=${encodeURIComponent(fromPath)}` : "/gate";

  if (compact) {
    return (
      <Card variant="outlined">
        <CardContent sx={{ py: 2, px: 2.5 }}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={2}
            sx={{ alignItems: { xs: "flex-start", sm: "center" }, justifyContent: "space-between" }}
          >
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
              <Box
                aria-hidden="true"
                sx={(theme) => ({
                  width: 40,
                  height: 40,
                  borderRadius: "12px",
                  display: "grid",
                  placeItems: "center",
                  flexShrink: 0,
                  color: theme.palette.primary.main,
                  bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.16 : 0.1),
                  border: `1px solid ${alpha(theme.palette.primary.main, 0.25)}`,
                })}
              >
                <QuizOutlinedIcon fontSize="small" />
              </Box>
              <Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  完成准入答题即可解锁「{featureName}」
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {description ?? "通过简短的社群准入测验后，系统将自动授予正式成员（member）角色并解锁全部互动功能。"}
                </Typography>
              </Box>
            </Stack>
            <Button
              component={Link}
              to={gateHref}
              variant="contained"
              size="small"
              startIcon={<QuizOutlinedIcon fontSize="small" />}
              sx={{ flexShrink: 0 }}
            >
              前往准入答题
            </Button>
          </Stack>
        </CardContent>
      </Card>
    );
  }

  return (
    <Box
      sx={{
        minHeight: "calc(100vh - 160px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        py: { xs: 4, sm: 6 },
      }}
    >
      <Card variant="outlined" sx={{ width: "100%", maxWidth: 480 }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>
          <Stack spacing={2.25} sx={{ alignItems: "center", textAlign: "center" }}>
            <Box
              aria-hidden="true"
              sx={(theme) => ({
                width: 56,
                height: 56,
                borderRadius: "16px",
                display: "grid",
                placeItems: "center",
                color: theme.palette.primary.main,
                bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.16 : 0.1),
                border: `1px solid ${alpha(theme.palette.primary.main, 0.28)}`,
              })}
            >
              <VerifiedUserOutlinedIcon sx={{ fontSize: 28 }} />
            </Box>

            <Chip
              size="small"
              variant="outlined"
              label="需要正式成员角色 · member"
              sx={{
                fontWeight: 600,
                fontSize: "0.74rem",
              }}
            />

            <Stack spacing={0.75}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                通过准入答题即可解锁「{featureName}」
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.75 }}>
                {description ??
                  "为了保护群岛成员的隐私与交流氛围，新账号需先完成简短的社群准入答题。通过后将立即自动授予正式成员角色，解锁资料编辑、发帖、漂流瓶、聊天与鱼板币等全部功能。"}
              </Typography>
            </Stack>

            <Stack
              direction="row"
              spacing={1.25}
              sx={{ pt: 0.75, flexWrap: "wrap", justifyContent: "center" }}
            >
              <Button
                component={Link}
                to={gateHref}
                variant="contained"
                startIcon={<QuizOutlinedIcon fontSize="small" />}
              >
                立即前往准入答题
              </Button>
              <Button
                component={Link}
                to="/"
                variant="outlined"
                startIcon={<HomeOutlinedIcon fontSize="small" />}
              >
                返回群岛首页
              </Button>
            </Stack>
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
