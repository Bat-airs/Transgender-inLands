import { memo, useCallback, useMemo, useRef, useState } from "react";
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
import Select, { type SelectChangeEvent } from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import type { DateView } from "@mui/x-date-pickers/models";
import dayjs, { type Dayjs } from "dayjs";
import PhotoCameraRoundedIcon from "@mui/icons-material/PhotoCameraRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import SyncRoundedIcon from "@mui/icons-material/SyncRounded";
import ShieldOutlinedIcon from "@mui/icons-material/ShieldOutlined";
import DevicesOutlinedIcon from "@mui/icons-material/DevicesOutlined";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import {
  ApiClientError,
  backendRequest,
  backendUploadFile,
  clearClientAccessToken,
} from "~/lib/client/api";
import { useAppSession, useRefreshAppSession } from "~/lib/client/session-context";
import { hasPermission, RBAC_PERMS, roleDisplayName } from "~/lib/contracts/rbac";
import { AdaptiveDialog } from "~/components/AdaptiveDialog";
import { AvatarCropDialog } from "~/components/AvatarCropDialog";
import { GateRequiredView } from "~/components/GateRequiredView";
import { TotpSecurityCard } from "~/components/TotpSecurityCard";

interface SessionItem {
  session_id: string;
  device_label: string | null;
  current: boolean;
  created_at: number;
  last_seen_at: number;
}

interface MeProfileData {
  user_id: string;
  auth_source: string;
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

interface SelectOption {
  value: string;
  label: string;
}

// 模块级常量，避免每次渲染创建新引用触发 MUI DatePicker / Select 无效重建或全页重排
const HRT_PICKER_VIEWS: readonly DateView[] = ["year", "month"];
const BIRTHDAY_PICKER_VIEWS: readonly DateView[] = ["year", "month", "day"];
const HRT_MIN_DATE = dayjs("1970-01-01");
const BIRTHDAY_MIN_DATE = dayjs("1920-01-01");
const SELECT_MENU_PROPS = { disableScrollLock: true } as const;

const VISIBILITY_PUBLIC_FIRST: readonly SelectOption[] = [
  { value: "public", label: "公开展示" },
  { value: "hidden", label: "隐藏" },
];

const BIRTHDAY_VIS_OPTIONS: readonly SelectOption[] = [
  { value: "hidden", label: "默认隐藏" },
  { value: "public", label: "公开展示" },
];

const CONTACT_TYPE_OPTIONS: readonly SelectOption[] = [
  { value: "tg", label: "Telegram" },
  { value: "qq", label: "QQ" },
  { value: "wechat", label: "微信" },
  { value: "email", label: "邮箱" },
  { value: "other", label: "其他" },
];

const CONTACT_VIS_OPTIONS: readonly SelectOption[] = [
  { value: "request", label: "经我同意后可见（推荐）" },
  { value: "public", label: "登录成员直接可见" },
];

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/account");

  // 两步验证还没完成的会话：业务接口会返回 403 totp_required，
  // 这里直接给空资料让页面渲染（真正的输入被 TotpGate 挡住）。
  const pendingTotp = Boolean(session.totp_required);
  const meFallback: MeProfileData = {
    user_id: session.user.user_id,
    auth_source: "",
    idp_profile: {
      name: session.user.name ?? null,
      displayName: session.user.displayName ?? null,
      email: session.user.email ?? null,
      avatar: session.user.avatar ?? null,
      profile_version: 0,
    },
    status: "active",
    reviewed: true,
    panic: false,
    gate_passed: Boolean(session.gate_passed),
    city: "",
    region: "",
    district: "",
    gender: "",
    gender_vis: "hidden",
    bio: "",
    intent: [],
    birthday: "",
    birthday_vis: "hidden",
    hrt_start: "",
    hrt_vis: "hidden",
    twitter: "",
    twitter_vis: "hidden",
    contacts: [],
    contact_visibility: "request",
    coin_balance: 0,
  };

