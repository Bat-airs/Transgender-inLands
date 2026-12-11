import { useState } from "react";
import { redirect, useLoaderData, useRevalidator, type LoaderFunctionArgs } from "react-router";
import { useSnackbar } from "notistack";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";

interface TicketItem {
  ticket_id: string;
  subject: string;
  status: string;
  created_at: number;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/tickets");
  const data = await backendServerGet<{ tickets: TicketItem[] }>(
    "tickets",
    session.accessToken,
  ).catch(() => ({ tickets: [] }));
  return { tickets: data.tickets ?? [] };
}

export default function TicketsPage() {
  const { tickets } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const { enqueueSnackbar } = useSnackbar();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await backendRequest("tickets", { method: "POST", body: { subject, body } });
      setSubject("");
      setBody("");
      enqueueSnackbar("工单已提交", { variant: "success" });
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "提交失败", { variant: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          工单支持
        </Typography>
      </Box>

      <Card variant="outlined">
        <CardContent>
          <Stack component="form" spacing={2} onSubmit={handleCreate}>
            <TextField
              label="主题"
              size="small"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
              fullWidth
            />
            <TextField
              label="详细说明"
              multiline
              minRows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              required
              fullWidth
            />
            <Box>
              <Button type="submit" variant="contained" disabled={submitting}>
                {submitting ? "提交中..." : "提交工单"}
              </Button>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      <Stack spacing={1.5}>
        {tickets.map((t) => (
          <Card key={t.ticket_id} variant="outlined">
            <CardContent>
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                <Box>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    {t.subject}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t.ticket_id} · {new Date(t.created_at * 1000).toLocaleString("zh-CN")}
                  </Typography>
                </Box>
                <Chip size="small" color={t.status === "open" ? "primary" : "default"} label={t.status === "open" ? "处理中" : "已关闭"} />
              </Stack>
            </CardContent>
          </Card>
        ))}
      </Stack>
    </Stack>
  );
}
