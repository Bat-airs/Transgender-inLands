import { useState } from "react";
import { redirect, useLoaderData, useRevalidator, type LoaderFunctionArgs } from "react-router";
import { useSnackbar } from "notistack";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";

interface CoinTxn {
  txn_id: string;
  delta: number;
  balance_after: number;
  reason: string;
  created_at: number;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/coins");
  const data = await backendServerGet<{
    balance: number;
    checked_in_today: boolean;
    transactions: CoinTxn[];
  }>("coins", session.accessToken);
  return { data };
}

export default function CoinsPage() {
  const { data } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const { enqueueSnackbar } = useSnackbar();
  const [busy, setBusy] = useState(false);

  const handleCheckin = async () => {
    setBusy(true);
    try {
      await backendRequest("coins/checkins", { method: "POST" });
      enqueueSnackbar("每日签到成功，+2 鱼板币！", { variant: "success" });
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "签到失败", { variant: "warning" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          鱼板币
        </Typography>
      </Box>

      <Card variant="outlined">
        <CardContent>
          <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
            <Box>
              <Typography variant="body2" color="text.secondary">
                当前余额
              </Typography>
              <Typography variant="h3" sx={{ fontWeight: 700 }}>
                {data.balance}
              </Typography>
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
          <Typography variant="subtitle1" gutterBottom sx={{ fontWeight: 600 }}>
            最近流水
          </Typography>
          <Stack divider={<Divider />} spacing={1.25}>
            {data.transactions.map((t) => (
              <Stack key={t.txn_id} direction="row" sx={{ justifyContent: "space-between" }}>
                <Box>
                  <Typography variant="body2">{t.reason}</Typography>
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