  const [me, cfg, sessRes] = await Promise.all([
    pendingTotp
      ? Promise.resolve(meFallback)
      : backendServerGet<MeProfileData>("profiles/me", session.accessToken),
    backendServerGet<{
      cities: string[];
      genders: Record<string, string>;
      intents: Record<string, string>;
    }>("site/config"),
    pendingTotp
      ? Promise.resolve({ sessions: [] as SessionItem[] })
      : backendServerGet<{ sessions: SessionItem[] }>(
          "auth/sessions",
          session.accessToken,
        ).catch(() => ({ sessions: [] as SessionItem[] })),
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

interface MemoSelectFieldProps {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
}

const MemoSelectField = memo(function MemoSelectField({
  label,
  value,
  options,
  onChange,
}: MemoSelectFieldProps) {
  const handleChange = useCallback(
    (e: SelectChangeEvent<string>) => {
      onChange(String(e.target.value));
    },
    [onChange],
  );

  const menuItems = useMemo(
    () =>
      options.map((opt) => (
        <MenuItem key={opt.value} value={opt.value}>
          {opt.label}
        </MenuItem>
      )),
    [options],
  );

  return (
    <FormControl fullWidth size="small">
      <InputLabel>{label}</InputLabel>
      <Select
        label={label}
        value={value}
        onChange={handleChange}
        MenuProps={SELECT_MENU_PROPS}
      >
        {menuItems}
      </Select>
    </FormControl>
  );
});

interface MemoTextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  errorText?: string;
  multiline?: boolean;
  minRows?: number;
}

const MemoTextField = memo(function MemoTextField({
  label,
  value,
  onChange,
  placeholder,
  errorText,
  multiline,
  minRows,
}: MemoTextFieldProps) {
  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(e.target.value);
    },
    [onChange],
  );

  return (
    <TextField
      label={label}
      size={multiline ? undefined : "small"}
      multiline={multiline}
      minRows={minRows}
      value={value}
      onChange={handleChange}
      placeholder={placeholder}
      error={Boolean(errorText)}
      helperText={errorText}
      fullWidth
    />
  );
});

interface MemoDatePickerFieldProps {
  label: string;
  views: readonly DateView[];
  format: string;
  minDate: Dayjs;
  rawValue: string;
  parseValue: (raw: string) => Dayjs | null;
  onChange: (formatted: string) => void;
  errorText?: string;
}

const MemoDatePickerField = memo(function MemoDatePickerField({
  label,
  views,
  format,
  minDate,
  rawValue,
  parseValue,
  onChange,
  errorText,
}: MemoDatePickerFieldProps) {
  const parsedValue = useMemo(() => parseValue(rawValue), [parseValue, rawValue]);

  const handleChange = useCallback(
    (v: Dayjs | null) => {
      onChange(v && v.isValid() ? v.format(format) : "");
    },
    [format, onChange],
  );

  const slotProps = useMemo(
    () => ({
      textField: {
        size: "small" as const,
        fullWidth: true,
        error: Boolean(errorText),
        helperText: errorText,
      },
      field: { clearable: true },
    }),
    [errorText],
  );

  return (
    <DatePicker
      label={label}
      views={views}
      openTo="year"
      format={format}
      disableFuture
      minDate={minDate}
      value={parsedValue}
      onChange={handleChange}
      slotProps={slotProps}
    />
  );
});

const parseHrtValue = (raw: string): Dayjs | null => (raw ? dayjs(`${raw}-01`) : null);
const parseBirthdayValue = (raw: string): Dayjs | null => (raw ? dayjs(raw) : null);

interface IntentCheckboxesFieldProps {
  intents: Record<string, string>;
  selected: string[];
  onToggle: (key: string) => void;
}

const IntentCheckboxesField = memo(function IntentCheckboxesField({
  intents,
  selected,
  onToggle,
}: IntentCheckboxesFieldProps) {
  const entries = useMemo(() => Object.entries(intents), [intents]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        交友意向
      </Typography>
      <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
        {entries.map(([k, label]) => (
          <FormControlLabel
            key={k}
            control={
              <Checkbox
                size="small"
                checked={selectedSet.has(k)}
                onChange={() => onToggle(k)}
              />
            }
            label={label}
          />
        ))}
      </Stack>
    </Box>
  );
});

interface IdpProfileSectionProps {
  me: MeProfileData;
  idpUser: MeProfileData["idp_profile"];
  profileVersion: number;
  userRoles: string[];
  canWriteProfile: boolean;
  authSource: string;
  idpAccountUrl: string;
  onRevalidate: () => void;
}

