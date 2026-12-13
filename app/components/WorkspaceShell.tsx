import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useNavigation } from "react-router";
import AppBar from "@mui/material/AppBar";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import Fade from "@mui/material/Fade";
import IconButton from "@mui/material/IconButton";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import Toolbar from "@mui/material/Toolbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import BottomNavigation from "@mui/material/BottomNavigation";
import BottomNavigationAction from "@mui/material/BottomNavigationAction";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlinedIcon from "@mui/icons-material/LightModeOutlined";
import ExploreOutlinedIcon from "@mui/icons-material/ExploreOutlined";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import WaterOutlinedIcon from "@mui/icons-material/WaterOutlined";
import ChatBubbleOutlineRoundedIcon from "@mui/icons-material/ChatBubbleOutlineRounded";
import QuizOutlinedIcon from "@mui/icons-material/QuizOutlined";
import ConfirmationNumberOutlinedIcon from "@mui/icons-material/ConfirmationNumberOutlined";
import LocalFloristOutlinedIcon from "@mui/icons-material/LocalFloristOutlined";
import ManageAccountsOutlinedIcon from "@mui/icons-material/ManageAccountsOutlined";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import PersonOutlineRoundedIcon from "@mui/icons-material/PersonOutlineRounded";
import BookmarkBorderRoundedIcon from "@mui/icons-material/BookmarkBorderRounded";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";
import type { AppSession } from "~/lib/server/auth.server";
import { hasPermission, needsGate, RBAC_PERMS } from "~/lib/contracts/rbac";
import { useWorkspaceTheme } from "~/lib/theme/theme-context";
import { signOut } from "~/lib/client/api";
import { ThemePickerButton } from "./ThemePickerPopover";
import { NotificationBellButton } from "./NotificationCenterDialog";
import {
  getProductSkeletonVariant,
  ProductPageSkeleton,
} from "./ProductPageSkeleton";

const PENDING_SKELETON_DELAY_MS = 200;

const DRAWER_WIDTH = 248;

/** 移动端底部导航：一级入口 → 路由前缀 */
const BOTTOM_TABS = [
  { value: "/", label: "发现", icon: <ExploreOutlinedIcon /> },
  { value: "/feed", label: "广场", icon: <ForumOutlinedIcon /> },
  { value: "/chat", label: "消息", icon: <ChatBubbleOutlineRoundedIcon /> },
  { value: "/memorial", label: "互动", icon: <LocalFloristOutlinedIcon /> },
  { value: "/account", label: "我的", icon: <PersonOutlineRoundedIcon /> },
] as const;

function bottomTabFor(pathname: string): string {
  if (pathname === "/") return "/";
  if (pathname.startsWith("/feed")) return "/feed";
  if (pathname.startsWith("/chat")) return "/chat";
  if (pathname.startsWith("/account") || pathname.startsWith("/u/")) return "/account";
  if (
    ["/memorial", "/meet", "/coins", "/tickets", "/bookmarks", "/gate"].some((p) =>
      pathname.startsWith(p),
    )
  ) {
    return "/memorial";
  }
  return "/";
}

interface NavGroup {
  label: string;
  items: {
    to: string;
    label: string;
    icon: ReactNode;
    authOnly?: boolean;
    adminOnly?: boolean;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "发现",
    items: [
      { to: "/", label: "群岛名录", icon: <ExploreOutlinedIcon fontSize="small" /> },
      { to: "/feed", label: "广场交流", icon: <ForumOutlinedIcon fontSize="small" /> },
      { to: "/memorial", label: "纪念墙", icon: <LocalFloristOutlinedIcon fontSize="small" /> },
    ],
  },
  {
    label: "社群互动",
    items: [
      { to: "/meet", label: "漂流瓶", icon: <WaterOutlinedIcon fontSize="small" />, authOnly: true },
      { to: "/chat", label: "消息聊天", icon: <ChatBubbleOutlineRoundedIcon fontSize="small" />, authOnly: true },
      { to: "/gate", label: "准入答题", icon: <QuizOutlinedIcon fontSize="small" />, authOnly: true },
    ],
  },
  {
    label: "我的",
    items: [
      { to: "/account", label: "我的资料与会话", icon: <ManageAccountsOutlinedIcon fontSize="small" />, authOnly: true },
      {
        to: "/coins",
        label: "鱼板币",
        icon: <Box component="span" aria-hidden="true" sx={{ fontSize: "1.25rem", lineHeight: 1 }}>🍥</Box>,
        authOnly: true,
      },
      { to: "/tickets", label: "工单支持", icon: <ConfirmationNumberOutlinedIcon fontSize="small" />, authOnly: true },
    ],
  },
  {
    label: "管理",
    items: [
      {
        to: "/admin",
        label: "管理后台",
        icon: <AdminPanelSettingsOutlinedIcon fontSize="small" />,
        authOnly: true,
        adminOnly: true,
      },
    ],
  },
];

