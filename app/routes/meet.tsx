import { useState } from "react";
import { Link, redirect, useLoaderData, useRevalidator, type LoaderFunctionArgs } from "react-router";
import { useSnackbar } from "notistack";
import Alert from "@mui/material/Alert";
import AlertTitle from "@mui/material/AlertTitle";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";
import { useAppSession } from "~/lib/client/session-context";
import { hasPermission, RBAC_PERMS } from "~/lib/contracts/rbac";
import { GateRequiredView } from "~/components/GateRequiredView";

const OFFLINE_MEET_SAFETY_TIPS = [
  "第一次见面约在公共场所（商场、咖啡店、白天），不要去对方住处，也不要让对方来你家。",
  "告诉一个你信得过的人：去哪、见谁、大概几点回。",
  "自己管住饮料和手机，别喝到断片，别把手机交给对方。",
  "对方要你先转账、先买卡、先投资、要你的证件照或裸照，直接走，然后举报。",
  "感觉不对就走人。不用讲礼貌，不用解释，不用怕尴尬——安全比体面重要。",
  "你是未成年也没关系，站里不拦你。但见面前一定告诉一个大人或朋友，这条对未成年人比谁都重要。",
] as const;

interface BottleItem {
  bottle_id: string;
  user_id: string;
  author_name: string | null;
  kind: string;
  province: string;
  city: string;
  content: string;
  created_at: number;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/meet");
  if (!hasPermission(session, RBAC_PERMS.MEET_USE)) {
    return { gateLocked: true, items: [] as BottleItem[], cities: [] as string[] };
  }
  const [res, cfg] = await Promise.all([
    backendServerGet<{ items: BottleItem[] }>("meet/bottles", session.accessToken).catch(() => ({
      items: [],
    })),
    backendServerGet<{ cities: string[] }>("site/config").catch(() => ({ cities: [] })),
  ]);
  return { gateLocked: false, items: res.items ?? [], cities: cfg.cities ?? [] };
}

export default function MeetPage() {
  const { gateLocked, items, cities } = useLoaderData<typeof loader>();
  const session = useAppSession();
  const revalidator = useRevalidator();
  const { enqueueSnackbar } = useSnackbar();
  const [kind, setKind] = useState<"local" | "general">("local");
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (gateLocked || (session && !hasPermission(session, RBAC_PERMS.MEET_USE))) {
    return <GateRequiredView featureName="漂流瓶" />;
  }

  const handleToss = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    setSubmitting(true);
    try {
      await backendRequest("meet/bottles", {
        method: "POST",
        body: { kind, province, city, content },
      });
      setContent("");
      enqueueSnackbar("漂流瓶已扔进海里", { variant: "success" });
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "扔瓶失败", { variant: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          漂流瓶
        </Typography>
        <Typography variant="body2" color="text.secondary">
          按省市扔一个位置瓶，或跨省扔一个普通瓶。
        </Typography>
      </Box>

      <Alert severity="warning" sx={{ "& .MuiAlert-message": { width: "100%" } }}>
        <AlertTitle sx={{ fontWeight: 700 }}>线下见面前，记住这些</AlertTitle>
        <Box
          component="ul"
          sx={{
            m: 0,
            pl: 2.5,
            fontSize: "0.875rem",
            lineHeight: 1.85,
            "& li": { my: 0.25 },
          }}
        >
          {OFFLINE_MEET_SAFETY_TIPS.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </Box>
      </Alert>

      <Card variant="outlined">
        <CardContent>
          <Stack component="form" spacing={2} onSubmit={handleToss}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <InputLabel>类型</InputLabel>
                <Select
                  label="类型"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as "local" | "general")}
                >
                  <MenuItem value="local">同省位置瓶</MenuItem>
                  <MenuItem value="general">跨省普通瓶</MenuItem>
                </Select>
              </FormControl>
              {kind === "local" && (
                <>
                  <FormControl size="small" sx={{ minWidth: 150 }}>
                    <InputLabel>省份</InputLabel>
                    <Select label="省份" value={province} onChange={(e) => setProvince(String(e.target.value))}>
                      <MenuItem value="">选择省/直辖市</MenuItem>
                      {cities.map((c) => (
                        <MenuItem key={c} value={c}>
                          {c}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <TextField
                    size="small"
                    label="城市（可选）"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                </>
              )}
            </Stack>
            <TextField
              label="写下想放进瓶子的话…"
              multiline
              minRows={3}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
              fullWidth
            />
            <Box>
              <Button type="submit" variant="contained" disabled={submitting}>
                {submitting ? "扔出中..." : "扔出漂流瓶"}
              </Button>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      <Stack spacing={2}>
        {items.length === 0 ? (
          <Card variant="outlined">
            <CardContent sx={{ textAlign: "center", py: 4 }}>
              <Typography color="text.secondary">海面上暂时还没有漂流瓶。</Typography>
            </CardContent>
          </Card>
        ) : (
          items.map((b) => (
            <Card key={b.bottle_id} variant="outlined">
              <CardContent>
                <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center" }}>
                  <Chip size="small" label={b.kind === "local" ? [b.province, b.city].filter(Boolean).join(" · ") || "同省瓶" : "普通瓶"} />
                  <Typography variant="caption" color="text.secondary">
                    <Box
                      component={Link}
                      to={`/u/${b.user_id}`}
                      sx={{
                        color: "text.primary",
                        fontWeight: 600,
                        textDecoration: "none",
                        "&:hover": { textDecoration: "underline" },
                      }}
                    >
                      {b.author_name ?? "匿名成员"}
                    </Box>{" "}
                    · {new Date(b.created_at * 1000).toLocaleString("zh-CN")}
                  </Typography>
                  {session?.user.user_id === b.user_id && (
                    <Button
                      size="small"
                      color="error"
                      sx={{ ml: "auto" }}
                      onClick={async () => {
                        await backendRequest(`meet/bottles/${b.bottle_id}`, { method: "DELETE" });
                        enqueueSnackbar("已捞回删除", { variant: "info" });
                        revalidator.revalidate();
                      }}
                    >
                      捞回
                    </Button>
                  )}
                </Stack>
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                  {b.content}
                </Typography>
              </CardContent>
            </Card>
          ))
        )}
      </Stack>
    </Stack>
  );
}