const IdpProfileSection = memo(function IdpProfileSection({
  me,
  idpUser,
  profileVersion,
  userRoles,
  canWriteProfile,
  authSource,
  idpAccountUrl,
  onRevalidate,
}: IdpProfileSectionProps) {
  const refreshAppSession = useRefreshAppSession();
  const { enqueueSnackbar } = useSnackbar();
  const fileRef = useRef<HTMLInputElement>(null);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropOpen, setCropOpen] = useState(false);

  const saveAvatar = useCallback(
    async (avatar: string) => {
      await backendRequest("profiles/me", {
        method: "PATCH",
        body: { avatar },
      });
      // PATCH 后刷新 JWT Session，右上角与公开页头像同步更新。
      await refreshAppSession();
      onRevalidate();
      enqueueSnackbar(avatar ? "头像已更新" : "头像已移除", { variant: "success" });
    },
    [enqueueSnackbar, onRevalidate, refreshAppSession],
  );

  const handleAvatarFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
        enqueueSnackbar("仅支持 PNG / JPEG / WebP / GIF 图片", { variant: "warning" });
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        enqueueSnackbar("头像图片不能超过 5MB", { variant: "warning" });
        return;
      }
      setCropFile(file);
      setCropOpen(true);
    },
    [enqueueSnackbar],
  );

  const uploadCroppedAvatar = useCallback(
    async (blob: Blob) => {
      setCropOpen(false);
      setSavingAvatar(true);
      try {
        const file = new File([blob], "avatar.png", { type: "image/png" });
        const uploaded = await backendUploadFile<{ url: string }>(file);
        await saveAvatar(uploaded.url);
      } catch (err) {
        if (err instanceof ApiClientError && err.fieldErrors.length > 0) {
          enqueueSnackbar(err.fieldErrors[0].message, { variant: "error" });
        } else {
          enqueueSnackbar(err instanceof Error ? err.message : "头像上传失败", {
            variant: "error",
          });
        }
      } finally {
        setSavingAvatar(false);
      }
    },
    [enqueueSnackbar, saveAvatar],
  );

  const handleRemoveAvatar = useCallback(async () => {
    setSavingAvatar(true);
    try {
      await saveAvatar("");
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "移除头像失败", {
        variant: "error",
      });
    } finally {
      setSavingAvatar(false);
    }
  }, [enqueueSnackbar, saveAvatar]);

  // MTF Auth (OIDC) 账号仍保留从 IDP 同步资料的能力；本地邮箱账号没有 IDP 凭据，不展示。
  const [syncingIdp, setSyncingIdp] = useState(false);
  const handleSyncIdp = useCallback(async () => {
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
        enqueueSnackbar(json.error?.message ?? "同步 MTF Auth 资料失败，请稍后重试", {
          variant: "warning",
        });
        return;
      }
      await refreshAppSession();
      enqueueSnackbar(
        `已从 MTF Auth 同步最新资料（v${json.profile_version ?? me.idp_profile.profile_version}）`,
        { variant: "success" },
      );
      onRevalidate();
    } catch {
      enqueueSnackbar("同步请求失败", { variant: "error" });
    } finally {
      setSyncingIdp(false);
    }
  }, [enqueueSnackbar, me.idp_profile.profile_version, onRevalidate, refreshAppSession]);

  return (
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
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: "center", flexWrap: "wrap" }}
          >
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {idpUser.displayName ?? idpUser.name ?? "未设置显示名"}
            </Typography>
            <Chip size="small" label={`资料版本 v${profileVersion}`} />
            {userRoles.map((r) => (
              <Chip
                key={r}
                size="small"
                variant="outlined"
                color={r === "pending_gate" ? "warning" : "success"}
                label={roleDisplayName(r)}
              />
            ))}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            用户名：{idpUser.name ?? "—"} · 邮箱：{idpUser.email ?? "—"}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
            用户标识：{me.user_id} · 鱼板币：{me.coin_balance}
          </Typography>
          {authSource === "idp" && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              从 MTF Auth 同步或重新登录时，头像与昵称会以 MTF Auth 的资料为准。
            </Typography>
          )}
        </Box>
        <Stack
          direction={{ xs: "row", sm: "column" }}
          spacing={1}
          useFlexGap
          sx={{ flexShrink: 0, flexWrap: "wrap" }}
        >
          <Button
            variant="contained"
            size="small"
            startIcon={<PhotoCameraRoundedIcon />}
            disabled={savingAvatar || !canWriteProfile}
            onClick={() => fileRef.current?.click()}
          >
            {savingAvatar ? "处理中..." : "修改头像"}
          </Button>
          <Button
            variant="outlined"
            size="small"
            color="inherit"
            startIcon={<DeleteOutlineRoundedIcon />}
            disabled={savingAvatar || !canWriteProfile || !idpUser.avatar}
            onClick={handleRemoveAvatar}
          >
            移除头像
          </Button>
          {authSource === "idp" && (
            <>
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
                variant="outlined"
                size="small"
                href={idpAccountUrl}
                target="_blank"
                rel="noopener noreferrer"
                endIcon={<OpenInNewRoundedIcon />}
              >
                MTF Auth 修改
              </Button>
            </>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={handleAvatarFile}
          />
        </Stack>
      </Stack>
      <AvatarCropDialog
        open={cropOpen}
        file={cropFile}
        onClose={() => setCropOpen(false)}
        onReselect={() => fileRef.current?.click()}
        onCropped={uploadCroppedAvatar}
      />
    </Box>
  );
});

