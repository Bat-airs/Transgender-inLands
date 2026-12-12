import { useState } from "react";
import {
  Link,
  redirect,
  useLoaderData,
  useNavigate,
  useRevalidator,
  type LoaderFunctionArgs,
} from "react-router";
import { useSnackbar } from "notistack";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import SupportAgentRoundedIcon from "@mui/icons-material/SupportAgentRounded";
import ChatOutlinedIcon from "@mui/icons-material/ChatOutlined";
import CheckCircleOutlineRoundedIcon from "@mui/icons-material/CheckCircleOutlineRounded";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";

interface TicketItem {
  ticket_id: string;
  conv_id: string;
  subject: string;
  status: "open" | "closed" | string;
  last_message: string | null;
  created_at: number;
  updated_at: number;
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
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const { enqueueSnackbar } = useSnackbar();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await backendRequest<{
        ticket_id: string;
        conv_id: string;
        subject: string;
        status: string;
      }>("tickets", { method: "POST", body: { subject, body } });
      setSubject("");
      setBody("");
      enqueueSnackbar("工单已开启，已为你创建专属工单会话", { variant: "success" });
      if (res.conv_id) {
        navigate(`/chat?conv=${encodeURIComponent(res.conv_id)}`);
        return;
      }
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "提交失败", { variant: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseTicket = async (ticketId: string) => {
    setClosingId(ticketId);
    try {
      await backendRequest(`tickets/${ticketId}/close`, { method: "POST" });
      enqueueSnackbar("工单已关闭", { variant: "info" });
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "关闭失败", { variant: "error" });
    } finally {
      setClosingId(null);
    }
  };

  return (
    <Stack spacing={3}>
      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
          <SupportAgentRoundedIcon color="primary" />
          <Typography variant="h4" sx={{ fontWeight: 700 }}>
            工单支持
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary">
          开启工单后，系统会自动为你启动一个专属的工单聊天会话，管理员与支持团队将在会话中与你实时沟通。
        </Typography>
      </Box>

      <Card variant="outlined">
        <CardContent>
          <Stack component="form" spacing={2} onSubmit={handleCreate}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              开启新工单
            </Typography>
            <TextField
              label="工单主题"
              size="small"
              placeholder="例如：账号申诉 / 问题反馈 / 社区建议"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
              fullWidth
            />
            <TextField
              label="问题描述（将作为工单会话的首条消息发送）"
              multiline
              minRows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              required
              fullWidth
            />
            <Box>
              <Button
                type="submit"
                variant="contained"
                startIcon={<ChatOutlinedIcon fontSize="small" />}
                disabled={submitting || !subject.trim() || !body.trim()}
              >
                {submitting ? "正在开启工单会话..." : "开启工单并进入会话"}
              </Button>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      <Stack spacing={1.5}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          我的工单会话（{tickets.length}）
        </Typography>
        {tickets.length === 0 ? (
          <Card variant="outlined">
            <CardContent sx={{ py: 4, textAlign: "center" }}>
              <Typography variant="body2" color="text.secondary">
                你还没有开启过工单。如需申诉、求助或反馈问题，可在上方开启一个专属工单会话。
              </Typography>
            </CardContent>
          </Card>
        ) : (
          tickets.map((t) => {
            const isOpen = t.status === "open";
            return (
              <Card key={t.ticket_id} variant="outlined">
                <CardContent>
                  <Stack
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1.5}
                    sx={{ justifyContent: "space-between", alignItems: { sm: "center" } }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                          {t.subject}
                        </Typography>
                        <Chip
                          size="small"
                          color={isOpen ? "primary" : "default"}
                          variant={isOpen ? "filled" : "outlined"}
                          label={isOpen ? "处理中" : "已关闭"}
                        />
                      </Stack>
                      {t.last_message && (
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          noWrap
                          sx={{ mt: 0.5 }}
                        >
                          最新消息：{t.last_message}
                        </Typography>
                      )}
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                        {t.ticket_id} · 创建于 {new Date(t.created_at * 1000).toLocaleString("zh-CN")}
                      </Typography>
                    </Box>

                    <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                      {t.conv_id && (
                        <Button
                          component={Link}
                          to={`/chat?conv=${encodeURIComponent(t.conv_id)}`}
                          size="small"
                          variant={isOpen ? "contained" : "outlined"}
                          startIcon={<ChatOutlinedIcon fontSize="small" />}
                        >
                          {isOpen ? "进入工单会话" : "查看对话记录"}
                        </Button>
                      )}
                      {isOpen && (
                        <Button
                          size="small"
                          color="inherit"
                          variant="outlined"
                          startIcon={<CheckCircleOutlineRoundedIcon fontSize="small" />}
                          disabled={closingId === t.ticket_id}
                          onClick={() => handleCloseTicket(t.ticket_id)}
                        >
                          {closingId === t.ticket_id ? "关闭中..." : "关闭工单"}
                        </Button>
                      )}
                    </Stack>
                  </Stack>
                </CardContent>
              </Card>
            );
          })
        )}
      </Stack>
    </Stack>
  );
}