export function WorkspaceShell({
  session,
  reducedMotion,
  children,
}: {
  session: AppSession | null;
  reducedMotion: boolean;
  children: ReactNode;
}) {
  const { themeMode, toggleLightDark } = useWorkspaceTheme();
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountAnchor, setAccountAnchor] = useState<HTMLElement | null>(null);
  const [showPendingSkeleton, setShowPendingSkeleton] = useState(false);
  const hasNavigatedRef = useRef(false);
  const prevPathRef = useRef<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const muiTheme = useTheme();
  const isMobile = useMediaQuery(muiTheme.breakpoints.down("md"));
  const sidebarWidth = desktopOpen ? DRAWER_WIDTH : 0;
  const { transitions } = muiTheme;
  const widthTransition = transitions.create("width", {
    duration: desktopOpen ? transitions.duration.enteringScreen : transitions.duration.leavingScreen,
    easing: desktopOpen ? transitions.easing.easeOut : transitions.easing.sharp,
  });
  const inChat = location.pathname.startsWith("/chat");
  const showBottomNav = isMobile && !inChat;

  const accountMenuOpen = Boolean(accountAnchor);

  useEffect(() => {
    setMobileOpen(false);
  }, [isMobile, location.key]);

  const pendingPath = navigation.location?.pathname ?? "";
  // 仅在跨路由导航（pathname 真正变化）且等待超过 200ms 时展示目标页 Skeleton；
  // 同路由筛选、分页、提交或 revalidate 保留当前内容不闪屏。
  const isCrossRoutePending =
    navigation.state === "loading" &&
    pendingPath !== "" &&
    pendingPath !== location.pathname;

  useEffect(() => {
    if (prevPathRef.current !== null && prevPathRef.current !== location.pathname) {
      hasNavigatedRef.current = true;
    }
    prevPathRef.current = location.pathname;
  }, [location.pathname]);

  useEffect(() => {
    if (!isCrossRoutePending) {
      setShowPendingSkeleton(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowPendingSkeleton(true);
    }, PENDING_SKELETON_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isCrossRoutePending, pendingPath]);

  const handleCloseAccountMenu = () => {
    setAccountAnchor(null);
  };

  const handleSignOut = async () => {
    handleCloseAccountMenu();
    await signOut();
  };

  const drawerContent = (
    <Box component="nav" aria-label="主导航" sx={{ display: "flex", flexDirection: "column", height: "100%", p: 1.5 }}>
      <Stack direction="row" spacing={1.25} sx={{ px: 1.25, py: 1.5, alignItems: "center" }}>
        <Box
          component="img"
          src="/logo.png"
          alt="MTF群岛"
          sx={{ width: 28, height: 28, borderRadius: "8px" }}
        />
        <Typography variant="subtitle1" noWrap sx={{ fontWeight: 700 }}>
          MTF群岛
        </Typography>
      </Stack>

      <Stack spacing={2.25} sx={{ flex: 1, overflowY: "auto", pt: 1, pb: 1.5 }}>
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter(
            (i) =>
              (!i.authOnly || Boolean(session)) &&
              (!i.adminOnly || hasPermission(session, RBAC_PERMS.ADMIN_ACCESS)),
          );
          if (!visibleItems.length) return null;
          return (
            <Box key={group.label}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ px: 1.5, pb: 0.5, display: "block", fontWeight: 600 }}
              >
                {group.label}
              </Typography>
              {/* Cloudreve 规范：独立圆角导航行之间显式保留 4px (gap: 0.5) 间距 */}
              <Stack sx={{ gap: 0.5 }}>
                {visibleItems.map((item) => {
                  const navPath = isCrossRoutePending ? pendingPath : location.pathname;
                  const selected =
                    item.to === "/"
                      ? navPath === "/"
                      : navPath.startsWith(item.to);
                  return (
                    <ListItemButton
                      key={item.to}
                      component={Link}
                      to={item.to}
                      selected={selected}
                      aria-current={location.pathname === item.to ? "page" : undefined}
                      onClick={() => setMobileOpen(false)}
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
                        slotProps={{ primary: { variant: "body2", sx: { fontWeight: selected ? 600 : 400 } } }}
                      />
                      {item.to === "/gate" && needsGate(session) && (
                        <Chip
                          size="small"
                          color="warning"
                          variant="outlined"
                          label="待完成"
                          sx={{ height: 20, fontSize: "0.68rem", ml: 0.5 }}
                        />
                      )}
                    </ListItemButton>
                  );
                })}
              </Stack>
            </Box>
          );
        })}
      </Stack>
    </Box>
  );

  const shouldShowPendingSkeleton = showPendingSkeleton && isCrossRoutePending;
  const effectivePath = shouldShowPendingSkeleton ? pendingPath : location.pathname;
  const skeletonVariant = getProductSkeletonVariant(effectivePath);
  const isFullViewportPage = effectivePath.startsWith("/chat");
  // 个人主页允许两侧装饰栏；装饰编辑器同样需要更宽的工作区。
  const isProfilePage =
    effectivePath.startsWith("/u/") || effectivePath === "/me/decor";
  const isDedicatedAdminShell =
    hasPermission(session, RBAC_PERMS.ADMIN_ACCESS) &&
    (location.pathname === "/admin" || location.pathname.startsWith("/admin/"));
  const displayName =
    session?.user.displayName ?? session?.user.name ?? "群岛成员";
  const accountSub = session?.user.email ?? session?.user.user_id ?? "";

  if (isDedicatedAdminShell) {
    return <>{children}</>;
  }

  return (
    <Box sx={{ display: "flex", minHeight: "100vh", bgcolor: "transparent" }}>
      <AppBar
        position="fixed"
        color="default"
        elevation={0}
        sx={{
          width: { md: `calc(100% - ${sidebarWidth}px)` },
          transition: { md: widthTransition },
        }}
      >
        <Toolbar sx={{ gap: 1 }}>
          <IconButton
            edge="start"
            aria-label={isMobile ? "打开导航菜单" : desktopOpen ? "收起侧边栏" : "展开侧边栏"}
            aria-expanded={isMobile ? mobileOpen : desktopOpen}
            aria-controls={isMobile ? "mobile-sidebar" : "desktop-sidebar"}
            onClick={() => isMobile ? setMobileOpen(true) : setDesktopOpen((open) => !open)}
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
          {session ? (
            <>
              <NotificationBellButton userId={session.user.user_id} />
              <Tooltip title="账户与资料">
                <IconButton
                  size="small"
                  aria-label="打开账户卡片"
                  aria-haspopup="menu"
                  aria-expanded={accountMenuOpen ? "true" : undefined}
                  onClick={(e) => setAccountAnchor(e.currentTarget)}
                  sx={{ p: 0.35 }}
                >
                  <Avatar
                    src={session.user.avatar ?? undefined}
                    alt={displayName}
                    sx={{ width: 34, height: 34 }}
                  >
                    {displayName.slice(0, 1)}
                  </Avatar>
                </IconButton>
              </Tooltip>

              <Menu
                anchorEl={accountAnchor}
                open={accountMenuOpen}
                onClose={handleCloseAccountMenu}
                anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
                transformOrigin={{ vertical: "top", horizontal: "right" }}
                slotProps={{
                  paper: {
                    elevation: 6,
                    sx: {
                      mt: 1,
                      minWidth: 264,
                      borderRadius: "12px",
                      p: 0.75,
                    },
                  },
                }}
              >
                <Stack
                  direction="row"
                  spacing={1.5}
                  sx={{ px: 1.5, py: 1.25, alignItems: "center" }}
                >
                  <Avatar
                    src={session.user.avatar ?? undefined}
                    alt={displayName}
                    sx={{ width: 42, height: 42, flexShrink: 0 }}
                  >
                    {displayName.slice(0, 1)}
                  </Avatar>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography variant="subtitle2" noWrap sx={{ fontWeight: 700 }}>
                      {displayName}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      noWrap
                      sx={{ display: "block" }}
                    >
                      {accountSub}
                    </Typography>
                  </Box>
                </Stack>

                <Divider sx={{ my: 0.75 }} />

                <MenuItem
                  onClick={() => {
                    handleCloseAccountMenu();
                    navigate("/account");
                  }}
                  sx={{ borderRadius: "10px", py: 1 }}
                >
                  <ListItemIcon>
                    <ManageAccountsOutlinedIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary="个人资料与会话"
                    slotProps={{ primary: { variant: "body2", sx: { fontWeight: 500 } } }}
                  />
                </MenuItem>

                <MenuItem
                  onClick={() => {
                    handleCloseAccountMenu();
                    navigate(`/u/${session.user.user_id}`);
                  }}
                  sx={{ borderRadius: "10px", py: 1 }}
                >
                  <ListItemIcon>
                    <PersonOutlineRoundedIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary="我的公开主页"
                    slotProps={{ primary: { variant: "body2", sx: { fontWeight: 500 } } }}
                  />
                </MenuItem>

                <MenuItem
                  onClick={() => {
                    handleCloseAccountMenu();
                    navigate("/bookmarks");
                  }}
                  sx={{ borderRadius: "10px", py: 1 }}
                >
                  <ListItemIcon>
                    <BookmarkBorderRoundedIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary="我的书签"
                    slotProps={{ primary: { variant: "body2", sx: { fontWeight: 500 } } }}
                  />
                </MenuItem>

                <Divider sx={{ my: 0.75 }} />

                <MenuItem
                  onClick={handleSignOut}
                  sx={{ borderRadius: "10px", py: 1, color: "error.main" }}
                >
                  <ListItemIcon sx={{ color: "error.main" }}>
                    <LogoutRoundedIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary="退出登录"
                    slotProps={{ primary: { variant: "body2", sx: { fontWeight: 600 } } }}
                  />
                </MenuItem>
              </Menu>
            </>
          ) : (
            <Button component={Link} to="/login" variant="contained" size="small">
              登录
            </Button>
          )}
        </Toolbar>
      </AppBar>

      <Box sx={{ width: { xs: 0, md: sidebarWidth }, flexShrink: 0, transition: { md: widthTransition } }}>
        <Drawer
          variant="temporary"
          open={isMobile && mobileOpen}
          slotProps={{ paper: { id: "mobile-sidebar" } }}
          onClose={() => setMobileOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{
            display: { xs: "block", md: "none" },
            "& .MuiDrawer-paper": {
              boxSizing: "border-box",
              width: DRAWER_WIDTH,
            },
          }}
        >
          {drawerContent}
        </Drawer>
        <Drawer
          variant="persistent"
          open={desktopOpen}
          slotProps={{ paper: { id: "desktop-sidebar", inert: !desktopOpen } }}
          sx={{
            display: { xs: "none", md: "block" },
            "& .MuiDrawer-paper": {
              boxSizing: "border-box",
              width: DRAWER_WIDTH,
            },
          }}
        >
          {drawerContent}
        </Drawer>
      </Box>

      <Box
        component="main"
        sx={{
          flex: 1,
          minWidth: 0,
          ...(isFullViewportPage
            ? {
                height: "100dvh",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                pt: { xs: "56px", sm: "64px" },
                px: 0,
                pb: 0,
              }
            : {
                p: { xs: 2, sm: 3 },
                pt: { xs: 10, sm: 11 },
                pb: { xs: showBottomNav ? 10 : 2, sm: 3 },
              }),
        }}
      >
        <Box
          sx={
            isFullViewportPage
              ? {
                  width: "100%",
                  flex: 1,
                  minHeight: 0,
                  display: "flex",
                  flexDirection: "column",
                }
              : { maxWidth: { xs: 1080, lg: isProfilePage ? 1740 : 1080 }, mx: "auto" }
          }
          data-ssr-root="mtf-inlands"
        >
          {shouldShowPendingSkeleton ? (
            <ProductPageSkeleton reducedMotion={reducedMotion} variant={skeletonVariant} />
          ) : (
            <Fade
              in
              appear={hasNavigatedRef.current && !reducedMotion}
              timeout={reducedMotion ? 0 : 150}
              key={location.pathname}
            >
              <Box
                sx={
                  isFullViewportPage
                    ? {
                        flex: 1,
                        minHeight: 0,
                        display: "flex",
                        flexDirection: "column",
                      }
                    : undefined
                }
              >
                {children}
              </Box>
            </Fade>
          )}
        </Box>
      </Box>

      {showBottomNav && (
        <BottomNavigation
          showLabels
          value={bottomTabFor(location.pathname)}
          onChange={(_, value) => navigate(value)}
          sx={{
            position: "fixed",
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: (theme) => theme.zIndex.appBar + 1,
            display: { md: "none" },
            bgcolor: "background.paper",
            borderTop: 1,
            borderColor: "divider",
            ...(reducedMotion ? {} : { pb: "env(safe-area-inset-bottom)" }),
          }}
        >
          {BOTTOM_TABS.map((tab) => (
            <BottomNavigationAction
              key={tab.value}
              value={tab.value}
              label={tab.label}
              icon={tab.icon}
            />
          ))}
        </BottomNavigation>
      )}
    </Box>
  );
}
