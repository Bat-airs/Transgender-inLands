import { useCallback, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { ApiClientError, backendRequest } from "~/lib/client/api";
import { useAppSession, useRefreshAppSession } from "~/lib/client/session-context";

/**
 * 登录后的第二因子闸门：账号开启了两步验证、当前会话还没验证时，覆盖全站要求输入 6 位码。
 * 后端对所有未验证会话的接口返回 403 totp_required，所以这里拦不住也不会漏数据。
 */
export function TotpGate() {
  const session = useAppSession();
  const refreshSession = useRefreshAppSession();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = useCallback(async () => {
    const value = code.replace(/\s/g, "");
    if (!value) return;
    setBusy(true);
    setError("");
    try {
      await backendRequest("auth/totp/verify", {
        method: "POST",
        body: { code: value },
      });
      const next = await refreshSession();
      if (next?.totp_required) {
        setError("验证没有生效，请重试；如果一直失败，检查手机时间是否准确。");
      } else {
        setCode("");
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "totp_code_invalid") {
        setError("验证码不正确，请重新输入。");
      } else if (err instanceof ApiClientError && err.code === "totp_rate_limited") {
        setError("尝试次数过多，请过几分钟再试。");
      } else {
        setError(err instanceof Error ? err.message : "验证失败，请稍后再试。");
      }
    } finally {
      setBusy(false);
    }
  }, [code, refreshSession]);

  const signOut = useCallback(async () => {
    try {
      const csrfRes = await fetch("/api/auth/csrf", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const csrfData = (await csrfRes.json()) as { csrfToken?: string };
      const form = document.createElement("form");
      form.method = "POST";
      form.action = "/api/auth/signout";
      const add = (name: string, value: string) => {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.appendChild(input);
      };
      if (csrfData.csrfToken) add("csrfToken", csrfData.csrfToken);
      add("callbackUrl", "/login");
      document.body.appendChild(form);
      form.submit();
    } catch {
      window.location.href = "/login";
    }
  }, []);

  if (!session?.totp_required) return null;

  return (
    <Dialog
      open
      fullWidth
      maxWidth="xs"
      onClose={() => undefined}
      slotProps={{ paper: { sx: { borderRadius: "20px" } } }}
    >
      <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1, fontWeight: 700 }}>
        <LockOutlinedIcon fontSize="small" />
        两步验证
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            这个账号开启了两步验证。打开手机上的验证器 App（Authenticator / 1Password / 微软验证器），
            输入当前 6 位数字；也可以直接粘贴一枚恢复码。
          </Typography>
          <TextField
            autoFocus
            fullWidth
            label="6 位验证码或恢复码"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 20))}
            autoComplete="one-time-code"
            inputMode="numeric"
            error={Boolean(error)}
            helperText={error || " "}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
          />
          <Box>
            <Typography variant="caption" color="text.secondary">
              验证器里的条目名是「{session.user.email ?? session.user.user_id}」。
            </Typography>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, justifyContent: "space-between" }}>
        <Button size="small" color="inherit" onClick={() => void signOut()} disabled={busy}>
          退出登录
        </Button>
        <Button
          variant="contained"
          onClick={() => void submit()}
          disabled={busy || code.replace(/\s/g, "").length < 6}
        >
          {busy ? "验证中..." : "验证"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