interface ExtensionProfileFormProps {
  me: MeProfileData;
  cities: string[];
  genders: Record<string, string>;
  intents: Record<string, string>;
  canWriteProfile: boolean;
  onRevalidate: () => void;
}

const ExtensionProfileForm = memo(function ExtensionProfileForm({
  me,
  cities,
  genders,
  intents,
  canWriteProfile,
  onRevalidate,
}: ExtensionProfileFormProps) {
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

  const cityOptions = useMemo<SelectOption[]>(
    () => [{ value: "", label: "未填写" }, ...cities.map((c) => ({ value: c, label: c }))],
    [cities],
  );

  const genderOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "不填写" },
      ...Object.entries(genders).map(([k, v]) => ({ value: k, label: v })),
    ],
    [genders],
  );

  const handleGenderVisChange = useCallback(
    (v: string) => setGenderVis(v as "public" | "hidden"),
    [],
  );
  const handleHrtVisChange = useCallback(
    (v: string) => setHrtVis(v as "public" | "hidden"),
    [],
  );
  const handleBirthdayVisChange = useCallback(
    (v: string) => setBirthdayVis(v as "public" | "hidden"),
    [],
  );
  const handleTwitterVisChange = useCallback(
    (v: string) => setTwitterVis(v as "public" | "hidden"),
    [],
  );
  const handleContactVisChange = useCallback(
    (v: string) => setContactVis(v as "request" | "public"),
    [],
  );

  const toggleIntent = useCallback((key: string) => {
    setIntent((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }, []);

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
      onRevalidate();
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

  if (!canWriteProfile) {
    return (
      <Box component="section">
        <Stack spacing={2}>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            岛内社区扩展资料
          </Typography>
          <GateRequiredView
            compact
            featureName="岛内资料编辑"
            description="通过准入答题获得正式成员（member）角色后，即可填写并公开你的岛内名录资料。"
          />
        </Stack>
      </Box>
    );
  }

  return (
    <Box component="section">
      <Box component="form" onSubmit={handleSaveExtension}>
        <Stack spacing={2.5}>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            岛内社区扩展资料
          </Typography>

          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <MemoSelectField
                label="省 / 直辖市"
                value={city}
                options={cityOptions}
                onChange={setCity}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <MemoTextField
                label="所在市"
                value={region}
                onChange={setRegion}
                placeholder="例如：杭州"
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <MemoTextField
                label="区县（不公开，仅用于匹配）"
                value={district}
                onChange={setDistrict}
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoSelectField
                label="性别认同"
                value={gender}
                options={genderOptions}
                onChange={setGender}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoSelectField
                label="性别可见性"
                value={genderVis}
                options={VISIBILITY_PUBLIC_FIRST}
                onChange={handleGenderVisChange}
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoDatePickerField
                label="HRT 开始月份"
                views={HRT_PICKER_VIEWS}
                format="YYYY-MM"
                minDate={HRT_MIN_DATE}
                rawValue={hrtStart}
                parseValue={parseHrtValue}
                onChange={setHrtStart}
                errorText={fieldErrors.hrt_start}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoSelectField
                label="HRT 时间可见性"
                value={hrtVis}
                options={VISIBILITY_PUBLIC_FIRST}
                onChange={handleHrtVisChange}
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoDatePickerField
                label="出生日期"
                views={BIRTHDAY_PICKER_VIEWS}
                format="YYYY-MM-DD"
                minDate={BIRTHDAY_MIN_DATE}
                rawValue={birthday}
                parseValue={parseBirthdayValue}
                onChange={setBirthday}
                errorText={fieldErrors.birthday}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoSelectField
                label="生日可见性"
                value={birthdayVis}
                options={BIRTHDAY_VIS_OPTIONS}
                onChange={handleBirthdayVisChange}
              />
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoTextField
                label="X / Twitter 用户名（不含 @）"
                value={twitter}
                onChange={setTwitter}
                errorText={fieldErrors.twitter}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <MemoSelectField
                label="推特可见性"
                value={twitterVis}
                options={VISIBILITY_PUBLIC_FIRST}
                onChange={handleTwitterVisChange}
              />
            </Grid>
          </Grid>

          <MemoTextField
            label="个人简介（最多 300 字）"
            multiline
            minRows={3}
            value={bio}
            onChange={setBio}
            placeholder="介绍一下你的兴趣爱好，或者想认识什么样的朋友～"
            errorText={fieldErrors.bio}
          />

          <IntentCheckboxesField
            intents={intents}
            selected={intent}
            onToggle={toggleIntent}
          />

          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <MemoSelectField
                label="联系方式类型"
                value={contactType}
                options={CONTACT_TYPE_OPTIONS}
                onChange={setContactType}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <MemoTextField
                label="联系号码 / ID"
                value={contactValue}
                onChange={setContactValue}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <MemoSelectField
                label="联系方式策略"
                value={contactVis}
                options={CONTACT_VIS_OPTIONS}
                onChange={handleContactVisChange}
              />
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
  );
});

