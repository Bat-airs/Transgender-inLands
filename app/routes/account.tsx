import { useState } from "react";
import { redirect, useLoaderData, useRevalidator, type LoaderFunctionArgs } from "react-router";
import { useSnackbar } from "notistack";
import Alert from "@mui/material/Alert";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import Grid from "@mui/material/Grid";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import dayjs from "dayjs";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import SyncRoundedIcon from "@mui/icons-material/SyncRounded";
import ShieldOutlinedIcon from "@mui/icons-material/ShieldOutlined";
import DevicesOutlinedIcon from "@mui/icons-material/DevicesOutlined";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import {
  ApiClientError,
  backendRequest,
  clearClientAccessToken,
} from "~/lib/client/api";
import { useAppSession, useRefreshAppSession } from "~/lib/client/session-context";
import { AdaptiveDialog } from "~/components/AdaptiveDialog";

interface SessionItem {
  session_id: string;
  device_label: string | null;
  current: boolean;
  created_at: number;
  last_seen_at: number;
}

interface MeProfileData {
  user_id: string;
  idp_profile: {
    name: string | null;
    displayName: string | null;
    email: string | null;
    avatar: string | null;
    profile_version: number;
  };
  status: string;
  reviewed: boolean;
  panic: boolean;
  gate_passed: boolean;
  city: string;
  region: string;
  district: string;
  gender: string;
  gender_vis: "public" | "hidden";
  bio: string;
  intent: string[];
  birthday: string;
  birthday_vis: "public" | "hidden";
  hrt_start: string;
  hrt_vis: "public" | "hidden";
  twitter: string;
  twitter_vis: "public" | "hidden";
  contacts: { type: string; value: string }[];
  contact_visibility: "request" | "public";
  coin_balance: number;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/account");

  const [me, cfg, sessRes] = await Promise.all([
    backendServerGet<MeProfileData>("profiles/me", session.accessToken),
    backendServerGet<{
      cities: string[];
      genders: Record<string, string>;
      intents: Record<string, string>;
    }>("site/config"),
    backendServerGet<{ sessions: SessionItem[] }>(
      "auth/sessions",
      session.accessToken,
    ).catch(() => ({ sessions: [] })),
  ]);

  const issuer =
    process.env.MTF_AUTH_ISSUER?.trim().replace(/\/+$/, "") ||
    "https://auth.mtf.mom/realms/prod";

  return {
    me,
    cities: cfg.cities ?? [],
    genders: cfg.genders ?? {},
    intents: cfg.intents ?? {},
    sessions: sessRes.sessions ?? [],
    idpAccountUrl: `${issuer}/account`,
  };
}

