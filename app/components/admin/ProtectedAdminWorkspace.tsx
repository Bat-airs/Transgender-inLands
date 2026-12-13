import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  Alert,
  AppBar,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  Drawer,
  FormControl,
  IconButton,
  InputLabel,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Toolbar,
  Tooltip,
  Typography,
} from "@mui/material";
import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import PeopleOutlineRoundedIcon from "@mui/icons-material/PeopleOutlineRounded";
import FlagOutlinedIcon from "@mui/icons-material/FlagOutlined";
import ConfirmationNumberOutlinedIcon from "@mui/icons-material/ConfirmationNumberOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import EmojiEventsOutlinedIcon from "@mui/icons-material/EmojiEventsOutlined";
import QuizOutlinedIcon from "@mui/icons-material/QuizOutlined";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlinedIcon from "@mui/icons-material/LightModeOutlined";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";
import ManageAccountsOutlinedIcon from "@mui/icons-material/ManageAccountsOutlined";
import { useSnackbar } from "notistack";
import { AdaptiveDialog } from "~/components/AdaptiveDialog";
import { ThemePickerButton } from "~/components/ThemePickerPopover";
import {
  ApiClientError,
  backendRequest,
  signOut,
} from "~/lib/client/api";
import type { AppealStatus } from "~/lib/server/auth-backend.server";
import { useAppSession } from "~/lib/client/session-context";
import { hasPermission, RBAC_PERMS, roleDisplayName } from "~/lib/contracts/rbac";
import { useWorkspaceTheme } from "~/lib/theme/theme-context";

const ADMIN_DRAWER_WIDTH = 248;

type AdminSection = "overview" | "users" | "reports" | "tickets" | "rbac" | "config" | "quiz" | "coin_tasks";

const VALID_SECTIONS = new Set<AdminSection>([
  "overview",
  "users",
  "reports",
  "tickets",
  "rbac",
  "config",
  "quiz",
  "coin_tasks",
]);

interface OverviewResponse {
  stats: {
    users_total: number;
    users_pending_review: number;
    posts_active: number;
    reports_open: number;
    tickets_open: number;
    quiz_active: number;
  };
  audit_logs: Array<{
    audit_id: string;
    actor_id: string;
    action: string;
    target: string;
    created_at: number;
  }>;
}

interface AdminUserRow {
  user_id: string;
  name: string | null;
  display_name: string | null;
  email: string | null;
  avatar: string | null;
  city: string;
  region: string;
  status: string;
  suspension_id: string | null;
  appeal_status: AppealStatus | null;
  appeal_text: string | null;
  submitted_at: number | null;
  reviewed: boolean;
  gate_passed: boolean;
  is_admin: boolean;
  roles?: string[];
  coin_balance: number;
  created_at: number;
}

interface RBACRoleCatalogItem {
  role_code: string;
  name: string;
  level: number;
  description: string;
  permissions: string[];
}

interface RBACPermissionCatalogItem {
  perm_code: string;
  category: string;
  name: string;
  description: string;
}

interface AdminReportRow {
  report_id: string;
  reporter_user_id: string;
  reporter_name: string | null;
  target_type: string;
  target_id: string;
  target_preview: string;
  reason: string;
  detail: string;
  status: string;
  created_at: number;
}

interface AdminTicketRow {
  ticket_id: string;
  conv_id?: string;
  user_id: string;
  author_name: string | null;
  subject: string;
  last_body: string | null;
  status: string;
  created_at: number;
  updated_at: number;
}

interface AdminQuizRow {
  qst_id: string;
  cat: string;
  type: string;
  prompt: string;
  options: string[];
  answer_index: number;
  score: number;
  gate_kind: string;
  status: string;
}

interface AdminCoinTaskRow {
  task_id: string;
  title: string;
  description: string;
  reward: number;
  audience: "all" | "newcomer";
  recurring: "once" | "daily";
  condition_key: "none" | "post" | "comment" | "signin" | "profile" | "expr";
  condition_count: number;
  condition_text: string;
  active: boolean;
  created_by: string;
  created_at: number;
  updated_at: number;
}

const COIN_CONDITION_OPTIONS: Array<{ value: AdminCoinTaskRow["condition_key"]; label: string }> = [
  { value: "none", label: "无（点击即领取）" },
  { value: "post", label: "发帖 N 条" },
  { value: "comment", label: "评论 N 条" },
  { value: "signin", label: "累计签到 N 天" },
  { value: "profile", label: "完善个人资料" },
  { value: "expr", label: "自定义表达式（写判断代码）" },
];

const COIN_EXPR_VARS =
  "posts_total 发帖数 / comments_total 评论数 / signin_total 累计签到 / signin_streak 连签天数 / coin_balance 余额 / days_since_signup 注册天数 / is_newcomer 新人 / profile_complete 资料完善 / is_admin 管理员";

interface AdminNavItem {
  key: AdminSection;
  label: string;
  description: string;
  icon: ReactNode;
  badgeKey?: keyof OverviewResponse["stats"];
}

const ADMIN_NAV_GROUPS: Array<{ label: string; items: AdminNavItem[] }> = [
  {
    label: "概览",
    items: [
      {
        key: "overview",
        label: "总览与审计",
        description: "查看站点核心运行指标与最近管理操作审计记录。",
        icon: <DashboardOutlinedIcon fontSize="small" />,
      },
    ],
  },
  {
    label: "社区治理",
    items: [
      {
        key: "users",
        label: "成员与审核",
        description: "检索岛民资料、通过公开资料审核、放行答题或封禁账号。",
        icon: <PeopleOutlineRoundedIcon fontSize="small" />,
        badgeKey: "users_pending_review",
      },
      {
        key: "reports",
        label: "举报处置",
        description: "审核社区举报记录，支持受理隐藏内容或驳回。",
        icon: <FlagOutlinedIcon fontSize="small" />,
        badgeKey: "reports_open",
      },
      {
        key: "tickets",
        label: "工单处理",
        description: "查看并回复成员提交的申诉与支持工单。",
        icon: <ConfirmationNumberOutlinedIcon fontSize="small" />,
        badgeKey: "tickets_open",
      },
    ],
  },
  {
    label: "系统设置",
    items: [
      {
        key: "rbac",
        label: "角色与权限",
        description: "查看全站 RBAC 角色层级与权限矩阵（含门禁晋升与后台分级权限）。",
        icon: <AdminPanelSettingsOutlinedIcon fontSize="small" />,
      },
      {
        key: "config",
        label: "站点配置",
        description: "编辑站点运行配置项（site_config）并实时生效。",
        icon: <SettingsOutlinedIcon fontSize="small" />,
      },
      {
        key: "coin_tasks",
        label: "鱼板币任务",
        description: "发布运营任务（新人 / 全体），用户可在鱼板币页领取奖励。",
        icon: <EmojiEventsOutlinedIcon fontSize="small" />,
      },
      {
        key: "quiz",
        label: "准入题库",
        description: "按分类管理准入测试题目与启停状态。",
        icon: <QuizOutlinedIcon fontSize="small" />,
      },
    ],
  },
];

