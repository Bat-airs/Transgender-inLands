import { useRef, useState } from "react";
import { redirect, useSearchParams, type LoaderFunctionArgs } from "react-router";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import GitHubIcon from "@mui/icons-material/GitHub";
import GoogleIcon from "@mui/icons-material/Google";
import LoginRoundedIcon from "@mui/icons-material/LoginRounded";
import { getServerSession } from "~/lib/server/auth.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request).catch(() => null);
  if (session) return redirect("/");
  return { ok: true };
}

export default function LoginPage() {
  const [searchParams] = useSearchParams();
  const [loginHint, setLoginHint] = useState(
    searchParams.get("login_hint") ?? searchParams.get("email") ?? "",
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState(searchParams.get("error") ?? "");
  const formRef = useRef<HTMLFormElement | null>(null);

  const callbackUrl = searchParams.get("callbackUrl") || "/account";

  const triggerMtfSignIn = async (idpHint?: "github" | "google") => {
    setSubmitting(true);
    setErrorMsg("");
    try {
      const csrfRes = await fetch("/api/auth/csrf", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const csrfData = (await csrfRes.json()) as { csrfToken?: string };
      if (!csrfData.csrfToken) {
        throw new Error("无法获取 CSRF 令牌，请刷新后重试。");
      }

      const qs = new URLSearchParams();
      if (loginHint.trim()) qs.set("login_hint", loginHint.trim());
      if (idpHint) qs.set("kc_idp_hint", idpHint);

      const actionUrl = `/api/auth/signin/mtf${qs.toString() ? `?${qs.toString()}` : ""}`;
      const form = document.createElement("form");
      form.method = "POST";
      form.action = actionUrl;

      const addField = (name: string, value: string) => {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.appendChild(input);
      };
      addField("csrfToken", csrfData.csrfToken);
      addField("callbackUrl", callbackUrl);

      document.body.appendChild(form);
      form.submit();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "发起登录失败，请重试。");
      setSubmitting(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 480, mx: "auto", py: 3 }}>
      <Stack spacing={3}>
        <Box>
          <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
            登录 MTF群岛
          </Typography>
          <Typography variant="body2" color="text.secondary">
            登录认证、注册、邀请码与基础账号信息已完全委托给 MTF Auth（auth.mtf.mom），本站仅处理认证回调并下发应用会话。
          </Typography>
        </Box>

        {errorMsg && (
          <Alert severity="error">
            认证未完成（{errorMsg}），请检查账号状态后重新尝试登录。
          </Alert>
        )}

        <Card variant="outlined">
          <CardContent>
            <Stack
              component="form"
              ref={formRef}
              spacing={2}
              onSubmit={(e) => {
                e.preventDefault();
                void triggerMtfSignIn();
              }}
            >
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                使用 MTF 账号继续
              </Typography>
              <TextField
                label="邮箱或用户名（可选）"
                placeholder="输入邮箱或用户名，将通过 login_hint 预填到认证页"
                value={loginHint}
                onChange={(e) => setLoginHint(e.target.value)}
                autoComplete="username"
                fullWidth
              />
              <Button
                type="submit"
                variant="contained"
                size="large"
                disabled={submitting}
                startIcon={<LoginRoundedIcon />}
                fullWidth
              >
                {submitting ? "正在跳转认证服务..." : "前往 MTF Auth 登录"}
              </Button>

              <Divider sx={{ my: 1 }}>或使用第三方快捷登录</Divider>

              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <Button
                  type="button"
                  variant="outlined"
                  disabled={submitting}
                  startIcon={<GitHubIcon />}
                  onClick={() => void triggerMtfSignIn("github")}
                  fullWidth
                >
                  GitHub 登录
                </Button>
                <Button
                  type="button"
                  variant="outlined"
                  disabled={submitting}
                  startIcon={<GoogleIcon />}
                  onClick={() => void triggerMtfSignIn("google")}
                  fullWidth
                >
                  Google 登录
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                第三方登录通过 `kc_idp_hint=github` / `kc_idp_hint=google` 直接引导至 MTF Auth 授权流程。
              </Typography>
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Box>
  );
}