export default function AccountPage() {
  const { me, cities, genders, intents, sessions, idpAccountUrl } =
    useLoaderData<typeof loader>();
  const session = useAppSession();
  const refreshAppSession = useRefreshAppSession();
  const revalidator = useRevalidator();
  const { enqueueSnackbar } = useSnackbar();

  const [city, setCity] = useState(me.city);
  const [region, setRegion] = useState(me.region);
  const [district, setDistrict] = useState(me.district);
  const [gender, setGender] = useState(me.gender);
  const [genderVis, setGenderVis] = useState(me.gender_vis);
  const [bio, setBio] = useState(me.bio);
  const [hrtStart, setHrtStart] = useState(me.hrt_start);
  const [hrtVis, setHrtVis] = useState(me.hrt_vis);
  const [birthday, setBirthday] = useState(me.birthday);
  const [birthdayVis, setBirthdayVis] = useState(me.birthday_vis);
  const [twitter, setTwitter] = useState(me.twitter);
  const [twitterVis, setTwitterVis] = useState(me.twitter_vis);
  const [intent, setIntent] = useState<string[]>(me.intent);
  const [contactType, setContactType] = useState(me.contacts[0]?.type ?? "tg");
  const [contactValue, setContactValue] = useState(me.contacts[0]?.value ?? "");
  const [contactVis, setContactVis] = useState(me.contact_visibility);

  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [syncingIdp, setSyncingIdp] = useState(false);
  const [panicLoading, setPanicLoading] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const handleSyncIdp = async () => {
    setSyncingIdp(true);
    try {
      const res = await fetch("/backend-api/auth/userinfo/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: "{}",
        credentials: "same-origin",
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
        profile_version?: number;
      };
      if (!res.ok) {
        enqueueSnackbar(json.error?.message ?? "同步 IDP 资料失败，请稍后重试", {
          variant: "warning",
        });
        return;
      }
      // 触发 /api/auth/session 刷新当前页面 JWT Session 与右上角头像/昵称
      await refreshAppSession();
      enqueueSnackbar(`已从 MTF Auth 同步最新资料（v${json.profile_version ?? me.idp_profile.profile_version}）`, {
        variant: "success",
      });
      revalidator.revalidate();
    } catch {
      enqueueSnackbar("同步请求失败", { variant: "error" });
    } finally {
      setSyncingIdp(false);
    }
  };

  const handleSaveExtension = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFieldErrors({});
    try {
      await backendRequest("profiles/me", {
        method: "PATCH",
        body: {
          city,
          region,
          district,
          gender,
          gender_vis: genderVis,
          bio,
          hrt_start: hrtStart,
          hrt_vis: hrtVis,
          birthday,
          birthday_vis: birthdayVis,
          twitter,
          twitter_vis: twitterVis,
          intent,
          contacts: contactValue.trim()
            ? [{ type: contactType, value: contactValue.trim() }]
            : [],
          contact_visibility: contactVis,
        },
      });
      enqueueSnackbar("岛内扩展资料已保存", { variant: "success" });
      revalidator.revalidate();
    } catch (err) {
      if (err instanceof ApiClientError && err.fieldErrors.length > 0) {
        const nextErrs: Record<string, string> = {};
        for (const fe of err.fieldErrors) {
          nextErrs[fe.field] = fe.message;
        }
        setFieldErrors(nextErrs);
      }
      enqueueSnackbar(err instanceof Error ? err.message : "保存失败", {
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePanic = async () => {
    setPanicLoading(true);
    try {
      const res = await backendRequest<{ panic: boolean }>("profiles/me/panic", {
        method: "POST",
      });
      enqueueSnackbar(
        res.panic ? "已开启紧急下线，联系方式和漂流瓶已隐藏" : "已恢复显示联系方式",
        { variant: "info" },
      );
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "操作失败", {
        variant: "error",
      });
    } finally {
      setPanicLoading(false);
    }
  };

  const handleRevokeSession = async (sid: string) => {
    try {
      await backendRequest(`auth/sessions/${sid}`, { method: "DELETE" });
      enqueueSnackbar("已下线该设备会话", { variant: "success" });
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "下线失败", {
        variant: "error",
      });
    }
  };

  const handleRevokeOthers = async () => {
    try {
      await backendRequest("auth/sessions", { method: "DELETE" });
      enqueueSnackbar("已下线所有其他设备会话", { variant: "success" });
      revalidator.revalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "操作失败", {
        variant: "error",
      });
    }
  };

  const handleDeleteAccount = async () => {
    try {
      await backendRequest("profiles/me", { method: "DELETE" });
      clearClientAccessToken();
      window.location.href = "/";
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "删除失败", {
        variant: "error",
      });
      setDeleteOpen(false);
    }
  };

  const toggleIntent = (key: string) => {
    setIntent((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const idpUser = session?.user ?? me.idp_profile;

  return (
    <Stack spacing={4.5} sx={{ pb: 4 }}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          我的资料与账号安全
        </Typography>
        <Typography variant="body2" color="text.secondary">
          基础身份信息（头像、昵称、用户名、邮箱、密码与二次验证）由 MTF Auth 统一托管；下方仅维护岛内社群扩展资料。
        </Typography>
      </Box>

      {/* 1. IDP 托管基础资料（无边框通栏展示 + 一键同步 + 跳转 IDP 管理） */}
      <Box component="section">
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2.5}
          sx={{ alignItems: { xs: "flex-start", sm: "center" } }}
        >
          <Avatar
            src={idpUser.avatar ?? undefined}
            alt={idpUser.displayName ?? idpUser.name ?? "头像"}
            sx={{ width: 68, height: 68 }}
          >
            {(idpUser.displayName ?? idpUser.name ?? "U").slice(0, 1)}
          </Avatar>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {idpUser.displayName ?? idpUser.name ?? "未设置显示名"}
              </Typography>
              <Chip size="small" color="primary" label="MTF Auth 托管" />
              <Chip
                size="small"
                label={`资料版本 v${session?.profile_version ?? me.idp_profile.profile_version}`}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              用户名：{idpUser.name ?? "—"} · 邮箱：{idpUser.email ?? "—"}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              用户标识：{me.user_id} · 鱼板币：{me.coin_balance}
            </Typography>
          </Box>
          <Stack direction={{ xs: "row", sm: "column" }} spacing={1} sx={{ flexShrink: 0 }}>
            <Button
              variant="outlined"
              size="small"
              startIcon={<SyncRoundedIcon />}
              disabled={syncingIdp}
              onClick={handleSyncIdp}
            >
              {syncingIdp ? "同步中..." : "从 IDP 同步"}
            </Button>
            <Button
              variant="contained"
              size="small"
              href={idpAccountUrl}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNewRoundedIcon />}
            >
              去 MTF Auth 修改
            </Button>
          </Stack>
        </Stack>
      </Box>

      {/* 2. 岛内社区扩展资料（Go /backend-api/profiles/me） */}
      <Box component="section">
        <Box component="form" onSubmit={handleSaveExtension}>
          <Stack spacing={2.5}>
            <Typography variant="h6" sx={{ fontWeight: 600 }}>
              岛内社区扩展资料
            </Typography>

              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>省 / 直辖市</InputLabel>
                    <Select
                      label="省 / 直辖市"
                      value={city}
                      onChange={(e) => setCity(String(e.target.value))}
                    >
                      <MenuItem value="">未填写</MenuItem>
                      {cities.map((c) => (
                        <MenuItem key={c} value={c}>
                          {c}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="所在市"
                    size="small"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="例如：杭州"
                    fullWidth
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="区县（不公开，仅用于匹配）"
                    size="small"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    fullWidth
                  />
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>性别认同</InputLabel>
                    <Select
                      label="性别认同"
                      value={gender}
                      onChange={(e) => setGender(String(e.target.value))}
                    >
                      <MenuItem value="">不填写</MenuItem>
                      {Object.entries(genders).map(([k, v]) => (
                        <MenuItem key={k} value={k}>
                          {v}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>性别可见性</InputLabel>
                    <Select
                      label="性别可见性"
                      value={genderVis}
                      onChange={(e) => setGenderVis(e.target.value as "public" | "hidden")}
                    >
                      <MenuItem value="public">公开展示</MenuItem>
                      <MenuItem value="hidden">隐藏</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <DatePicker
                    label="HRT 开始月份"
                    views={["year", "month"]}
                    openTo="year"
                    format="YYYY-MM"
                    disableFuture
                    minDate={dayjs("1970-01-01")}
                    value={hrtStart ? dayjs(`${hrtStart}-01`) : null}
                    onChange={(v) =>
                      setHrtStart(v && v.isValid() ? v.format("YYYY-MM") : "")
                    }
                    slotProps={{
                      textField: {
                        size: "small",
                        fullWidth: true,
                        error: Boolean(fieldErrors.hrt_start),
                        helperText: fieldErrors.hrt_start,
                      },
                      field: { clearable: true },
                    }}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>HRT 时间可见性</InputLabel>
                    <Select
                      label="HRT 时间可见性"
                      value={hrtVis}
                      onChange={(e) => setHrtVis(e.target.value as "public" | "hidden")}
                    >
                      <MenuItem value="public">公开展示</MenuItem>
                      <MenuItem value="hidden">隐藏</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <DatePicker
                    label="出生日期"
                    views={["year", "month", "day"]}
                    openTo="year"
                    format="YYYY-MM-DD"
                    disableFuture
                    minDate={dayjs("1920-01-01")}
                    value={birthday ? dayjs(birthday) : null}
                    onChange={(v) =>
                      setBirthday(v && v.isValid() ? v.format("YYYY-MM-DD") : "")
                    }
                    slotProps={{
                      textField: {
                        size: "small",
                        fullWidth: true,
                        error: Boolean(fieldErrors.birthday),
                        helperText: fieldErrors.birthday,
                      },
                      field: { clearable: true },
                    }}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>生日可见性</InputLabel>
                    <Select
                      label="生日可见性"
                      value={birthdayVis}
                      onChange={(e) => setBirthdayVis(e.target.value as "public" | "hidden")}
                    >
                      <MenuItem value="hidden">默认隐藏</MenuItem>
                      <MenuItem value="public">公开展示</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField
                    label="X / Twitter 用户名（不含 @）"
                    size="small"
                    value={twitter}
                    onChange={(e) => setTwitter(e.target.value)}
                    error={Boolean(fieldErrors.twitter)}
                    helperText={fieldErrors.twitter}
                    fullWidth
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>推特可见性</InputLabel>
                    <Select
                      label="推特可见性"
                      value={twitterVis}
                      onChange={(e) => setTwitterVis(e.target.value as "public" | "hidden")}
                    >
                      <MenuItem value="public">公开展示</MenuItem>
                      <MenuItem value="hidden">隐藏</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
              </Grid>

              <TextField
                label="个人简介（最多 300 字）"
                multiline
                minRows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="介绍一下你的兴趣爱好，或者想认识什么样的朋友～"
                error={Boolean(fieldErrors.bio)}
                helperText={fieldErrors.bio}
                fullWidth
              />

              <Box>
                <Typography variant="subtitle2" gutterBottom>
                  交友意向
                </Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
                  {Object.entries(intents).map(([k, label]) => (
                    <FormControlLabel
                      key={k}
                      control={
                        <Checkbox
                          size="small"
                          checked={intent.includes(k)}
                          onChange={() => toggleIntent(k)}
                        />
                      }
                      label={label}
                    />
                  ))}
                </Stack>
              </Box>

              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>联系方式类型</InputLabel>
                    <Select
                      label="联系方式类型"
                      value={contactType}
                      onChange={(e) => setContactType(String(e.target.value))}
                    >
                      <MenuItem value="tg">Telegram</MenuItem>
                      <MenuItem value="qq">QQ</MenuItem>
                      <MenuItem value="wechat">微信</MenuItem>
                      <MenuItem value="email">邮箱</MenuItem>
                      <MenuItem value="other">其他</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="联系号码 / ID"
                    size="small"
                    value={contactValue}
                    onChange={(e) => setContactValue(e.target.value)}
                    fullWidth
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 4 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>联系方式策略</InputLabel>
                    <Select
                      label="联系方式策略"
                      value={contactVis}
                      onChange={(e) =>
                        setContactVis(e.target.value as "request" | "public")
                      }
                    >
                      <MenuItem value="request">经我同意后可见（推荐）</MenuItem>
                      <MenuItem value="public">登录成员直接可见</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
              </Grid>

            <Box>
              <Button type="submit" variant="contained" disabled={saving}>
                {saving ? "保存中..." : "保存岛内扩展资料"}
              </Button>
            </Box>
          </Stack>
        </Box>
      </Box>

      {/* 3. 在线设备与会话管理 */}
      <Box component="section">
        <Stack spacing={2}>
          <Stack
            direction="row"
            sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <DevicesOutlinedIcon fontSize="small" />
              <Typography variant="h6" sx={{ fontWeight: 600 }}>
                登录会话管理
              </Typography>
            </Stack>
            <Button size="small" variant="outlined" onClick={handleRevokeOthers}>
              下线其他全部设备
            </Button>
          </Stack>

          {sessions.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              暂无可显示的会话记录。
            </Typography>
          ) : (
            <Stack spacing={1.5}>
              {sessions.map((s) => (
                <Stack
                  key={s.session_id}
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1}
                  sx={{
                    justifyContent: "space-between",
                    alignItems: { sm: "center" },
                    px: 2,
                    py: 1.5,
                    borderRadius: "12px",
                    bgcolor: "action.hover",
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
                        {s.device_label || "Web 浏览器会话"}
                      </Typography>
                      {s.current && <Chip size="small" color="success" label="当前设备" />}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {s.session_id}
                    </Typography>
                  </Box>
                  {!s.current && (
                    <Button
                      size="small"
                      color="error"
                      variant="outlined"
                      onClick={() => handleRevokeSession(s.session_id)}
                    >
                      撤销会话
                    </Button>
                  )}
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
      </Box>

      {/* 4. 紧急下线与注销 */}
      <Box component="section">
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <ShieldOutlinedIcon fontSize="small" />
            <Typography variant="h6" sx={{ fontWeight: 600 }}>
              安全保护
            </Typography>
          </Stack>
          {me.panic && (
            <Alert severity="warning">
              当前处于紧急下线状态：其他成员无法查看你的联系方式，活跃漂流瓶也已同步撤回。
            </Alert>
          )}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <Button
              variant={me.panic ? "outlined" : "contained"}
              color={me.panic ? "primary" : "error"}
              disabled={panicLoading}
              onClick={handleTogglePanic}
            >
              {me.panic ? "恢复联系方式显示" : "一键紧急隐藏联系方式"}
            </Button>
            <Button
              variant="outlined"
              color="error"
              onClick={() => setDeleteOpen(true)}
            >
              删除本站资料与会话
            </Button>
          </Stack>
        </Stack>
      </Box>

      <AdaptiveDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="确认删除本站资料？"
        maxWidth="xs"
        actions={
          <>
            <Box />
            <Stack direction="row" spacing={1}>
              <Button onClick={() => setDeleteOpen(false)}>取消</Button>
              <Button color="error" variant="contained" onClick={handleDeleteAccount}>
                确认删除
              </Button>
            </Stack>
          </>
        }
      >
        <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>
          此操作将清空你在 MTF群岛 的资料并撤销所有本站会话（不会删除你在 auth.mtf.mom 的主账号）。确定继续吗？
        </Typography>
      </AdaptiveDialog>
    </Stack>
  );
}
