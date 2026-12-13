import { useState, type FormEvent } from "react";
import { redirect, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from "@mui/material";
import { ApiClientError, backendRequest, signOut } from "~/lib/client/api";
import { readAppSession } from "~/lib/server/auth.server";

export function headers() {
  return { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await readAppSession(request);
  if (!session) throw redirect("/login");
  if (!session.appeal_status) throw redirect("/account");
  return { status: session.appeal_status };
}

export default function SuspendedPage() {
  const { status } = useLoaderData<typeof loader>();
  const [submitted, setSubmitted] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const length = Array.from(message.trim()).length;
  const pending = submitted || status === "pending";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await backendRequest("suspension/appeal", {
        method: "POST",
        body: { message: message.trim() },
      });
      setSubmitted(true);
      setMessage("");
    } catch (err) {
      if (err instanceof ApiClientError && (err.code === "appeal_closed" || err.status === 401)) {
        window.location.reload();
        return;
      }
      setError("暂时无法提交申诉，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box component="main" sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 2 }}>
      <Paper variant="outlined" sx={{ width: "100%", maxWidth: 520, p: { xs: 2.5, sm: 4 } }}>
        <Stack spacing={2.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <Box component="img" src="/logo.png" alt="" width={28} height={28} />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>MTF群岛</Typography>
          </Stack>
          <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>账号已暂停使用</Typography>
          {pending ? (
            <Alert severity="info" role="status">
              申诉已提交，正在等待管理员审核。批准后，请重新登录。
            </Alert>
          ) : status === "rejected" ? (
            <Alert severity="warning">管理员已拒绝申诉。账号将继续暂停使用，无法再次申诉。</Alert>
          ) : (
            <Stack component="form" spacing={2} onSubmit={submit}>
              <Typography color="text.secondary">
                如果你认为这次暂停有误，请说明情况，供管理员复核。本次暂停只能申诉一次，提交后无法修改。
              </Typography>
              <TextField
                multiline minRows={5} maxRows={12} required fullWidth
                label="申诉说明" value={message} disabled={saving}
                onChange={(event) => setMessage(event.target.value)}
                error={length > 2000} helperText={`${length} / 2000 字`}
              />
              {error && <Alert severity="error">{error}</Alert>}
              <Button type="submit" variant="contained" disabled={!length || length > 2000 || saving}>
                {saving ? "正在提交…" : "提交申诉"}
              </Button>
            </Stack>
          )}
          <Stack direction="row" sx={{ justifyContent: "space-between" }}>
            <Button disabled={saving} onClick={() => void signOut()}>退出登录</Button>
            {pending && <Button variant="outlined" onClick={() => window.location.reload()}>刷新审核状态</Button>}
          </Stack>
        </Stack>
      </Paper>
    </Box>
  );
}
