import { useEffect, type ReactNode } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  type LoaderFunctionArgs,
} from "react-router";
import useMediaQuery from "@mui/material/useMediaQuery";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { SnackbarProvider } from "notistack";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import "dayjs/locale/zh-cn";
import { getServerSession, type AppSession } from "~/lib/server/auth.server";
import { AppSessionProvider } from "~/lib/client/session-context";
import { WorkspaceThemeProvider } from "~/lib/theme/theme-context";
import { MuiToastContent } from "~/components/MuiToastContent";
import { WorkspaceShell } from "~/components/WorkspaceShell";

/**
 * 阻止 React Router 在客户端导航、筛选与 revalidate 的 .data 请求中重跑 root loader，
 * 避免每个 .data 响应都重复下发 Session；令牌过期或主动同步资料时走 /api/auth/session。
 */
export function shouldRevalidate() {
  return false;
}

export async function loader({ request }: LoaderFunctionArgs): Promise<{
  session?: AppSession | null;
}> {
  if (new URL(request.url).pathname.endsWith(".data")) {
    return {};
  }
  const session = await getServerSession(request).catch(() => null);
  return { session };
}

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>MTF群岛</title>
        <link rel="icon" href="/favicon.ico" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  const loaderData = useLoaderData<typeof loader>();
  const initialSession =
    loaderData && "session" in loaderData ? (loaderData.session ?? null) : null;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  useEffect(() => {
    const lang = window.navigator.language;
    if (lang) {
      document.documentElement.lang = lang.startsWith("zh") ? "zh-CN" : "en";
    }
  }, []);

  return (
    <AppSessionProvider initialSession={initialSession}>
      {(session) => (
        <WorkspaceThemeProvider reducedMotion={reducedMotion}>
          <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale="zh-cn">
            <SnackbarProvider
              anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
              maxSnack={3}
              autoHideDuration={6000}
              preventDuplicate
              transitionDuration={reducedMotion ? 0 : undefined}
              Components={{
                default: MuiToastContent,
                info: MuiToastContent,
                success: MuiToastContent,
                warning: MuiToastContent,
                error: MuiToastContent,
              }}
            >
              <WorkspaceShell session={session} reducedMotion={reducedMotion}>
                <Outlet />
              </WorkspaceShell>
            </SnackbarProvider>
          </LocalizationProvider>
        </WorkspaceThemeProvider>
      )}
    </AppSessionProvider>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  let title = "页面加载出错";
  let detail = "请刷新页面或返回首页重试。";

  if (isRouteErrorResponse(error)) {
    title = error.status === 404 ? "页面不存在 (404)" : `错误 (${error.status})`;
    detail = typeof error.data === "string" ? error.data : error.statusText;
  } else if (error instanceof Error) {
    detail = error.message;
  }

  return (
    <Box sx={{ p: 4, maxWidth: 640, mx: "auto", textAlign: "center" }}>
      <Typography variant="h5" gutterBottom sx={{ fontWeight: 700 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {detail}
      </Typography>
      <Button variant="contained" href="/">
        返回群岛首页
      </Button>
    </Box>
  );
}
