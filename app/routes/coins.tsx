import { useState } from "react";
import { redirect, useLoaderData, useRevalidator, type LoaderFunctionArgs } from "react-router";
import { useSnackbar } from "notistack";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";
import { GateRequiredView } from "~/components/GateRequiredView";

interface CoinTxn {
  txn_id: string;
  delta: number;
  balance_after: number;
  reason: string;
  created_at: number;
}

interface CoinTask {
  id: string;
  name: string;
  reward: number;
  done: boolean;
  recurring: string;
}

interface CoinCustomTask {
  task_id: string;
  title: string;
  description: string;
  reward: number;
  audience: string;
  recurring: string;
  condition_key: string;
  condition_count: number;
  condition_text: string;
  condition_met: boolean;
  condition_progress: number;
  claimed: boolean;
  available: boolean;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/coins");
  if (!hasPermission(session, RBAC_PERMS.COINS_USE)) {
    return {
      gateLocked: true,
      data: {
        balance: 0,
        checked_in_today: false,
        streak: 0,
        streak_target: 7,
        streak_bonus: 10,
        tasks: [] as CoinTask[],
        custom_tasks: [] as CoinCustomTask[],
        transactions: [] as CoinTxn[],
      },
    };
  }
  const data = await backendServerGet<{
    balance: number;
    checked_in_today: boolean;
    streak: number;
    streak_target: number;
    streak_bonus: number;
    tasks: CoinTask[];
    custom_tasks: CoinCustomTask[];
    transactions: CoinTxn[];
  }>("coins", session.accessToken);
  return {
    gateLocked: false,
    data: { ...data, custom_tasks: data.custom_tasks ?? [] },
  };
}

const REASON_LABEL: Record<string, string> = {
  signup_bonus: "注册奖励",
  checkin: "每日签到",
  checkin_streak: "连续签到奖励",
  profile_complete: "完善资料",
  first_post: "首次发帖",
  first_comment: "首次评论",
};

const CONDITION_LABEL: Record<string, string> = {
  post: "发布帖子",
  comment: "发表评论",
  signin: "累计签到",
  profile: "完善资料",
};

