import { Link, isRouteErrorResponse, useLocation, useNavigate } from "react-router";
import { apiErrorMessage } from "~/lib/api-error-messages";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import ExploreOffOutlinedIcon from "@mui/icons-material/ExploreOffOutlined";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";

interface ResolvedErrorInfo {
  status: number | null;
  codeLabel: string;
  title: string;
  detail: string;
  tone: "primary" | "warning" | "error";
  kind: "not-found" | "auth" | "server";
}

function isGenericStatusText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return (
    !normalized ||
    normalized === "not found" ||
    normalized === "forbidden" ||
    normalized === "unauthorized" ||
    normalized === "internal server error" ||
    normalized === "bad request"
  );
}

function resolveErrorInfo(error: unknown): ResolvedErrorInfo {
  if (isRouteErrorResponse(error)) {
    const rawDetail =
      typeof error.data === "string"
        ? error.data.trim()
        : typeof error.statusText === "string"
          ? error.statusText.trim()
          : "";

    const detail = isGenericStatusText(rawDetail) ? null : apiErrorMessage("", rawDetail);
    if (error.status === 404) {
      return {
        status: 404,
        codeLabel: "404 · NOT FOUND",
        title: "找不到这片岛屿",
        detail: detail ?? "你访问的地址可能已移动、被删除，或暂时还没有内容。",
        tone: "primary",
        kind: "not-found",
      };
    }

    if (error.status === 401 || error.status === 403) {
      return {
        status: error.status,
        codeLabel: `${error.status} · ${error.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN"}`,
        title: error.status === 401 ? "需要先登录后访问" : "暂无权限访问此页面",
        detail: detail ?? (error.status === 401
          ? "当前页面需要登录账号后才能查看。"
          : "当前账号没有查看此资源的权限。"),
        tone: "warning",
        kind: "auth",
      };
    }

    return {
      status: error.status,
      codeLabel: `HTTP ${error.status}`,
      title: "页面加载遇到了一点问题",
      detail: detail ?? "服务暂时未能完成请求，请稍后刷新或返回首页重试。",
      tone: "error",
      kind: "server",
    };
  }

  const message =
    error instanceof Error && error.message.trim()
      ? apiErrorMessage("", error.message)
      : "发生了意外错误，请刷新页面或返回首页重试。";

  return {
    status: null,
    codeLabel: "UNEXPECTED ERROR",
    title: "页面加载遇到了一点问题",
    detail: message,
    tone: "error",
    kind: "server",
  };
}

export function ErrorView({ error }: { error: unknown }) {
  const location = useLocation();
  const navigate = useNavigate();
  const info = resolveErrorInfo(error);

  const Icon =
    info.kind === "not-found"
      ? ExploreOffOutlinedIcon
      : info.kind === "auth"
        ? LockOutlinedIcon
        : ErrorOutlineRoundedIcon;

  return (
    <Box
      sx={{
        minHeight: "calc(100vh - 144px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        py: { xs: 4, sm: 6 },
      }}
    >
      <Card
        variant="outlined"
        sx={{
          width: "100%",
          maxWidth: 460,
        }}
      >
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>
          <Stack spacing={2.25} sx={{ alignItems: "center", textAlign: "center" }}>
            <Box
              aria-hidden="true"
              sx={(theme) => {
                const accent = theme.palette[info.tone].main;
                return {
                  width: 56,
                  height: 56,
                  borderRadius: "16px",
                  display: "grid",
                  placeItems: "center",
                  color: accent,
                  bgcolor: alpha(accent, theme.palette.mode === "dark" ? 0.16 : 0.1),
                  border: `1px solid ${alpha(accent, theme.palette.mode === "dark" ? 0.34 : 0.22)}`,
                };
              }}
            >
              <Icon sx={{ fontSize: 28 }} />
            </Box>

            <Chip
              size="small"
              variant="outlined"
              label={info.codeLabel}
              sx={{
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                fontWeight: 600,
                letterSpacing: "0.04em",
                fontSize: "0.72rem",
              }}
            />

            <Stack spacing={0.75} sx={{ width: "100%" }}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {info.title}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                {info.detail}
              </Typography>
            </Stack>

            {location.pathname && location.pathname !== "/" && (
              <Box
                sx={(theme) => ({
                  maxWidth: "100%",
                  px: 1.5,
                  py: 0.6,
                  borderRadius: "8px",
                  bgcolor: alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.06 : 0.04),
                  border: `1px solid ${theme.palette.divider}`,
                })}
              >
                <Typography
                  variant="caption"
                  color="text.secondary"
                  noWrap
                  sx={{
                    display: "block",
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                  }}
                >
                  {location.pathname}
                </Typography>
              </Box>
            )}

            <Stack
              direction="row"
              spacing={1.25}
              sx={{ pt: 0.75, flexWrap: "wrap", justifyContent: "center" }}
            >
              <Button
                component={Link}
                to="/"
                variant="contained"
                startIcon={<HomeOutlinedIcon fontSize="small" />}
              >
                返回群岛首页
              </Button>
              {info.kind === "server" ? (
                <Button
                  variant="outlined"
                  startIcon={<RefreshRoundedIcon fontSize="small" />}
                  onClick={() => window.location.reload()}
                >
                  刷新重试
                </Button>
              ) : (
                <Button
                  variant="outlined"
                  startIcon={<ArrowBackRoundedIcon fontSize="small" />}
                  onClick={() => navigate(-1)}
                >
                  返回上一页
                </Button>
              )}
            </Stack>
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
