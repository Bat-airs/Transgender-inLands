import { useRef, useState, type FormEvent } from "react";
import { redirect, useSearchParams, type LoaderFunctionArgs } from "react-router";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import LoginRoundedIcon from "@mui/icons-material/LoginRounded";
import { getServerSession } from "~/lib/server/auth.server";

export async function loader({ request }: LoaderFunctionArgs) {
  if (await getServerSession(request)) return redirect("/");
  return null;
}

export default function LoginPage() {
  const [params] = useSearchParams();
  const csrf = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(
    params.has("error") ? "未能完成 MTF Auth 登录，请重试。" : "",
  );

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/csrf", { cache: "no-store" });
      if (!response.ok) throw new Error("CSRF request failed");
      const { csrfToken } = await response.json();
      if (!csrfToken) throw new Error("Missing CSRF token");
      csrf.current!.value = csrfToken;
      form.submit();
    } catch {
      setError("暂时无法发起登录，请刷新后重试。");
      setSubmitting(false);
    }
  }

  return (
    <Stack
      component="form"
      method="post"
      action="/api/auth/signin/mtf"
      onSubmit={signIn}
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
      <input type="hidden" name="csrfToken" ref={csrf} />
      <input type="hidden" name="callbackUrl" value={params.get("callbackUrl") || "/account"} />
      <Button type="submit" variant="contained" size="large" disabled={submitting} startIcon={<LoginRoundedIcon />}>
        {submitting ? "正在跳转…" : "前往 MTF Auth 登录"}
      </Button>
    </Stack>
  );
}
