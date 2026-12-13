import { useCallback, useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { QRCodeSVG } from "qrcode.react";
import { useSnackbar } from "notistack";
import { ApiClientError, backendRequest } from "~/lib/client/api";

interface TotpStatus {
  enabled: boolean;
  pending_setup: boolean;
  recovery_codes_left: number;
  session_verified: boolean;
}

interface SetupPayload {
  secret: string;
  otpauth_url: string;
  issuer: string;
  account: string;
}

function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/**
 * 账号页「两步验证（App）」卡片：开启（扫码 + 确认码 + 恢复码）/ 关闭。
 */
export function TotpSecurityCard() {
  const { enqueueSnackbar } = useSnackbar();
  const [status, setStatus] = useState<TotpStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState<SetupPayload | null>(null);
  const [enableCode, setEnableCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [disableError, setDisableError] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await backendRequest<TotpStatus>("auth/totp/status");
      setStatus(next);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startSetup = useCallback(async () => {
    setBusy(true);
    setSetupError("");
    try {
      const data = await backendRequest<SetupPayload>("auth/totp/setup", { method: "POST" });
      setSetup(data);
      setEnableCode("");
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "生成密钥失败", { variant: "error" });
    } finally {
      setBusy(false);
    }
  }, [enqueueSnackbar]);

  const confirmEnable = useCallback(async () => {
    setBusy(true);
    setSetupError("");
    try {
      const res = await backendRequest<{ enabled: boolean; recovery_codes: string[] }>(
        "auth/totp/enable",
        { method: "POST", body: { code: enableCode.trim() } },
      );
      setSetup(null);
      setRecoveryCodes(res.recovery_codes ?? []);
      enqueueSnackbar("两步验证已开启", { variant: "success" });
      void load();
    } catch (err) {
      setSetupError(
        err instanceof ApiClientError && err.code === "totp_code_invalid"
          ? "验证码不对，确认 App 里显示的是最新 6 位数。"
          : err instanceof Error
            ? err.message
            : "开启失败，请重试。",
      );
    } finally {
      setBusy(false);
    }
  }, [enableCode, enqueueSnackbar, load]);

  const confirmDisable = useCallback(async () => {
    setBusy(true);
    setDisableError("");
    try {
      await backendRequest("auth/totp/disable", {
        method: "POST",
        body: { code: disableCode.trim() },
      });
      setDisableOpen(false);
      setDisableCode("");
      enqueueSnackbar("两步验证已关闭", { variant: "info" });
      void load();
    } catch (err) {
      setDisableError(
        err instanceof ApiClientError && err.code === "totp_code_invalid"
          ? "验证码不正确（也可以填一枚未用过的恢复码）。"
          : err instanceof Error
            ? err.message
            : "关闭失败，请重试。",
      );
    } finally {
      setBusy(false);
    }
  }, [disableCode, enqueueSnackbar, load]);

  const copyRecovery = useCallback(async () => {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      enqueueSnackbar("恢复码已复制", { variant: "success" });
    } catch {
      enqueueSnackbar("复制失败，请手动记录", { variant: "warning" });
    }
  }, [enqueueSnackbar, recoveryCodes]);

  return (
    <Box component="section">
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <LockOutlinedIcon fontSize="small" />
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            两步验证（App）
          </Typography>
          {status?.enabled ? (
            <Chip size="small" color="success" label="已开启" />
          ) : (
            <Chip size="small" variant="outlined" label="未开启" />
          )}
        </Stack>

        <Typography variant="body2" color="text.secondary">
          开启后，用邮箱验证码登录时还要再输入验证器 App 里的 6 位数字；没通过验证的会话无法读写任何数据。
          验证器条目名是「MTF群岛:你的邮箱」，支持 Google Authenticator、1Password、微软验证器等。
        </Typography>

        {loading ? (
          <Typography variant="body2" color="text.secondary">
            正在读取状态...
          </Typography>
        ) : status?.enabled ? (
          <Stack spacing={1.5}>
            <Alert severity="success">
              已开启。剩余可用恢复码 {status.recovery_codes_left} 枚；
              恢复码用完后需要关闭再重新开启才能重新生成。
            </Alert>
            <Box>
              <Button
                variant="outlined"
                color="error"
                onClick={() => {
                  setDisableCode("");
                  setDisableError("");
                  setDisableOpen(true);
                }}
              >
                关闭两步验证
              </Button>
            </Box>
          </Stack>
        ) : (
          <Stack spacing={1.5}>
            {status?.pending_setup && (
              <Alert severity="warning">
                上一次生成的密钥还没确认开启，重新点「开启」会作废旧密钥。
              </Alert>
            )}
            <Box>
              <Button variant="contained" onClick={() => void startSetup()} disabled={busy}>
                {busy ? "生成中..." : "开启两步验证"}
              </Button>
            </Box>
          </Stack>
        )}
      </Stack>

      {/* 开启流程：扫码 → 输入 6 位码确认 */}
      <Dialog open={Boolean(setup)} onClose={() => setSetup(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 700 }}>用验证器 App 扫这个码</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              打开验证器 App → 添加账号 → 扫描二维码。扫不了就手动输入下面的密钥（类型选「基于时间」）。
            </Typography>
            {setup && (
              <Box sx={{ display: "flex", justifyContent: "center", py: 1 }}>
                <Box sx={{ p: 2, bgcolor: "#fff", borderRadius: "12px", lineHeight: 0 }}>
                  <QRCodeSVG value={setup.otpauth_url} size={192} bgColor="#ffffff" fgColor="#0E1A23" />
                </Box>
              </Box>
            )}
            {setup && (
              <Box
                sx={{
                  px: 2,
                  py: 1.5,
                  borderRadius: "10px",
                  bgcolor: "action.hover",
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  letterSpacing: "0.12em",
                  wordBreak: "break-all",
                  textAlign: "center",
                  userSelect: "all",
                }}
              >
                {groupSecret(setup.secret)}
              </Box>
            )}
            <Divider />
            <TextField
              label="输入 App 里的 6 位验证码"
              value={enableCode}
              onChange={(e) => setEnableCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
              autoComplete="one-time-code"
              inputMode="numeric"
              fullWidth
              error={Boolean(setupError)}
              helperText={setupError || " "}
            />
            <Typography variant="caption" color="text.secondary">
              确认后会一次性显示 10 枚恢复码，请存到安全的地方；手机丢了用它登录。
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setSetup(null)} disabled={busy}>
            取消
          </Button>
          <Button
            variant="contained"
            onClick={() => void confirmEnable()}
            disabled={busy || enableCode.length !== 6}
          >
            {busy ? "确认中..." : "确认开启"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 恢复码一次性展示 */}
      <Dialog open={Boolean(recoveryCodes)} onClose={() => setRecoveryCodes(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 700 }}>保存这些恢复码</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Alert severity="warning">
              每枚只能用一次，这页只显示这一次。手机丢失或验证器被删时，用其中一枚代替 6 位验证码登录。
            </Alert>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr 1fr", sm: "1fr 1fr" },
                gap: 1,
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                fontSize: 14,
                userSelect: "all",
              }}
            >
              {(recoveryCodes ?? []).map((code) => (
                <Box key={code} sx={{ px: 1.5, py: 0.75, borderRadius: "8px", bgcolor: "action.hover" }}>
                  {code}
                </Box>
              ))}
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, justifyContent: "space-between" }}>
          <Button onClick={() => void copyRecovery()}>复制全部</Button>
          <Button variant="contained" onClick={() => setRecoveryCodes(null)}>
            我已保存
          </Button>
        </DialogActions>
      </Dialog>

      {/* 关闭流程 */}
      <Dialog open={disableOpen} onClose={() => setDisableOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>关闭两步验证</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              输入当前 6 位验证码（或一枚未用过的恢复码）确认是本人操作。
            </Typography>
            <TextField
              autoFocus
              label="6 位验证码或恢复码"
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.toUpperCase().slice(0, 20))}
              fullWidth
              error={Boolean(disableError)}
              helperText={disableError || " "}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setDisableOpen(false)} disabled={busy}>
            取消
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => void confirmDisable()}
            disabled={busy || disableCode.trim().length < 6}
          >
            {busy ? "关闭中..." : "确认关闭"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
