import { useEffect, useState, type ReactNode } from "react";
import { CacheProvider } from "@emotion/react";
import {
  Links,
  Meta,
  Outlet,
  redirect,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  useRouteLoaderData,
  type LinksFunction,
  type LoaderFunctionArgs,
} from "react-router";
import useMediaQuery from "@mui/material/useMediaQuery";
import { SnackbarProvider } from "notistack";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import "dayjs/locale/zh-cn";
import { readAppSession, type AppSession } from "~/lib/server/auth.server";
import { AppSessionProvider } from "~/lib/client/session-context";
import { WorkspaceThemeProvider } from "~/lib/theme/theme-context";
import { getEmotionCache, THEME_PREPAINT_SCRIPT } from "~/lib/theme/emotion-cache";
import ssrBaseHref from "~/styles/ssr-base.css?url";
import { ErrorView } from "~/components/ErrorView";
import { MuiToastContent } from "~/components/MuiToastContent";
import { WorkspaceShell } from "~/components/WorkspaceShell";
import { TotpGate } from "~/components/TotpGate";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: ssrBaseHref },
];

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
  const session = await readAppSession(request).catch(() => null);
  if (session?.appeal_status && new URL(request.url).pathname !== "/suspended") {
    throw redirect("/suspended");
  }
  return { session };
}

export function Layout({ children }: { children: ReactNode }) {
  const [emotionCache] = useState(() => getEmotionCache());
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  useEffect(() => {
    const lang = window.navigator.language;
    if (lang) {
      document.documentElement.lang = lang.startsWith("zh") ? "zh-CN" : "en";
    }
  }, []);

  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>MTF群岛</title>
        <link rel="icon" href="/favicon.ico" />
        <script dangerouslySetInnerHTML={{ __html: THEME_PREPAINT_SCRIPT }} />
        <Meta />
        <Links />
      </head>
      <body>
        <CacheProvider value={emotionCache}>
          <WorkspaceThemeProvider reducedMotion={reducedMotion}>
            {children}
          </WorkspaceThemeProvider>
        </CacheProvider>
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

  return (
    <AppSessionProvider initialSession={initialSession}>
      {(session) => (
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
            {session?.appeal_status ? (
              <Outlet />
            ) : (
              <>
                <WorkspaceShell session={session} reducedMotion={reducedMotion}>
                  <Outlet />
                </WorkspaceShell>
                <TotpGate />
              </>
            )}
          </SnackbarProvider>
        </LocalizationProvider>
      )}
    </AppSessionProvider>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const rootData = useRouteLoaderData<typeof loader>("root");
  const initialSession =
    rootData && "session" in rootData ? (rootData.session ?? null) : null;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  return (
    <AppSessionProvider initialSession={initialSession}>
      {(session) => (
        <WorkspaceShell session={session} reducedMotion={reducedMotion}>
          <ErrorView error={error} />
        </WorkspaceShell>
      )}
    </AppSessionProvider>
  );
}
