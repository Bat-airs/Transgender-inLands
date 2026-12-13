import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  // Auth.js (NextAuth) 专属默认路径 + OIDC Back-Channel Logout 1.0 端点
  route("api/auth/backchannel-logout", "routes/api.auth.backchannel-logout.ts"),
  route("api/auth/*", "routes/api.auth.$.ts"),

  // Backend API 网关（只读聚合 + 鉴权预检 + 直通 Go 后端）
  route("backend-api/auth/userinfo/refresh", "routes/backend-api.auth.userinfo.refresh.ts"),
  route("backend-api/*", "routes/backend-api.$.ts"),

  // 管理后台路由（服务端实时鉴权 + 主组件懒加载独立 protected-admin chunk 拦截）
  route("admin", "routes/admin.tsx"),

  // 前台 SSR 页面路由
  index("routes/_index.tsx"),
  route("suspended", "routes/suspended.tsx"),
  route("login", "routes/login.tsx"),
  route("account", "routes/account.tsx"),
  route("me/home", "routes/me.home.tsx"),
  route("help/home", "routes/help.home.tsx"),
  route("me/decor", "routes/me.decor.tsx"),
  route("u/:userId", "routes/u.$userId.tsx"),
  route("feed", "routes/feed.tsx"),
  route("feed/:postId", "routes/feed.$postId.tsx"),
  route("bookmarks", "routes/bookmarks.tsx"),
  route("meet", "routes/meet.tsx"),
  route("chat", "routes/chat.tsx"),
  route("gate", "routes/gate.tsx"),
  route("coins", "routes/coins.tsx"),
  route("tickets", "routes/tickets.tsx"),
  route("memorial", "routes/memorial.tsx"),
  route("themes", "routes/themes.tsx"),
] satisfies RouteConfig;