const ALL_ADMIN_ITEMS = ADMIN_NAV_GROUPS.flatMap((g) => g.items);

function fmtTime(sec: number): string {
  if (!sec) return "-";
  try {
    return new Date(sec * 1000).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return String(sec);
  }
}

export default function ProtectedAdminWorkspace({
  initialOverview,
}: {
  initialOverview: OverviewResponse;
}) {
  const { enqueueSnackbar } = useSnackbar();
  const session = useAppSession();
  const navigate = useNavigate();
  const { themeMode, toggleLightDark } = useWorkspaceTheme();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawSection = searchParams.get("section") as AdminSection | null;
  const activeSection: AdminSection =
    rawSection && VALID_SECTIONS.has(rawSection) ? rawSection : "overview";

  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountAnchor, setAccountAnchor] = useState<HTMLElement | null>(null);
  const [loading, setLoading] = useState(false);

  const [overview, setOverview] = useState<OverviewResponse>(initialOverview);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [userStatusFilter, setUserStatusFilter] = useState("all");

  const [reports, setReports] = useState<AdminReportRow[]>([]);
  const [reportFilter, setReportFilter] = useState("open");

  const [tickets, setTickets] = useState<AdminTicketRow[]>([]);
  const [ticketFilter, setTicketFilter] = useState("open");
  const [replyTarget, setReplyTarget] = useState<AdminTicketRow | null>(null);
  const [replyContent, setReplyContent] = useState("");
  const [replyCloseTicket, setReplyCloseTicket] = useState(false);

  const [configMap, setConfigMap] = useState<Record<string, string>>({});
  const [savingConfig, setSavingConfig] = useState(false);

  const [quizRows, setQuizRows] = useState<AdminQuizRow[]>([]);
  const [quizSearch, setQuizSearch] = useState("");

  const [coinTasks, setCoinTasks] = useState<AdminCoinTaskRow[]>([]);
  const [coinTaskTitle, setCoinTaskTitle] = useState("");
  const [coinTaskDesc, setCoinTaskDesc] = useState("");
  const [coinTaskReward, setCoinTaskReward] = useState("5");
  const [coinTaskAudience, setCoinTaskAudience] = useState<"all" | "newcomer">("all");
  const [coinTaskRecurring, setCoinTaskRecurring] = useState<"once" | "daily">("once");
  const [coinTaskCondKey, setCoinTaskCondKey] = useState<AdminCoinTaskRow["condition_key"]>("none");
  const [coinTaskCondCount, setCoinTaskCondCount] = useState("1");
  const [coinTaskCondText, setCoinTaskCondText] = useState("");
  const [savingCoinTask, setSavingCoinTask] = useState(false);

  const [rbacRoles, setRbacRoles] = useState<RBACRoleCatalogItem[]>([]);
  const [rbacPerms, setRbacPerms] = useState<RBACPermissionCatalogItem[]>([]);
  const [moderationTarget, setModerationTarget] = useState<AdminUserRow | null>(null);
  const [savingDecision, setSavingDecision] = useState(false);
  const reviewing = moderationTarget?.appeal_status === "pending";
  const [roleEditTarget, setRoleEditTarget] = useState<AdminUserRow | null>(null);
  const [roleEditDraft, setRoleEditDraft] = useState<string[]>([]);
  const [roleEditReason, setRoleEditReason] = useState("");
  const [savingRoles, setSavingRoles] = useState(false);

  const canManageRBAC = hasPermission(session, RBAC_PERMS.ADMIN_RBAC_MANAGE);
  const canManageRoot = hasPermission(session, RBAC_PERMS.ADMIN_RBAC_ROOT);

  const currentNavMeta =
    ALL_ADMIN_ITEMS.find((item) => item.key === activeSection) ?? ALL_ADMIN_ITEMS[0];

  const handleSelectSection = (next: AdminSection) => {
    setMobileOpen(false);
    setSearchParams(
      (prev) => {
        const sp = new URLSearchParams(prev);
        if (next === "overview") sp.delete("section");
        else sp.set("section", next);
        return sp;
      },
      { replace: true },
    );
  };

  const reportError = useCallback(
    (err: unknown, fallback: string) => {
      const msg = err instanceof ApiClientError ? err.message : fallback;
      enqueueSnackbar(msg, { variant: "error" });
    },
    [enqueueSnackbar],
  );

  const refreshOverviewStats = useCallback(async () => {
    try {
      const data = await backendRequest<OverviewResponse>("admin/overview");
      setOverview(data);
    } catch {
      // 静默忽略徽标统计刷新失败
    }
  }, []);

  const loadSection = useCallback(
    async (section: AdminSection) => {
      setLoading(true);
      try {
        if (section === "overview") {
          const data = await backendRequest<OverviewResponse>("admin/overview");
          setOverview(data);
        } else if (section === "users") {
          const qs = new URLSearchParams();
          if (userSearch.trim()) qs.set("q", userSearch.trim());
          if (userStatusFilter !== "all") qs.set("status", userStatusFilter);
          const data = await backendRequest<{ users: AdminUserRow[] }>(
            `admin/users${qs.toString() ? `?${qs.toString()}` : ""}`,
          );
          setUsers(data.users ?? []);
        } else if (section === "reports") {
          const qs = reportFilter !== "all" ? `?status=${encodeURIComponent(reportFilter)}` : "";
          const data = await backendRequest<{ reports: AdminReportRow[] }>(`admin/reports${qs}`);
          setReports(data.reports ?? []);
        } else if (section === "tickets") {
          const data = await backendRequest<{ tickets: AdminTicketRow[] }>("admin/tickets");
          const all = data.tickets ?? [];
          setTickets(
            ticketFilter === "all" ? all : all.filter((item) => item.status === ticketFilter),
          );
        } else if (section === "rbac") {
          const data = await backendRequest<{
            roles: RBACRoleCatalogItem[];
            permissions: RBACPermissionCatalogItem[];
          }>("admin/rbac/roles");
          setRbacRoles(data.roles ?? []);
          setRbacPerms(data.permissions ?? []);
        } else if (section === "config") {
          const data = await backendRequest<{ config: Record<string, string> }>("admin/config");
          setConfigMap(data.config ?? {});
        } else if (section === "quiz") {
          const qs = quizSearch.trim() ? `?q=${encodeURIComponent(quizSearch.trim())}` : "";
          const data = await backendRequest<{ questions: AdminQuizRow[] }>(`admin/quiz${qs}`);
          setQuizRows(data.questions ?? []);
        } else if (section === "coin_tasks") {
          const data = await backendRequest<{ tasks: AdminCoinTaskRow[] }>("admin/coin-tasks");
          setCoinTasks(data.tasks ?? []);
        }
      } catch (err) {
        reportError(err, "加载管理数据失败");
      } finally {
        setLoading(false);
      }
    },
    [userSearch, userStatusFilter, reportFilter, ticketFilter, quizSearch, reportError],
  );

  useEffect(() => {
    if (activeSection === "overview") return;
    void loadSection(activeSection);
  }, [activeSection, loadSection]);

  const handleSignOut = async () => {
    setAccountAnchor(null);
    await signOut();
  };

  const handleUserAction = async (
    userId: string,
    patch: Record<string, unknown>,
    successMsg: string,
  ) => {
    try {
      await backendRequest(`admin/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: patch,
      });
      enqueueSnackbar(successMsg, { variant: "success" });
      await Promise.all([loadSection("users"), refreshOverviewStats()]);
      return true;
    } catch (err) {
      reportError(err, "更新成员状态失败");
      return false;
    }
  };

  const moderate = async (decision: "approved" | "rejected" | "ban") => {
    if (!moderationTarget) return;
    setSavingDecision(true);
    try {
      const ok = await handleUserAction(
        moderationTarget.user_id,
        decision === "ban"
          ? { status: "banned" }
          : { suspension_id: moderationTarget.suspension_id, appeal_decision: decision },
        decision === "ban" ? "已封禁该成员并注销全部会话"
          : decision === "approved" ? "已批准申诉并解封" : "已拒绝申诉，维持暂停",
      );
      if (ok) setModerationTarget(null);
    } finally {
      setSavingDecision(false);
    }
  };

  const openRoleEditor = async (user: AdminUserRow) => {
    setRoleEditTarget(user);
    setRoleEditDraft(
      user.roles?.length ? [...user.roles] : [user.gate_passed ? "member" : "pending_gate"],
    );
    setRoleEditReason("");
    if (rbacRoles.length === 0) {
      try {
        const data = await backendRequest<{
          roles: RBACRoleCatalogItem[];
          permissions: RBACPermissionCatalogItem[];
        }>("admin/rbac/roles");
        setRbacRoles(data.roles ?? []);
        setRbacPerms(data.permissions ?? []);
      } catch {
        // ignore
      }
    }
  };

  const toggleRoleInDraft = (code: string) => {
    setRoleEditDraft((prev) =>
      prev.includes(code) ? prev.filter((r) => r !== code) : [...prev, code],
    );
  };

  const handleSaveUserRoles = async () => {
    if (!roleEditTarget) return;
    setSavingRoles(true);
    try {
      await backendRequest(`admin/users/${encodeURIComponent(roleEditTarget.user_id)}/roles`, {
        method: "PUT",
        body: {
          roles: roleEditDraft,
          reason: roleEditReason.trim() || "admin_rbac_panel",
        },
      });
      enqueueSnackbar("已更新成员角色与权限", { variant: "success" });
      setRoleEditTarget(null);
      await Promise.all([loadSection("users"), refreshOverviewStats()]);
    } catch (err) {
      reportError(err, "更新角色权限失败");
    } finally {
      setSavingRoles(false);
    }
  };

  const handleReportAction = async (
    reportId: string,
    action: "uphold" | "dismiss",
  ) => {
    try {
      await backendRequest(`admin/reports/${encodeURIComponent(reportId)}`, {
        method: "PATCH",
        body: { action },
      });
      enqueueSnackbar(action === "uphold" ? "已受理并隐藏目标内容" : "已驳回该举报", {
        variant: "success",
      });
      await Promise.all([loadSection("reports"), refreshOverviewStats()]);
    } catch (err) {
      reportError(err, "处理举报失败");
    }
  };

  const handleReplyTicket = async () => {
    if (!replyTarget || (!replyContent.trim() && !replyCloseTicket)) return;
    try {
      await backendRequest(`admin/tickets/${encodeURIComponent(replyTarget.ticket_id)}/replies`, {
        method: "POST",
        body: {
          body: replyContent.trim(),
          close: replyCloseTicket,
        },
      });
      enqueueSnackbar(replyCloseTicket ? "已回复并关闭工单" : "工单回复已发送", {
        variant: "success",
      });
      setReplyTarget(null);
      setReplyContent("");
      setReplyCloseTicket(false);
      await Promise.all([loadSection("tickets"), refreshOverviewStats()]);
    } catch (err) {
      reportError(err, "回复工单失败");
    }
  };

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    try {
      await backendRequest("admin/config", {
        method: "PUT",
        body: configMap,
      });
      enqueueSnackbar("站点配置已保存", { variant: "success" });
    } catch (err) {
      reportError(err, "保存配置失败");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleToggleQuiz = async (row: AdminQuizRow) => {
    const nextStatus = row.status === "active" ? "disabled" : "active";
    try {
      await backendRequest(`admin/quiz/${encodeURIComponent(row.qst_id)}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      enqueueSnackbar(nextStatus === "active" ? "题目已启用" : "题目已停用", {
        variant: "success",
      });
      await Promise.all([loadSection("quiz"), refreshOverviewStats()]);
    } catch (err) {
      reportError(err, "更新题目状态失败");
    }
  };

  const handleCreateCoinTask = async () => {
    const title = coinTaskTitle.trim();
    const reward = Number(coinTaskReward);
    if (!title) {
      enqueueSnackbar("请填写任务名称", { variant: "warning" });
      return;
    }
    if (!Number.isFinite(reward) || reward <= 0) {
      enqueueSnackbar("奖励需为正整数", { variant: "warning" });
      return;
    }
    setSavingCoinTask(true);
    try {
      const condCount = Math.max(1, Math.floor(Number(coinTaskCondCount) || 1));
      await backendRequest("admin/coin-tasks", {
        method: "POST",
        body: {
          title,
          description: coinTaskDesc.trim(),
          reward: Math.floor(reward),
          audience: coinTaskAudience,
          recurring: coinTaskRecurring,
          condition_key: coinTaskCondKey,
          condition_count: coinTaskCondKey === "none" || coinTaskCondKey === "expr" ? 1 : condCount,
          condition_text: coinTaskCondText.trim(),
        },
      });
      enqueueSnackbar("任务已发布", { variant: "success" });
      setCoinTaskTitle("");
      setCoinTaskDesc("");
      setCoinTaskReward("5");
      setCoinTaskAudience("all");
      setCoinTaskRecurring("once");
      setCoinTaskCondKey("none");
      setCoinTaskCondCount("1");
      setCoinTaskCondText("");
      await loadSection("coin_tasks");
    } catch (err) {
      reportError(err, "发布任务失败");
    } finally {
      setSavingCoinTask(false);
    }
  };

  const handleToggleCoinTask = async (row: AdminCoinTaskRow) => {
    try {
      await backendRequest(`admin/coin-tasks/${encodeURIComponent(row.task_id)}`, {
        method: "PATCH",
        body: { active: !row.active },
      });
      enqueueSnackbar(row.active ? "任务已下架" : "任务已上架", { variant: "success" });
      await loadSection("coin_tasks");
    } catch (err) {
      reportError(err, "更新任务失败");
    }
  };

  const displayName = session?.user.displayName ?? session?.user.name ?? "管理员";
  const accountSub = session?.user.email ?? session?.user.user_id ?? "";

  const statItems = [
    { label: "成员总数", value: overview.stats.users_total },
    { label: "待审核资料", value: overview.stats.users_pending_review },
    { label: "活跃帖子", value: overview.stats.posts_active },
    { label: "待处理举报", value: overview.stats.reports_open },
    { label: "待回复工单", value: overview.stats.tickets_open },
    { label: "启用题库", value: overview.stats.quiz_active },
  ];

  const drawerContent = (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", p: 1.5 }}>
      <Stack direction="row" spacing={1.25} sx={{ px: 1.25, py: 1.5, alignItems: "center" }}>
        <Box
          component="img"
          src="/logo.png"
          alt="MTF群岛"
          sx={{ width: 28, height: 28, borderRadius: "8px" }}
        />
        <Typography variant="subtitle1" noWrap sx={{ fontWeight: 700 }}>
          管理后台
        </Typography>
        <Chip size="small" color="primary" variant="outlined" label="Admin" sx={{ height: 20 }} />
      </Stack>

      <Stack spacing={2.25} sx={{ flex: 1, overflowY: "auto", pt: 1, pb: 1.5 }}>
        {ADMIN_NAV_GROUPS.map((group) => (
          <Box key={group.label}>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ px: 1.5, pb: 0.5, display: "block", fontWeight: 600 }}
            >
              {group.label}
            </Typography>
            <Stack sx={{ gap: 0.5 }}>
              {group.items.map((item) => {
                const selected = activeSection === item.key;
                const badgeCount = item.badgeKey ? overview.stats[item.badgeKey] : 0;
                return (
                  <ListItemButton
                    key={item.key}
                    selected={selected}
                    onClick={() => handleSelectSection(item.key)}
                    sx={{
                      minHeight: 40,
                      px: 1.5,
                    }}
                  >
                    <ListItemIcon sx={{ minWidth: 34, color: "inherit" }}>
                      {item.icon}
                    </ListItemIcon>
                    <ListItemText
                      primary={item.label}
                      slotProps={{
                        primary: { variant: "body2", sx: { fontWeight: selected ? 600 : 400 } },
                      }}
                    />
                    {badgeCount > 0 && (
                      <Chip
                        size="small"
                        color="warning"
                        label={badgeCount > 99 ? "99+" : badgeCount}
                        sx={{ height: 20, fontSize: 11, fontWeight: 600 }}
                      />
                    )}
                  </ListItemButton>
                );
              })}
            </Stack>
          </Box>
        ))}
      </Stack>

      <Box sx={{ pt: 1 }}>
        <ListItemButton
          component={Link}
          to="/"
          onClick={() => setMobileOpen(false)}
          sx={{
            minHeight: 40,
            px: 1.5,
            color: "text.secondary",
          }}
        >
          <ListItemIcon sx={{ minWidth: 34, color: "inherit" }}>
            <ArrowBackRoundedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary="返回群岛首页"
            slotProps={{ primary: { variant: "body2", sx: { fontWeight: 500 } } }}
          />
        </ListItemButton>
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: "flex", minHeight: "100vh", bgcolor: "transparent" }}>
      <AppBar
        position="fixed"
        color="default"
        elevation={0}
        sx={{
          width: { md: `calc(100% - ${ADMIN_DRAWER_WIDTH}px)` },
          ml: { md: `${ADMIN_DRAWER_WIDTH}px` },
        }}
      >
        <Toolbar sx={{ gap: 1 }}>
          <IconButton
            edge="start"
            aria-label="打开管理后台导航"
            onClick={() => setMobileOpen((v) => !v)}
            sx={{ display: { md: "none" } }}
          >
            <MenuRoundedIcon />
          </IconButton>
          <Box sx={{ flex: 1 }} />
          <ThemePickerButton />
          <Tooltip title={themeMode === "dark" ? "切换到浅色模式" : "切换到深色模式"}>
            <IconButton aria-label="切换深浅色模式" onClick={toggleLightDark}>
              {themeMode === "dark" ? (
                <LightModeOutlinedIcon fontSize="small" />
              ) : (
                <DarkModeOutlinedIcon fontSize="small" />
              )}
            </IconButton>
          </Tooltip>
          <Tooltip title="管理员账户">
            <IconButton
              size="small"
              aria-label="打开管理员账户菜单"
              onClick={(e) => setAccountAnchor(e.currentTarget)}
              sx={{ p: 0.35 }}
            >
              <Avatar
                src={session?.user.avatar ?? undefined}
                alt={displayName}
                sx={{ width: 34, height: 34 }}
              >
                {displayName.slice(0, 1).toUpperCase()}
              </Avatar>
            </IconButton>
          </Tooltip>
          <Menu
            anchorEl={accountAnchor}
            open={Boolean(accountAnchor)}
            onClose={() => setAccountAnchor(null)}
            anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
            transformOrigin={{ vertical: "top", horizontal: "right" }}
            slotProps={{
              paper: {
                elevation: 6,
                sx: { mt: 1, minWidth: 252, borderRadius: "12px", p: 0.75 },
              },
            }}
          >
            <Stack direction="row" spacing={1.5} sx={{ px: 1.5, py: 1.25, alignItems: "center" }}>
              <Avatar src={session?.user.avatar ?? undefined} sx={{ width: 40, height: 40 }}>
                {displayName.slice(0, 1).toUpperCase()}
              </Avatar>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="subtitle2" noWrap sx={{ fontWeight: 700 }}>
                  {displayName}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
                  {accountSub}
                </Typography>
              </Box>
            </Stack>
            <Divider sx={{ my: 0.5 }} />
            <MenuItem
              onClick={() => {
                setAccountAnchor(null);
                navigate("/account");
              }}
              sx={{ borderRadius: "8px", gap: 1.25 }}
            >
              <ManageAccountsOutlinedIcon fontSize="small" />
              个人资料与会话
            </MenuItem>
            <MenuItem
              onClick={() => {
                setAccountAnchor(null);
                navigate("/");
              }}
              sx={{ borderRadius: "8px", gap: 1.25 }}
            >
              <ArrowBackRoundedIcon fontSize="small" />
              返回群岛首页
            </MenuItem>
            <Divider sx={{ my: 0.5 }} />
            <MenuItem
              onClick={() => void handleSignOut()}
              sx={{ borderRadius: "8px", gap: 1.25, color: "error.main" }}
            >
              <LogoutRoundedIcon fontSize="small" />
              退出登录
            </MenuItem>
          </Menu>
        </Toolbar>
      </AppBar>

      <Box
        component="nav"
        aria-label="管理后台导航"
        sx={{ width: { md: ADMIN_DRAWER_WIDTH }, flexShrink: { md: 0 } }}
      >
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{
            display: { xs: "block", md: "none" },
            "& .MuiDrawer-paper": {
              width: ADMIN_DRAWER_WIDTH,
              boxSizing: "border-box",
            },
          }}
        >
          {drawerContent}
        </Drawer>
        <Drawer
          variant="permanent"
          open
          sx={{
            display: { xs: "none", md: "block" },
            "& .MuiDrawer-paper": {
              width: ADMIN_DRAWER_WIDTH,
              boxSizing: "border-box",
            },
          }}
        >
          {drawerContent}
        </Drawer>
      </Box>

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          minWidth: 0,
          px: { xs: 2, sm: 3, md: 3.5 },
          pb: 4,
          pt: 1.5,
        }}
      >
        <Toolbar />
        <Stack spacing={2.5} sx={{ maxWidth: 1280, mx: "auto", width: "100%" }}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1.5}
            sx={{ justifyContent: "space-between", alignItems: { sm: "center" } }}
          >
            <Box>
              <Typography variant="h5" sx={{ fontWeight: 700 }}>
                {currentNavMeta.label}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {currentNavMeta.description}
              </Typography>
            </Box>
            <Button
              size="small"
              variant="outlined"
              startIcon={<RefreshRoundedIcon />}
              disabled={loading}
              onClick={() => void loadSection(activeSection)}
            >
              刷新数据
            </Button>
          </Stack>

          {activeSection === "overview" && (
            <Stack spacing={2.5}>
              <Box
                sx={{
                  display: "grid",
                  gap: 2,
                  gridTemplateColumns: {
                    xs: "repeat(2, minmax(0, 1fr))",
                    md: "repeat(3, minmax(0, 1fr))",
                    lg: "repeat(6, minmax(0, 1fr))",
                  },
                }}
              >
                {statItems.map((item) => (
                  <Card key={item.label} variant="outlined">
                    <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                      <Typography variant="caption" color="text.secondary">
                        {item.label}
                      </Typography>
                      <Typography variant="h4" sx={{ fontWeight: 700, mt: 0.5 }}>
                        {item.value}
                      </Typography>
                    </CardContent>
                  </Card>
                ))}
              </Box>

              <Card variant="outlined">
                <CardContent>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
                    最近管理审计记录
                  </Typography>
                  {overview.audit_logs.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      暂无审计记录
                    </Typography>
                  ) : (
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>时间</TableCell>
                            <TableCell>操作人</TableCell>
                            <TableCell>动作</TableCell>
                            <TableCell>目标</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {overview.audit_logs.map((row) => (
                            <TableRow key={row.audit_id}>
                              <TableCell sx={{ whiteSpace: "nowrap" }}>
                                {fmtTime(row.created_at)}
                              </TableCell>
                              <TableCell sx={{ fontFamily: "monospace", fontSize: 12 }}>
                                {row.actor_id}
                              </TableCell>
                              <TableCell>
                                <Chip size="small" label={row.action} />
                              </TableCell>
                              <TableCell sx={{ fontFamily: "monospace", fontSize: 12 }}>
                                {row.target}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </CardContent>
              </Card>
            </Stack>
          )}

          {activeSection === "users" && (
            <Stack spacing={2}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <TextField
                  size="small"
                  label="搜索用户（ID / 昵称 / 邮箱 / 城市）"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadSection("users");
                  }}
                  sx={{ minWidth: { sm: 300 } }}
                />
                <FormControl size="small" sx={{ minWidth: 160 }}>
                  <InputLabel>状态筛选</InputLabel>
                  <Select
                    value={userStatusFilter}
                    label="状态筛选"
                    onChange={(e) => setUserStatusFilter(e.target.value)}
                  >
                    <MenuItem value="all">全部状态</MenuItem>
                    <MenuItem value="pending_review">待审核</MenuItem>
                    <MenuItem value="active">已公开</MenuItem>
                    <MenuItem value="hidden">已隐藏</MenuItem>
                    <MenuItem value="pending_appeal">申诉待处理</MenuItem>
                    <MenuItem value="banned">已封禁</MenuItem>
                  </Select>
                </FormControl>
                <Button variant="contained" onClick={() => void loadSection("users")}>
                  查询
                </Button>
              </Stack>

              <Card variant="outlined">
                {loading && users.length === 0 ? (
                  <Box sx={{ p: 2.5 }}>
                    <Skeleton variant="rounded" height={180} />
                  </Box>
                ) : (
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>成员</TableCell>
                          <TableCell>地区</TableCell>
                          <TableCell>状态</TableCell>
                          <TableCell>审核 / 答题</TableCell>
                          <TableCell>操作</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {users.map((u) => (
                          <TableRow key={u.user_id}>
                            <TableCell>
                              <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
                                <Avatar src={u.avatar ?? undefined} sx={{ width: 32, height: 32 }}>
                                  {(u.display_name || u.name || "U").slice(0, 1).toUpperCase()}
                                </Avatar>
                                <Box>
                                  <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                                    <Typography
                                      component={Link}
                                      to={`/u/${encodeURIComponent(u.user_id)}`}
                                      variant="body2"
                                      sx={{
                                        fontWeight: 600,
                                        color: "text.primary",
                                        textDecoration: "none",
                                        "&:hover": { textDecoration: "underline" },
                                      }}
                                    >
                                      {u.display_name || u.name || "未命名"}
                                    </Typography>
                                    {(u.roles?.length ? u.roles : [u.gate_passed ? "member" : "pending_gate"]).map((r) => (
                                      <Chip
                                        key={r}
                                        size="small"
                                        color={
                                          r === "rootadmin" || r === "superadmin"
                                            ? "secondary"
                                            : r === "admin" || r === "reviewer"
                                              ? "primary"
                                              : r === "member"
                                                ? "success"
                                                : "warning"
                                        }
                                        variant={r === "member" || r === "pending_gate" ? "outlined" : "filled"}
                                        label={roleDisplayName(r)}
                                      />
                                    ))}
                                  </Stack>
                                  <Typography
                                    variant="caption"
                                    color="text.secondary"
                                    sx={{ fontFamily: "monospace" }}
                                  >
                                    {u.user_id}
                                  </Typography>
                                </Box>
                              </Stack>
                            </TableCell>
                            <TableCell>{[u.city, u.region].filter(Boolean).join(" · ") || "-"}</TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                color={
                                  u.status === "banned"
                                    ? "error"
                                    : u.status === "active"
                                      ? "success"
                                      : "default"
                                }
                                label={u.appeal_status === "pending" ? "申诉待处理"
                                  : u.appeal_status === "rejected" ? "申诉已拒绝"
                                  : u.status === "banned" ? "已封禁" : u.status}
                              />
                            </TableCell>
                            <TableCell>
                              <Stack direction="row" spacing={0.75}>
                                <Chip
                                  size="small"
                                  variant="outlined"
                                  color={u.reviewed ? "success" : "warning"}
                                  label={u.reviewed ? "已审核" : "待审核"}
                                />
                                <Chip
                                  size="small"
                                  variant="outlined"
                                  color={u.gate_passed ? "success" : "default"}
                                  label={u.gate_passed ? "已过题" : "未过题"}
                                />
                              </Stack>
                            </TableCell>
                            <TableCell>
                              <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap" }}>
                                {!u.reviewed && (
                                  <Button
                                    size="small"
                                    variant="contained"
                                    onClick={() =>
                                      void handleUserAction(
                                        u.user_id,
                                        { reviewed: true },
                                        "已通过成员资料审核",
                                      )
                                    }
                                  >
                                    通过审核
                                  </Button>
                                )}
                                {!u.gate_passed && (
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    onClick={() =>
                                      void handleUserAction(
                                        u.user_id,
                                        { gate_passed: true },
                                        "已标记通过准入答题",
                                      )
                                    }
                                  >
                                    放行答题
                                  </Button>
                                )}
                                {canManageRBAC && u.user_id !== session?.user.user_id && (
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    onClick={() => void openRoleEditor(u)}
                                  >
                                    角色
                                  </Button>
                                )}
                                {u.appeal_status === "pending" ? (
                                  <Button size="small" variant="contained" onClick={() => setModerationTarget(u)}>
                                    处理申诉
                                  </Button>
                                ) : u.status !== "banned" ? (
                                  <Button
                                    size="small"
                                    color="error"
                                    variant="outlined"
                                    disabled={u.user_id === session?.user.user_id}
                                    onClick={() => setModerationTarget(u)}
                                  >
                                    封禁
                                  </Button>
                                ) : (
                                  <Button
                                    size="small"
                                    color="success"
                                    variant="outlined"
                                    onClick={() =>
                                      void handleUserAction(
                                        u.user_id,
                                        { status: "active" },
                                        "已解封该成员",
                                      )
                                    }
                                  >
                                    解封
                                  </Button>
                                )}
                              </Stack>
                            </TableCell>
                          </TableRow>
                        ))}
                        {users.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                              <Typography variant="body2" color="text.secondary">
                                没有匹配的成员记录
                              </Typography>
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Card>
            </Stack>
          )}

          {activeSection === "reports" && (
            <Stack spacing={2}>
              <Stack direction="row" spacing={1.5}>
                <FormControl size="small" sx={{ minWidth: 160 }}>
                  <InputLabel>举报状态</InputLabel>
                  <Select
                    value={reportFilter}
                    label="举报状态"
                    onChange={(e) => setReportFilter(e.target.value)}
                  >
                    <MenuItem value="open">待处理</MenuItem>
                    <MenuItem value="upheld">已受理</MenuItem>
                    <MenuItem value="dismissed">已驳回</MenuItem>
                    <MenuItem value="all">全部</MenuItem>
                  </Select>
                </FormControl>
              </Stack>

              <Card variant="outlined">
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>时间</TableCell>
                        <TableCell>目标</TableCell>
                        <TableCell>举报原因</TableCell>
                        <TableCell>状态</TableCell>
                        <TableCell>操作</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {reports.map((r) => (
                        <TableRow key={r.report_id}>
                          <TableCell sx={{ whiteSpace: "nowrap" }}>{fmtTime(r.created_at)}</TableCell>
                          <TableCell>
                            <Chip size="small" label={r.target_type} sx={{ mr: 0.75 }} />
                            <Typography component="span" variant="caption" sx={{ fontFamily: "monospace" }}>
                              {r.target_id}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ maxWidth: 340 }}>
                            <Typography variant="body2">{r.reason}</Typography>
                            {r.detail && (
                              <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                                {r.detail}
                              </Typography>
                            )}
                            {r.target_preview && (
                              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                                内容摘要：{r.target_preview}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              color={
                                r.status === "open"
                                  ? "warning"
                                  : r.status === "upheld"
                                    ? "success"
                                    : "default"
                              }
                              label={r.status}
                            />
                          </TableCell>
                          <TableCell>
                            {r.status === "open" ? (
                              <Stack direction="row" spacing={0.75}>
                                <Button
                                  size="small"
                                  color="error"
                                  variant="contained"
                                  onClick={() => void handleReportAction(r.report_id, "uphold")}
                                >
                                  受理并隐藏
                                </Button>
                                <Button
                                  size="small"
                                  variant="outlined"
                                  onClick={() => void handleReportAction(r.report_id, "dismiss")}
                                >
                                  驳回
                                </Button>
                              </Stack>
                            ) : (
                              <Typography variant="caption" color="text.secondary">
                                已结案
                              </Typography>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                      {reports.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                            <Typography variant="body2" color="text.secondary">
                              暂无举报记录
                            </Typography>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Card>
            </Stack>
          )}

          {activeSection === "tickets" && (
            <Stack spacing={2}>
              <Stack direction="row" spacing={1.5}>
                <FormControl size="small" sx={{ minWidth: 160 }}>
                  <InputLabel>工单状态</InputLabel>
                  <Select
                    value={ticketFilter}
                    label="工单状态"
                    onChange={(e) => setTicketFilter(e.target.value)}
                  >
                    <MenuItem value="open">待处理</MenuItem>
                    <MenuItem value="closed">已关闭</MenuItem>
                    <MenuItem value="all">全部</MenuItem>
                  </Select>
                </FormControl>
              </Stack>

              <Stack spacing={1.5}>
                {tickets.map((t) => (
                  <Card key={t.ticket_id} variant="outlined">
                    <CardContent>
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ justifyContent: "space-between", alignItems: "flex-start" }}
                      >
                        <Box>
                          <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
                            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                              {t.subject}
                            </Typography>
                            <Chip
                              size="small"
                              color={t.status === "open" ? "warning" : "default"}
                              label={t.status === "open" ? "待处理" : "已关闭"}
                            />
                          </Stack>
                          <Typography variant="caption" color="text.secondary">
                            提交者：{t.author_name || "成员"} ({t.user_id}) · {fmtTime(t.created_at)}
                          </Typography>
                        </Box>
                        <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                          {t.conv_id && (
                            <Button
                              component={Link}
                              to={`/chat?conv=${encodeURIComponent(t.conv_id)}`}
                              size="small"
                              variant="outlined"
                            >
                              进入工单会话
                            </Button>
                          )}
                          {t.status !== "closed" && (
                            <Button
                              size="small"
                              variant="contained"
                              onClick={() => {
                                setReplyTarget(t);
                                setReplyContent("");
                                setReplyCloseTicket(false);
                              }}
                            >
                              快捷回复
                            </Button>
                          )}
                        </Stack>
                      </Stack>
                      <Divider sx={{ my: 1.5 }} />
                      <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                        {t.last_body || "（暂无消息内容）"}
                      </Typography>
                    </CardContent>
                  </Card>
                ))}
                {tickets.length === 0 && <Alert severity="info">当前筛选条件下暂无工单</Alert>}
              </Stack>
            </Stack>
          )}

          {activeSection === "config" && (
            <Card variant="outlined">
              <CardContent>
                <Stack spacing={2}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    站点运行配置（site_config）
                  </Typography>
                  {Object.keys(configMap).length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      暂无配置项
                    </Typography>
                  ) : (
                    Object.entries(configMap).map(([k, v]) => (
                      <TextField
                        key={k}
                        size="small"
                        fullWidth
                        multiline={v.length > 60 || k.includes("intro") || k.includes("notice")}
                        minRows={v.length > 60 ? 2 : 1}
                        label={k}
                        value={v}
                        onChange={(e) => setConfigMap((prev) => ({ ...prev, [k]: e.target.value }))}
                      />
                    ))
                  )}
                  <Box>
                    <Button
                      variant="contained"
                      disabled={savingConfig}
                      onClick={() => void handleSaveConfig()}
                    >
                      {savingConfig ? "保存中..." : "保存配置"}
                    </Button>
                  </Box>
                </Stack>
              </CardContent>
            </Card>
          )}

          {activeSection === "rbac" && (
            <Stack spacing={2.5}>
              <Alert severity="info">
                全站门禁由 RBAC 角色驱动：新成员默认为「待准入成员（pending_gate）」，通过准入答题后自动晋升为「群岛成员（member）」解锁全部社区互动能力；后台角色按层级 0–3 逐级管控并禁止修改自身角色以防自锁。
              </Alert>

              {loading && rbacRoles.length === 0 ? (
                <Skeleton variant="rounded" height={220} />
              ) : (
                <Stack spacing={2}>
                  {rbacRoles.map((role) => (
                    <Card key={role.role_code} variant="outlined">
                      <CardContent>
                        <Stack spacing={1.25}>
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{ alignItems: "center", flexWrap: "wrap" }}
                          >
                            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                              {role.name}
                            </Typography>
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`${role.role_code} · level ${role.level}`}
                              sx={{ fontFamily: "monospace", fontSize: "0.74rem" }}
                            />
                          </Stack>
                          <Typography variant="body2" color="text.secondary">
                            {role.description}
                          </Typography>
                          <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
                            {role.permissions.map((permCode) => {
                              const meta = rbacPerms.find((p) => p.perm_code === permCode);
                              return (
                                <Tooltip key={permCode} title={meta?.description ?? permCode}>
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={meta ? `${meta.name} (${permCode})` : permCode}
                                    sx={{ fontSize: "0.72rem" }}
                                  />
                                </Tooltip>
                              );
                            })}
                          </Stack>
                        </Stack>
                      </CardContent>
                    </Card>
                  ))}
                </Stack>
              )}
            </Stack>
          )}

          {activeSection === "quiz" && (
            <Stack spacing={2}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <TextField
                  size="small"
                  label="搜索题库（题干 / 分类 / 解析）"
                  value={quizSearch}
                  onChange={(e) => setQuizSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadSection("quiz");
                  }}
                  sx={{ minWidth: { sm: 300 } }}
                />
                <Button variant="contained" onClick={() => void loadSection("quiz")}>
                  查询
                </Button>
              </Stack>

              <Card variant="outlined">
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>分类</TableCell>
                        <TableCell>题干</TableCell>
                        <TableCell>分值</TableCell>
                        <TableCell>状态</TableCell>
                        <TableCell>操作</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {quizRows.map((q) => (
                        <TableRow key={q.qst_id}>
                          <TableCell>
                            <Chip size="small" label={q.cat || "-"} />
                          </TableCell>
                          <TableCell sx={{ maxWidth: 480 }}>
                            <Typography variant="body2">{q.prompt}</Typography>
                            <Typography variant="caption" color="text.secondary">
                              正确答案：{q.options?.[q.answer_index] ?? `#${q.answer_index}`}
                            </Typography>
                          </TableCell>
                          <TableCell>{q.score}</TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              color={q.status === "active" ? "success" : "default"}
                              label={q.status === "active" ? "启用" : "停用"}
                            />
                          </TableCell>
                          <TableCell>
                            <Button
                              size="small"
                              variant="outlined"
                              color={q.status === "active" ? "warning" : "success"}
                              onClick={() => void handleToggleQuiz(q)}
                            >
                              {q.status === "active" ? "停用" : "启用"}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {quizRows.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                            <Typography variant="body2" color="text.secondary">
                              暂无题目
                            </Typography>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Card>
            </Stack>
          )}

          {activeSection === "coin_tasks" && (
            <Stack spacing={2}>
              <Card variant="outlined">
                <CardContent>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
                    发布新任务
                  </Typography>
                  <Stack spacing={1.5}>
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                      <TextField
                        size="small"
                        label="任务名称（用户可见）"
                        value={coinTaskTitle}
                        onChange={(e) => setCoinTaskTitle(e.target.value)}
                        slotProps={{ htmlInput: { maxLength: 60 } }}
                        sx={{ flex: 1 }}
                      />
                      <TextField
                        size="small"
                        label="奖励（鱼板币）"
                        type="number"
                        value={coinTaskReward}
                        onChange={(e) => setCoinTaskReward(e.target.value)}
                        slotProps={{ htmlInput: { min: 1, max: 1000 } }}
                        sx={{ width: { sm: 160 } }}
                      />
                    </Stack>
                    <TextField
                      size="small"
                      label="任务说明（可选）"
                      value={coinTaskDesc}
                      onChange={(e) => setCoinTaskDesc(e.target.value)}
                      slotProps={{ htmlInput: { maxLength: 300 } }}
                      multiline
                      minRows={2}
                    />
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                      <TextField
                        select
                        size="small"
                        label="受众"
                        value={coinTaskAudience}
                        onChange={(e) => setCoinTaskAudience(e.target.value as "all" | "newcomer")}
                        sx={{ minWidth: 180 }}
                      >
                        <MenuItem value="all">全体成员</MenuItem>
                        <MenuItem value="newcomer">新人（注册 30 天内）</MenuItem>
                      </TextField>
                      <TextField
                        select
                        size="small"
                        label="领取周期"
                        value={coinTaskRecurring}
                        onChange={(e) => setCoinTaskRecurring(e.target.value as "once" | "daily")}
                        sx={{ minWidth: 180 }}
                      >
                        <MenuItem value="once">一次性</MenuItem>
                        <MenuItem value="daily">每日一次</MenuItem>
                      </TextField>
                    </Stack>
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                      <TextField
                        select
                        size="small"
                        label="达成条件"
                        value={coinTaskCondKey}
                        onChange={(e) =>
                          setCoinTaskCondKey(e.target.value as AdminCoinTaskRow["condition_key"])
                        }
                        slotProps={{ select: { name: "coin-task-condition-key" } }}
                        sx={{ minWidth: 200 }}
                      >
                        {COIN_CONDITION_OPTIONS.map((opt) => (
                          <MenuItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </MenuItem>
                        ))}
                      </TextField>
                      {coinTaskCondKey !== "none" && coinTaskCondKey !== "profile" && coinTaskCondKey !== "expr" && (
                        <TextField
                          size="small"
                          label={coinTaskCondKey === "signin" ? "签到天数" : "数量"}
                          type="number"
                          value={coinTaskCondCount}
                          onChange={(e) => setCoinTaskCondCount(e.target.value)}
                          slotProps={{ htmlInput: { min: 1, max: 1000 } }}
                          sx={{ width: { sm: 140 } }}
                        />
                      )}
                      {coinTaskCondKey !== "expr" && (
                        <TextField
                          size="small"
                          label="条件描述（选填，留空自动生成）"
                          value={coinTaskCondText}
                          onChange={(e) => setCoinTaskCondText(e.target.value)}
                          slotProps={{ htmlInput: { maxLength: 200 } }}
                          sx={{ flex: 1 }}
                        />
                      )}
                    </Stack>
                    {coinTaskCondKey === "expr" && (
                      <TextField
                        fullWidth
                        multiline
                        minRows={4}
                        maxRows={10}
                        label="条件表达式（如 posts_total >= 3 && comments_total >= 1）"
                        value={coinTaskCondText}
                        onChange={(e) => setCoinTaskCondText(e.target.value)}
                        slotProps={{
                          htmlInput: {
                            maxLength: 200,
                            style: { fontFamily: "monospace", fontSize: 14, lineHeight: 1.7 },
                          },
                        }}
                        helperText={`可用变量：${COIN_EXPR_VARS}；支持 && || ! == != > >= < <= 与 + - * / % 和括号`}
                        sx={{ mt: 1.5, flex: 1 }}
                      />
                    )}
                    <Button
                      variant="contained"
                      disabled={savingCoinTask}
                      onClick={() => void handleCreateCoinTask()}
                      sx={{ alignSelf: "flex-start" }}
                    >
                      {savingCoinTask ? "发布中…" : "发布任务"}
                    </Button>
                  </Stack>
                </CardContent>
              </Card>

              <Card variant="outlined">
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>任务</TableCell>
                        <TableCell>奖励</TableCell>
                        <TableCell>受众</TableCell>
                        <TableCell>周期</TableCell>
                        <TableCell>状态</TableCell>
                        <TableCell>操作</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {coinTasks.map((t) => (
                        <TableRow key={t.task_id}>
                          <TableCell sx={{ maxWidth: 420 }}>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {t.title}
                            </Typography>
                            {t.description && (
                              <Typography variant="caption" color="text.secondary">
                                {t.description}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>+{t.reward}</TableCell>
                          <TableCell>
                            <Chip size="small" label={t.audience === "newcomer" ? "新人" : "全体"} />
                          </TableCell>
                          <TableCell>{t.recurring === "daily" ? "每日" : "一次性"}</TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              color={t.active ? "success" : "default"}
                              label={t.active ? "上架中" : "已下架"}
                            />
                          </TableCell>
                          <TableCell>
                            <Button
                              size="small"
                              variant="outlined"
                              color={t.active ? "warning" : "success"}
                              onClick={() => void handleToggleCoinTask(t)}
                            >
                              {t.active ? "下架" : "上架"}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {coinTasks.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={6} align="center" sx={{ py: 4 }}>
                            <Typography variant="body2" color="text.secondary">
                              还没有任务，先发布一个
                            </Typography>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Card>
            </Stack>
          )}
        </Stack>
      </Box>

      <AdaptiveDialog
        open={Boolean(moderationTarget)}
        onClose={() => setModerationTarget(null)}
        title={reviewing ? "处理暂停申诉" : "确认封禁成员"}
        loading={savingDecision}
        actions={
          <>
            <Button disabled={savingDecision} onClick={() => setModerationTarget(null)}>取消</Button>
            {reviewing ? (
              <>
                <Button color="error" disabled={savingDecision} onClick={() => void moderate("rejected")}>
                  拒绝申诉
                </Button>
                <Button variant="contained" disabled={savingDecision} onClick={() => void moderate("approved")}>
                  批准并解封
                </Button>
              </>
            ) : (
              <Button color="error" variant="contained" disabled={savingDecision} onClick={() => void moderate("ban")}>
                确认封禁
              </Button>
            )}
          </>
        }
      >
        <Stack spacing={2} sx={{ overflowWrap: "anywhere" }}>
          <Typography variant="subtitle1">
            {moderationTarget?.display_name || moderationTarget?.name || moderationTarget?.user_id}
          </Typography>
          {reviewing ? (
            <>
              <Typography variant="caption" color="text.secondary">
                提交于 {fmtTime(moderationTarget.submitted_at!)}
              </Typography>
              <Typography sx={{ whiteSpace: "pre-wrap" }}>{moderationTarget.appeal_text}</Typography>
              <Alert severity="warning">拒绝后将维持暂停，该成员不能就本次封禁再次申诉。</Alert>
            </>
          ) : (
            <Typography>封禁后会立即注销该成员在本站的全部会话。再次登录时，该成员可以提交一次申诉。</Typography>
          )}
        </Stack>
      </AdaptiveDialog>

      <AdaptiveDialog
        open={Boolean(roleEditTarget)}
        onClose={() => setRoleEditTarget(null)}
        title={`分配角色：${roleEditTarget?.display_name || roleEditTarget?.name || roleEditTarget?.user_id || ""}`}
        maxWidth="sm"
        actions={
          <>
            <Button onClick={() => setRoleEditTarget(null)} disabled={savingRoles}>
              取消
            </Button>
            <Button
              variant="contained"
              disabled={savingRoles}
              onClick={() => void handleSaveUserRoles()}
            >
              {savingRoles ? "保存中..." : "保存角色"}
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            点击下方角色标签勾选或取消；取消全部正式角色时将自动回退为「待准入成员（pending_gate）」。
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
            {(rbacRoles.length
              ? rbacRoles
              : [
                  { role_code: "rootadmin", name: "超级管理员", level: 0, description: "", permissions: [] },
                  { role_code: "superadmin", name: "高级管理员", level: 1, description: "", permissions: [] },
                  { role_code: "admin", name: "管理员", level: 2, description: "", permissions: [] },
                  { role_code: "reviewer", name: "审核员", level: 3, description: "", permissions: [] },
                  { role_code: "member", name: "群岛成员", level: 10, description: "", permissions: [] },
                  { role_code: "pending_gate", name: "待准入成员", level: 20, description: "", permissions: [] },
                ]
            ).map((role) => {
              const selected = roleEditDraft.includes(role.role_code);
              const disabled =
                (role.role_code === "rootadmin" || role.role_code === "superadmin") &&
                !canManageRoot;
              return (
                <Chip
                  key={role.role_code}
                  clickable={!disabled}
                  disabled={disabled}
                  color={selected ? "primary" : "default"}
                  variant={selected ? "filled" : "outlined"}
                  label={`${role.name} (${role.role_code})`}
                  onClick={() => !disabled && toggleRoleInDraft(role.role_code)}
                />
              );
            })}
          </Stack>
          <TextField
            size="small"
            label="变更原因（写入审计日志）"
            placeholder="例如：人工核验放行 / 授予审核员权限"
            value={roleEditReason}
            onChange={(e) => setRoleEditReason(e.target.value)}
            fullWidth
          />
        </Stack>
      </AdaptiveDialog>

      <AdaptiveDialog
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={`回复工单：${replyTarget?.subject ?? ""}`}
        maxWidth="sm"
        actions={
          <>
            <Button onClick={() => setReplyTarget(null)}>取消</Button>
            <Button
              variant="contained"
              disabled={!replyContent.trim() && !replyCloseTicket}
              onClick={() => void handleReplyTicket()}
            >
              发送回复
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            label="回复内容"
            multiline
            minRows={4}
            fullWidth
            value={replyContent}
            onChange={(e) => setReplyContent(e.target.value)}
          />
          <Stack direction="row" spacing={1}>
            <Chip
              clickable
              color={replyCloseTicket ? "primary" : "default"}
              variant={replyCloseTicket ? "filled" : "outlined"}
              label={replyCloseTicket ? "回复后同时关闭工单（已勾选）" : "回复后同时关闭工单"}
              onClick={() => setReplyCloseTicket((v) => !v)}
            />
          </Stack>
        </Stack>
      </AdaptiveDialog>
    </Box>
  );
}