interface SessionsSectionProps {
  sessions: SessionItem[];
  onRevalidate: () => void;
}

const SessionsSection = memo(function SessionsSection({
  sessions,
  onRevalidate,
}: SessionsSectionProps) {
  const { enqueueSnackbar } = useSnackbar();

  const handleRevokeSession = useCallback(
    async (sid: string) => {
      try {
        await backendRequest(`auth/sessions/${sid}`, { method: "DELETE" });
        enqueueSnackbar("已下线该设备会话", { variant: "success" });
        onRevalidate();
      } catch (err) {
        enqueueSnackbar(err instanceof Error ? err.message : "下线失败", {
          variant: "error",
        });
      }
    },
    [enqueueSnackbar, onRevalidate],
  );

  const handleRevokeOthers = useCallback(async () => {
    try {
      await backendRequest("auth/sessions", { method: "DELETE" });
      enqueueSnackbar("已下线所有其他设备会话", { variant: "success" });
      onRevalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "操作失败", {
        variant: "error",
      });
    }
  }, [enqueueSnackbar, onRevalidate]);

  return (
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
  );
});

interface SecuritySectionProps {
  panic: boolean;
  onRevalidate: () => void;
}

const SecuritySection = memo(function SecuritySection({
  panic,
  onRevalidate,
}: SecuritySectionProps) {
  const { enqueueSnackbar } = useSnackbar();
  const [panicLoading, setPanicLoading] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const handleTogglePanic = useCallback(async () => {
    setPanicLoading(true);
    try {
      const res = await backendRequest<{ panic: boolean }>("profiles/me/panic", {
        method: "POST",
      });
      enqueueSnackbar(
        res.panic ? "已开启紧急下线，联系方式和漂流瓶已隐藏" : "已恢复显示联系方式",
        { variant: "info" },
      );
      onRevalidate();
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "操作失败", {
        variant: "error",
      });
    } finally {
      setPanicLoading(false);
    }
  }, [enqueueSnackbar, onRevalidate]);

  const handleDeleteAccount = useCallback(async () => {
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
  }, [enqueueSnackbar]);

  const handleCloseDelete = useCallback(() => setDeleteOpen(false), []);

  return (
    <Box component="section">
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <ShieldOutlinedIcon fontSize="small" />
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            安全保护
          </Typography>
        </Stack>
        {panic && (
          <Alert severity="warning">
            当前处于紧急下线状态：其他成员无法查看你的联系方式，活跃漂流瓶也已同步撤回。
          </Alert>
        )}
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <Button
            variant={panic ? "outlined" : "contained"}
            color={panic ? "primary" : "error"}
            disabled={panicLoading}
            onClick={handleTogglePanic}
          >
            {panic ? "恢复联系方式显示" : "一键紧急隐藏联系方式"}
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

      <AdaptiveDialog
        open={deleteOpen}
        onClose={handleCloseDelete}
        title="确认删除本站资料？"
        maxWidth="xs"
        actions={
          <>
            <Box />
            <Stack direction="row" spacing={1}>
              <Button onClick={handleCloseDelete}>取消</Button>
              <Button color="error" variant="contained" onClick={handleDeleteAccount}>
                确认删除
              </Button>
            </Stack>
          </>
        }
      >
        <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>
          此操作将清空你在 MTF群岛 的资料并撤销所有本站会话（登录邮箱不受影响）。确定继续吗？
        </Typography>
      </AdaptiveDialog>
    </Box>
  );
});

