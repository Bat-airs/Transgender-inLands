import { useEffect, useRef, useState } from "react";
import { redirect, useSearchParams, type LoaderFunctionArgs } from "react-router";
import Accordion from "@mui/material/Accordion";
import AccordionDetails from "@mui/material/AccordionDetails";
import AccordionSummary from "@mui/material/AccordionSummary";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import GitHubIcon from "@mui/icons-material/GitHub";
import GoogleIcon from "@mui/icons-material/Google";
import LoginRoundedIcon from "@mui/icons-material/LoginRounded";
import { getServerSession } from "~/lib/server/auth.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request).catch(() => null);
  if (session) return redirect("/");
  return { ok: true };
}

type Stage = "email" | "code";

function authErrorMessage(raw: string | null): string {
  if (!raw) return "";
  if (raw === "CredentialsSignin") return "验证码不正确或已过期，请重新获取。";
  if (raw === "AccessDenied") return "登录被拒绝，请稍后再试。";
  if (raw === "Configuration") return "登录服务配置异常，请联系管理员。";
  return `认证未完成（${raw}），请重试。`;
}

export default function LoginPage() {
  const [searchParams] = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/account";

  const [stage, setStage] = useState<Stage>("email");
  const [loginHint, setLoginHint] = useState(
    searchParams.get("login_hint") ?? searchParams.get("email") ?? "",
  );
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState(
    authErrorMessage(searchParams.get("error")),
  );
  const [submittingLegacy, setSubmittingLegacy] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((n) => (n <= 1 ? 0 : n - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const normalizedEmail = loginHint.trim().toLowerCase();
  const emailLooksValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail);
  const codeLooksValid = /^[0-9]{6}$/.test(code.trim());

  const sendCode = async () => {
    if (!emailLooksValid) {
      setErrorMsg("请输入有效的邮箱地址。");
      return;
    }
    setSending(true);
    setErrorMsg("");
    try {
      const res = await fetch("/backend-api/auth/email/send-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail }),
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as
        | {
            error?: { code?: string; message?: string };
            retry_after_ms?: number;
          }
        | null;
      if (!res.ok) {
        if (res.status === 429) {
          const seconds = Math.max(
            1,
            Math.ceil((data?.retry_after_ms ?? 60_000) / 1000),
          );
          setCooldown(seconds);
          setErrorMsg(`发送太频繁，请 ${seconds} 秒后再试。`);
        } else {
          setErrorMsg(data?.error?.message ?? "验证码发送失败，请稍后再试。");
        }
        return;
      }
      setStage("code");
      setCode("");
      setCooldown(60);
      setNotice(`验证码已发送到 ${normalizedEmail}，10 分钟内有效。`);
    } catch {
      setErrorMsg("网络异常，验证码发送失败，请稍后再试。");
    } finally {
      setSending(false);
    }
  };

  // 走 Auth.js Credentials provider：POST /api/auth/callback/credentials（带 CSRF）。
  const verifyCode = async () => {
    if (!emailLooksValid || !codeLooksValid) {
      setErrorMsg("请输入 6 位数字验证码。");
      return;
    }
    setVerifying(true);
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
      const form = document.createElement("form");
      form.method = "POST";
      form.action = "/api/auth/callback/credentials";
      const addField = (name: string, value: string) => {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.appendChild(input);
      };
      addField("csrfToken", csrfData.csrfToken);
      addField("callbackUrl", callbackUrl);
      addField("email", normalizedEmail);
      addField("code", code.trim());
      document.body.appendChild(form);
      form.submit();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "登录失败，请稍后再试。",
      );
      setVerifying(false);
    }
  };

  const triggerMtfSignIn = async (idpHint?: "github" | "google") => {
    setSubmittingLegacy(true);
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
      setSubmittingLegacy(false);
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
            使用邮箱验证码登录。首次登录会自动创建本地账号，随后参加准入答题即可解锁社区功能。
          </Typography>
        </Box>

        {errorMsg && <Alert severity="error">{errorMsg}</Alert>}
        {notice && !errorMsg && <Alert severity="info">{notice}</Alert>}

        <Card variant="outlined">
          <CardContent>
            <Stack
              component="form"
              ref={formRef}
              spacing={2}
              onSubmit={(e) => {
                e.preventDefault();
                if (stage === "email") void sendCode();
                else void verifyCode();
              }}
            >
              {stage === "email" ? (
                <>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    邮箱验证码登录
                  </Typography>
                  <TextField
                    label="邮箱"
                    type="email"
                    placeholder="name@example.com"
                    value={loginHint}
                    onChange={(e) => setLoginHint(e.target.value)}
                    autoComplete="email"
                    autoFocus
                    fullWidth
                    error={loginHint.length > 0 && !emailLooksValid}
                    helperText={
                      loginHint.length > 0 && !emailLooksValid
                        ? "邮箱格式看起来不太对"
                        : " "
                    }
                  />
                  <Button
                    type="submit"
                    variant="contained"
                    size="large"
                    disabled={sending || !emailLooksValid}
                    startIcon={<LoginRoundedIcon />}
                    fullWidth
                  >
                    {sending ? "正在发送验证码..." : "发送验证码"}
                  </Button>
                </>
              ) : (
                <>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: "center", justifyContent: "space-between" }}
                  >
                    <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                      输入验证码
                    </Typography>
                    <Button
                      size="small"
                      onClick={() => {
                        setStage("email");
                        setNotice("");
                        setErrorMsg("");
                      }}
                      disabled={verifying}
                    >
                      换个邮箱
                    </Button>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    验证码已发送到 <strong>{normalizedEmail}</strong>
                  </Typography>
                  <TextField
                    label="6 位验证码"
                    value={code}
                    onChange={(e) =>
                      setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                    }
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    autoFocus
                    fullWidth
                    slotProps={{ htmlInput: { maxLength: 6 } }}
                  />
                  <Button
                    type="submit"
                    variant="contained"
                    size="large"
                    disabled={verifying || !codeLooksValid}
                    startIcon={<LoginRoundedIcon />}
                    fullWidth
                  >
                    {verifying ? "正在登录..." : "登录 / 注册"}
                  </Button>
                  <Button
                    type="button"
                    variant="text"
                    onClick={() => void sendCode()}
                    disabled={sending || cooldown > 0}
                    fullWidth
                  >
                    {cooldown > 0 ? `重新发送（${cooldown}s）` : "重新发送验证码"}
                  </Button>
                </>
              )}
            </Stack>
          </CardContent>
        </Card>

        <Divider>外部认证暂不可用（可选）</Divider>

        <Accordion variant="outlined" disableGutters>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Typography variant="body2" color="text.secondary">
              使用 MTF Auth / 第三方账号登录
            </Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Stack spacing={1.5}>
              <Alert severity="warning">
                外部认证的回调地址尚未在 MTF Auth 侧登记，当前不可用。邮箱验证码登录不受影响。
              </Alert>
              <Button
                type="button"
                variant="outlined"
                disabled={submittingLegacy}
                startIcon={<LoginRoundedIcon />}
                onClick={() => void triggerMtfSignIn()}
                fullWidth
              >
                前往 MTF Auth 登录
              </Button>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <Button
                  type="button"
                  variant="outlined"
                  disabled={submittingLegacy}
                  startIcon={<GitHubIcon />}
                  onClick={() => void triggerMtfSignIn("github")}
                  fullWidth
                >
                  GitHub 登录
                </Button>
                <Button
                  type="button"
                  variant="outlined"
                  disabled={submittingLegacy}
                  startIcon={<GoogleIcon />}
                  onClick={() => void triggerMtfSignIn("google")}
                  fullWidth
                >
                  Google 登录
                </Button>
              </Stack>
            </Stack>
          </AccordionDetails>
        </Accordion>
      </Stack>
    </Box>
  );
}
