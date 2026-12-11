import { Link, useLoaderData, useSearchParams, type LoaderFunctionArgs } from "react-router";
import Alert from "@mui/material/Alert";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import Grid from "@mui/material/Grid";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { useAppSession } from "~/lib/client/session-context";
import { MarkdownView } from "~/components/MarkdownView";

interface ProfileCard {
  user_id: string;
  display_name: string | null;
  avatar: string | null;
  city: string;
  region: string;
  gender: string;
  bio: string;
  intent: string[];
  contact_visibility: string;
  offline: boolean;
}

interface HomeLoaderData {
  notice: string;
  homeMd: string;
  city: string;
  page: number;
  hasMore: boolean;
  items: ProfileCard[];
  cities: string[];
  intents: Record<string, string>;
}

export async function loader({ request }: LoaderFunctionArgs): Promise<HomeLoaderData> {
  const url = new URL(request.url);
  const city = url.searchParams.get("city")?.trim() ?? "";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
  const session = await getServerSession(request).catch(() => null);

  const qs = new URLSearchParams();
  if (city) qs.set("city", city);
  qs.set("page", String(page));

  const [cfg, home, profs] = await Promise.all([
    backendServerGet<{ notice?: string; cities?: string[]; intents?: Record<string, string> }>(
      "site/config",
    ).catch(() => ({ notice: "", cities: [], intents: {} })),
    backendServerGet<{ md?: string }>("site/home").catch(() => ({ md: "" })),
    backendServerGet<{
      items?: ProfileCard[];
      has_more?: boolean;
      cities?: string[];
      intents?: Record<string, string>;
    }>(`profiles?${qs.toString()}`, session?.accessToken).catch(() => ({
      items: [],
      has_more: false,
      cities: [],
      intents: {},
    })),
  ]);

  return {
    notice: cfg.notice ?? "",
    homeMd: home.md ?? "",
    city,
    page,
    hasMore: Boolean(profs.has_more),
    items: profs.items ?? [],
    cities: profs.cities ?? cfg.cities ?? [],
    intents: profs.intents ?? cfg.intents ?? {},
  };
}

export default function HomePage() {
  const data = useLoaderData<typeof loader>();
  const session = useAppSession();
  const [, setSearchParams] = useSearchParams();

  const updateFilter = (nextCity: string, nextPage: number) => {
    const next = new URLSearchParams();
    if (nextCity) next.set("city", nextCity);
    if (nextPage > 1) next.set("page", String(nextPage));
    setSearchParams(next);
  };

  return (
    <Stack spacing={3}>
      {data.notice && <Alert severity="info">{data.notice}</Alert>}

      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          群岛名录
        </Typography>
        <Box sx={{ color: "text.secondary" }}>
          <MarkdownView
            content={
              data.homeMd ||
              "面向中文跨性别社群的同城名录与互助社区。见面请优先选择公共场所并告知朋友行程。"
            }
          />
        </Box>
      </Box>

      {!session && (
        <Card variant="outlined">
          <CardContent>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={2} sx={{ alignItems: { xs: "stretch", sm: "center" }, justifyContent: "space-between" }}
            >
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  使用 MTF 账号登录加入群岛
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  认证与账号基础资料统一由 auth.mtf.mom 托管，支持 GitHub 与 Google 快捷登录。登录后可查看简介、联系彼此并完善岛内资料。
                </Typography>
              </Box>
              <Button component={Link} to="/login" variant="contained" sx={{ flexShrink: 0 }}>
                前往登录页
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: { sm: "center" } }}>
        <FormControl size="small" sx={{ minWidth: 200 }}>
          <InputLabel id="city-filter-label">按地区筛选</InputLabel>
          <Select
            labelId="city-filter-label"
            label="按地区筛选"
            value={data.city}
            onChange={(e) => updateFilter(String(e.target.value), 1)}
          >
            <MenuItem value="">全部地区</MenuItem>
            {data.cities.map((c) => (
              <MenuItem key={c} value={c}>
                {c}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        {session && (
          <Button component={Link} to="/account" variant="outlined" size="small">
            编辑我的岛内资料
          </Button>
        )}
      </Stack>

      {data.items.length === 0 ? (
        <Card variant="outlined">
          <CardContent sx={{ py: 5, textAlign: "center" }}>
            <Typography variant="body1" color="text.secondary" gutterBottom>
              当前筛选下还没有公开展示的成员资料。
            </Typography>
            {session ? (
              <Button component={Link} to="/account" variant="contained" sx={{ mt: 1 }}>
                成为第一位完善资料的成员
              </Button>
            ) : (
              <Button component={Link} to="/login" variant="outlined" sx={{ mt: 1 }}>
                登录后完善资料
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <Grid container spacing={2}>
          {data.items.map((p) => (
            <Grid key={p.user_id} size={{ xs: 12, sm: 6, md: 4 }}>
              <Card variant="outlined" sx={{ height: "100%", display: "flex", flexDirection: "column" }}>
                <CardContent sx={{ flex: 1 }}>
                  <Stack direction="row" spacing={1.5} sx={{ mb: 1.5, alignItems: "center" }}>
                    <Box component={Link} to={`/u/${p.user_id}`} sx={{ textDecoration: "none", flexShrink: 0 }}>
                      <Avatar src={p.avatar ?? undefined} alt={p.display_name ?? "成员"}>
                        {(p.display_name ?? "?").slice(0, 1)}
                      </Avatar>
                    </Box>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography
                        component={Link}
                        to={`/u/${p.user_id}`}
                        variant="subtitle1"
                        noWrap
                        sx={{
                          display: "block",
                          fontWeight: 600,
                          color: "text.primary",
                          textDecoration: "none",
                          "&:hover": { textDecoration: "underline" },
                        }}
                      >
                        {p.display_name ?? "未命名成员"}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                        {[p.city, p.region].filter(Boolean).join(" · ") || "地区未填"}
                      </Typography>
                    </Box>
                    {p.gender && <Chip size="small" label={p.gender} />}
                  </Stack>

                  {p.bio ? (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                      {p.bio}
                    </Typography>
                  ) : (
                    <Typography variant="caption" color="text.secondary" sx={{ mb: 1.5, display: "block" }}>
                      {session ? "这位成员还没有填写简介。" : "登录后可查看成员简介与联系方式。"}
                    </Typography>
                  )}

                  <Stack direction="row" spacing={0.75} useFlexGap sx={{ mb: 1.5, flexWrap: "wrap" }}>
                    {p.intent.map((k) => (
                      <Chip key={k} size="small" variant="outlined" label={data.intents[k] ?? k} />
                    ))}
                    {p.offline && <Chip size="small" color="warning" label="暂藏联系方式" />}
                  </Stack>

                  <Button component={Link} to={`/u/${p.user_id}`} size="small" variant="text">
                    查看主页 →
                  </Button>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      <Stack direction="row" spacing={1.5} sx={{ justifyContent: "center" }}>
        <Button
          variant="outlined"
          disabled={data.page <= 1}
          onClick={() => updateFilter(data.city, data.page - 1)}
        >
          上一页
        </Button>
        <Button
          variant="outlined"
          disabled={!data.hasMore}
          onClick={() => updateFilter(data.city, data.page + 1)}
        >
          下一页
        </Button>
      </Stack>
    </Stack>
  );
}