export default function AccountPage() {
  const { me, cities, genders, intents, sessions, idpAccountUrl } =
    useLoaderData<typeof loader>();
  const session = useAppSession();
  const revalidator = useRevalidator();

  // 用 ref 稳定 revalidate 回调引用，避免 revalidator.state 切换引发子区块无意义重渲染
  const revalidateRef = useRef(revalidator.revalidate);
  revalidateRef.current = revalidator.revalidate;
  const triggerRevalidate = useCallback(() => {
    revalidateRef.current();
  }, []);

  const idpUser = useMemo<MeProfileData["idp_profile"]>(
    () =>
      session?.user
        ? {
            name: session.user.name,
            displayName: session.user.displayName,
            email: session.user.email,
            avatar: session.user.avatar,
            profile_version: session.profile_version ?? me.idp_profile.profile_version,
          }
        : me.idp_profile,
    [me.idp_profile, session?.profile_version, session?.user],
  );

  const profileVersion = session?.profile_version ?? me.idp_profile.profile_version;

  const canWriteProfile = session
    ? hasPermission(session, RBAC_PERMS.PROFILE_WRITE_SELF)
    : me.gate_passed;

  const userRoles = useMemo(
    () =>
      session?.roles?.length
        ? session.roles
        : [me.gate_passed ? "member" : "pending_gate"],
    [me.gate_passed, session?.roles],
  );

  return (
    <Stack spacing={4.5} sx={{ pb: 4 }}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          我的资料与账号安全
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {me.auth_source === "idp"
            ? "头像可在下方上传、更换或移除；你也可以从 MTF Auth 同步资料或前往 MTF Auth 修改。昵称、用户名与邮箱由账号系统管理。"
            : "头像由本站托管，可在下方直接上传、更换或移除；昵称、用户名与邮箱由账号系统管理，如需修改请联系管理员。"}
        </Typography>
      </Box>

      {/* 1. 本站头像与账号资料（独立 memo 区块） */}
      <IdpProfileSection
        me={me}
        idpUser={idpUser}
        profileVersion={profileVersion}
        userRoles={userRoles}
        canWriteProfile={canWriteProfile}
        authSource={me.auth_source}
        idpAccountUrl={idpAccountUrl}
        onRevalidate={triggerRevalidate}
      />

      {/* 2. 岛内社区扩展资料（独立 memo 表单，字段级隔离） */}
      <ExtensionProfileForm
        me={me}
        cities={cities}
        genders={genders}
        intents={intents}
        canWriteProfile={canWriteProfile}
        onRevalidate={triggerRevalidate}
      />

      {/* 3. 在线设备与会话管理（独立 memo 区块） */}
      <SessionsSection sessions={sessions} onRevalidate={triggerRevalidate} />

      {/* 3.5 两步验证（TOTP） */}
      <TotpSecurityCard />

      {/* 4. 紧急下线与注销（独立 memo 区块，弹窗状态完全与表单隔离） */}
      <SecuritySection panic={me.panic} onRevalidate={triggerRevalidate} />
    </Stack>
  );
}