export default function CoinsPage() {
  const { gateLocked, data } = useLoaderData<typeof loader>();
  const session = useAppSession();
  const revalidator = useRevalidator();
  const { enqueueSnackbar } = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);

  if (gateLocked || (session && !hasPermission(session, RBAC_PERMS.COINS_USE))) {
    return <GateRequiredView featureName="鱼板币与签到" />;
  }

  const handleCheckin = async () => {
    setBusy(true);
    try {
      await backendRequest("coins/checkins", { method: "POST" });
      enqueueSnackbar(
        data.streak_bonus > 0 && data.streak + 1 >= data.streak_target && (data.streak + 1) % data.streak_target === 0
          ? `签到成功，+2 鱼板币；连续签到奖励 +${data.streak_bonus}！`
          : "每日签到成功，+2 鱼板币！",
        { variant: "success" },
      );
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "签到失败", { variant: "warning" });
    } finally {
      setBusy(false);
    }
  };

  const streakProgress =
    data.streak_target > 0 ? Math.min(100, Math.round((data.streak / data.streak_target) * 100)) : 0;

  const handleClaim = async (taskId: string) => {
    setClaimingId(taskId);
    try {
      await backendRequest(`coins/tasks/${taskId}/claim`, { method: "POST" });
      enqueueSnackbar("任务奖励已到账！", { variant: "success" });
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "领取失败", { variant: "warning" });
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          鱼板币
        </Typography>
        <Typography variant="body2" color="text.secondary">
          签到、参与交流、完善资料都能攒鱼板币。
        </Typography>
      </Box>

      <Card variant="outlined">
        <CardContent>
          <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 2 }}>
            <Box>
              <Typography variant="body2" color="text.secondary">
                当前余额
              </Typography>
              <Typography variant="h3" sx={{ display: "flex", alignItems: "center", gap: 1, fontWeight: 700 }}>
                <Box component="span" aria-hidden="true" sx={{ fontSize: "0.8em", lineHeight: 1 }}>🍥</Box>
                {data.balance}
              </Typography>
            </Box>
            <Box sx={{ order: { xs: 1, sm: 0 }, width: { xs: "100%", sm: "auto" }, textAlign: { sm: "right" } }}>
              <Typography variant="caption" color="text.secondary">
                已连续签到 {data.streak} 天 / 每 {data.streak_target} 天奖励 +{data.streak_bonus}
              </Typography>
              <Box
                sx={{
                  mt: 0.75,
                  height: 6,
                  width: { xs: "100%", sm: 160 },
                  borderRadius: 3,
                  bgcolor: "action.hover",
                  overflow: "hidden",
                }}
              >
                <Box
                  sx={{
                    height: "100%",
                    width: `${streakProgress}%`,
                    bgcolor: "primary.main",
                    transition: "width .3s",
                  }}
                />
              </Box>
            </Box>
            <Button
              variant="contained"
              disabled={busy || data.checked_in_today}
              onClick={handleCheckin}
            >
              {data.checked_in_today ? "今日已签到" : "每日签到 (+2)"}
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <Card variant="outlined">
        <CardContent>
          <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              如何获得鱼板币
            </Typography>
            <Typography variant="caption" color="text.secondary">
              已领取的任务不会再重复计
            </Typography>
          </Stack>
          <Stack divider={<Divider />} spacing={1.25}>
            {data.tasks.map((t) => (
              <Stack key={t.id} direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                <Box>
                  <Typography variant="body2">{t.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t.recurring}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <Typography
                    variant="body2"
                    color={t.done ? "text.disabled" : "success.main"}
                    sx={{ fontWeight: 700, textDecoration: t.done ? "line-through" : "none" }}
                  >
                    +{t.reward}
                  </Typography>
                  {t.done && <Chip size="small" label="已领取" variant="outlined" />}
                </Stack>
              </Stack>
            ))}
          </Stack>
        </CardContent>
      </Card>

      {data.custom_tasks.length > 0 && (
        <Card variant="outlined">
          <CardContent>
            <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                运营任务
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {data.custom_tasks.filter((t) => t.available && !t.claimed).length} 个可领取
              </Typography>
            </Stack>
            <Stack divider={<Divider />} spacing={1.25}>
              {data.custom_tasks.map((t) => (
                <Stack
                  key={t.task_id}
                  direction="row"
                  sx={{ justifyContent: "space-between", alignItems: "center", gap: 1.5 }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {t.title}
                      </Typography>
                      <Chip
                        size="small"
                        label={t.audience === "newcomer" ? "新人" : "全体"}
                        variant="outlined"
                        sx={{ height: 18, fontSize: 10 }}
                      />
                      <Chip
                        size="small"
                        label={t.recurring === "daily" ? "每日" : "一次性"}
                        variant="outlined"
                        sx={{ height: 18, fontSize: 10 }}
                      />
                    </Stack>
                    {t.description && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                        {t.description}
                      </Typography>
                    )}
                    {t.condition_key && t.condition_key !== "none" && (
                      <Typography
                        variant="caption"
                        color={t.condition_met ? "text.secondary" : "warning.main"}
                        sx={{ display: "block", mt: 0.25, fontFamily: t.condition_key === "expr" ? "monospace" : undefined }}
                      >
                        {t.condition_key === "expr"
                          ? `达成条件：${t.condition_text}${t.condition_met ? "" : "（未达标）"}`
                          : `达成条件：${t.condition_text || CONDITION_LABEL[t.condition_key] || t.condition_key}${
                              !t.condition_text && t.condition_key !== "profile" ? ` ${t.condition_count} 次` : ""
                            }${!t.condition_met ? `（当前 ${t.condition_progress}/${t.condition_count}）` : ""}`}
                      </Typography>
                    )}
                  </Box>
                  <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexShrink: 0 }}>
                    <Typography variant="body2" color="success.main" sx={{ fontWeight: 700 }}>
                      +{t.reward}
                    </Typography>
                    {t.claimed ? (
                      <Chip size="small" label="已领取" variant="outlined" />
                    ) : !t.available ? (
                      <Chip size="small" label="仅限新人" variant="outlined" color="default" />
                    ) : !t.condition_met ? (
                      <Chip size="small" label="未达标" variant="outlined" color="warning" />
                    ) : (
                      <Button
                        size="small"
                        variant="contained"
                        disabled={claimingId === t.task_id}
                        onClick={() => void handleClaim(t.task_id)}
                      >
                        {claimingId === t.task_id ? "领取中…" : "领取"}
                      </Button>
                    )}
                  </Stack>
                </Stack>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}

      <Card variant="outlined">
        <CardContent>
          <Typography variant="subtitle1" gutterBottom sx={{ fontWeight: 600 }}>
            最近流水
          </Typography>
          <Stack divider={<Divider />} spacing={1.25}>
            {data.transactions.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                还没有流水，先签到试试。
              </Typography>
            )}
            {data.transactions.map((t) => (
              <Stack key={t.txn_id} direction="row" sx={{ justifyContent: "space-between" }}>
                <Box>
                  <Typography variant="body2">{REASON_LABEL[t.reason] ?? t.reason}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(t.created_at * 1000).toLocaleString("zh-CN")}
                  </Typography>
                </Box>
                <Typography
                  variant="body2"
                  color={t.delta >= 0 ? "success.main" : "error.main"} sx={{ fontWeight: 700 }}
                >
                  {t.delta >= 0 ? `+${t.delta}` : t.delta}（余 {t.balance_after}）
                </Typography>
              </Stack>
            ))}
          </Stack>
        </CardContent>
      </Card>
    </Stack>
  );
}
