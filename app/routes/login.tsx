import {
  data,
  redirect,
  useRouteLoaderData,
  useSearchParams,
  type LoaderFunctionArgs,
} from "react-router";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import LoginRoundedIcon from "@mui/icons-material/LoginRounded";
import { getServerSession } from "~/lib/server/auth.server";

/**
 * 登录页把 Auth.js 的 CSRF token 在服务端渲染进表单：
 * 浏览器不需要先 hydrate、也不需要 fetch 拿到 token 再 submit，
 * 避免「页面未 hydrate 时点按钮 → MissingCSRF → 看起来卡在正在跳转」。
 */
export async function loader({ request }: LoaderFunctionArgs) {
  if (await getServerSession(request)) return redirect("/");

  let csrfToken = "";
  let setCookie: string | null = null;
  try {
    // 容器内服务监听 PORT（默认 3000）；request.url 的 8787 是宿主机映射，容器里连不上。
    const port = process.env.PORT ?? "3000";
    const res = await fetch(`http://127.0.0.1:${port}/api/auth/csrf`, {
      headers: { cookie: request.headers.get("cookie") ?? "" },
      cache: "no-store",
    });
    if (res.ok) {
      const body = (await res.json()) as { csrfToken?: unknown };
      if (typeof body.csrfToken === "string") csrfToken = body.csrfToken;
      setCookie = res.headers.getSetCookie()[0] ?? null;
    }
  } catch {
    // 取不到 token 时页面仍可渲染，用户重试即可。
  }

  return data(
    { csrfToken },
    setCookie ? { headers: { "Set-Cookie": setCookie } } : undefined,
  );
}

export default function LoginPage() {
  const [params] = useSearchParams();
  const csrfToken = (useRouteLoaderData("routes/login") as
    | { csrfToken?: string }
    | undefined)?.csrfToken;
  const error = params.has("error") ? "未能完成 MTF Auth 登录，请重试。" : "";

  return (
    <Stack
      component="form"
      method="post"
      action="/api/auth/signin/mtf"
      spacing={2.5}
      sx={{ maxWidth: 440, mx: "auto", py: 4 }}
    >
      <Typography component="h1" variant="h4" sx={{ fontWeight: 700 }}>
        登录 MTF群岛
      </Typography>
      <Typography color="text.secondary">
        使用 MTF Auth 账号登录。还没有账号？可在 MTF Auth 注册。
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      <input type="hidden" name="csrfToken" value={csrfToken ?? ""} />
      <input
        type="hidden"
        name="callbackUrl"
        value={params.get("callbackUrl") || "/account"}
      />
      <Button
        type="submit"
        variant="contained"
        size="large"
        startIcon={<LoginRoundedIcon />}
      >
        前往 MTF Auth 登录
      </Button>
    </Stack>
  );
}
