package router

import (
	"log"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/config"
	admindomain "github.com/luminet2023/transgender-inlands/backend/internal/domain/admin"
	authdomain "github.com/luminet2023/transgender-inlands/backend/internal/domain/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/community"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/notifications"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/posts"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/profiles"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/rbac"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

func New(st *store.Store, verifier *auth.TokenVerifier, oidcClient *auth.OIDCClient, cfg *config.Config) *gin.Engine {
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())
	// 只信任容器网络/回环里的反代（Node 网关）：它会把 X-Forwarded-For 覆盖成
	// TCP 对端地址。这样 ClientIP() 拿到的是真实客户端 IP，伪造 XFF 无效。
	if err := r.SetTrustedProxies([]string{"127.0.0.1", "::1", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"}); err != nil {
		log.Printf("[router] SetTrustedProxies 失败，退化为不信任任何代理: %v", err)
		_ = r.SetTrustedProxies(nil)
	}

	rbacSvc := rbac.NewService(st)
	notiSvc := notifications.NewService(st)
	chatHub := community.NewChatHub(st)
	mw := &auth.Middleware{Verifier: verifier, Store: st, RBAC: rbacSvc}
	authH := &authdomain.Handler{Store: st, OIDC: oidcClient, RBAC: rbacSvc, Cfg: cfg, SessionEvents: notiSvc.Hub}
	profH := &profiles.Handler{Store: st}
	postH := &posts.Handler{Store: st, UploadDir: cfg.UploadDir, Notif: notiSvc}
	commH := &community.Handler{Store: st, Hub: chatHub, RBAC: rbacSvc, Notif: notiSvc}
	notiH := &notifications.Handler{Store: st, Service: notiSvc}
	adminH := &admindomain.Handler{Store: st, RBAC: rbacSvc, Notif: notiSvc, ChatHub: chatHub}

	api := r.Group("/backend-api")
	{
		// 健康探针
		api.GET("/healthz", func(c *gin.Context) {
			httpx.NoStore(c)
			c.JSON(http.StatusOK, gin.H{"status": "ok"})
		})
		api.GET("/readyz", func(c *gin.Context) {
			httpx.NoStore(c)
			if err := st.DB.PingContext(c.Request.Context()); err != nil {
				c.JSON(http.StatusServiceUnavailable, gin.H{"status": "unavailable"})
				return
			}
			if st.Redis != nil {
				if err := st.Redis.Ping(c.Request.Context()).Err(); err != nil {
					c.JSON(http.StatusServiceUnavailable, gin.H{"status": "unavailable"})
					return
				}
			}
			c.JSON(http.StatusOK, gin.H{"status": "ok"})
		})

		// 服务间认证与 IDP 资料同步（仅限 svc_ 短期 HS256 JWT + body_sha256）
		api.POST("/auth/callback", mw.RequireServiceScope("auth:callback"), authH.Callback)
		api.POST("/auth/profile/read", mw.RequireServiceScope("auth:profile:read"), authH.ProfileRead)
		api.POST("/auth/userinfo/refresh", mw.RequireServiceScope("auth:profile:refresh"), authH.UserInfoRefresh)
		api.POST("/auth/sessions/revoke", mw.RequireServiceScope("session:revoke"), authH.RevokeServiceSession)
		api.POST("/auth/oauth2/end_session", mw.RequireServiceScope("auth:oidc:logout"), authH.BackchannelLogout)

		// 用户会话与自身实时权限快照（pending_gate 未过门禁用户可用）
		api.POST("/suspension/appeal", mw.RequireUserScope("appeals:write"), authH.SubmitAppeal)
		api.GET("/auth/permissions", mw.RequirePermission("sessions:read", rbac.PermAuthSessionManage), authH.GetMyPermissions)
		api.GET("/auth/sessions", mw.RequirePermission("sessions:read", rbac.PermAuthSessionManage), authH.ListSessions)
		api.DELETE("/auth/sessions", mw.RequirePermission("sessions:write", rbac.PermAuthSessionManage), authH.RevokeOtherSessions)
		api.DELETE("/auth/sessions/:session_id", mw.RequirePermission("sessions:write", rbac.PermAuthSessionManage), authH.RevokeOneSession)

		// App 两步验证（TOTP）：未完成验证的会话只能访问 status / verify / permissions / sessions
		api.GET("/auth/totp/status", mw.RequirePermission("sessions:read", rbac.PermAuthSessionManage), authH.TotpStatus)
		api.POST("/auth/totp/setup", mw.RequirePermission("sessions:write", rbac.PermAuthSessionManage), authH.TotpSetup)
		api.POST("/auth/totp/enable", mw.RequirePermission("sessions:write", rbac.PermAuthSessionManage), authH.TotpEnable)
		api.POST("/auth/totp/verify", mw.RequirePermission("sessions:write", rbac.PermAuthSessionManage), authH.TotpVerify)
		api.POST("/auth/totp/disable", mw.RequirePermission("sessions:write", rbac.PermAuthSessionManage), authH.TotpDisable)

		// 站点公共只读数据（供 React Router Server Loader 直接读取）
		api.GET("/site/config", profH.SiteConfig)
		api.GET("/site/home", profH.SiteHome)
		api.GET("/site/stats", profH.SiteStats)
		api.GET("/memorials", profH.ListMemorials)

		// 群岛名录与扩展资料（写资料受 RBAC 门禁权限 profile:write:self 保护）
		api.GET("/profiles", mw.OptionalUser("profiles:read"), profH.ListProfiles)
		api.GET("/profiles/me", mw.RequirePermission("profiles:read", rbac.PermProfileReadSelf), profH.GetMe)
		api.PATCH("/profiles/me", mw.RequirePermission("profiles:write", rbac.PermProfileWriteSelf), profH.PatchMe)
		api.POST("/profiles/me/panic", mw.RequirePermission("profiles:write", rbac.PermProfileWriteSelf), profH.TogglePanic)
		api.PUT("/profiles/me/home", mw.RequirePermission("profiles:write", rbac.PermProfileWriteSelf), profH.SaveMyHome)
		api.PUT("/profiles/me/decor", mw.RequirePermission("profiles:write", rbac.PermProfileWriteSelf), profH.SaveMyDecor)
		api.DELETE("/profiles/me", mw.RequirePermission("profiles:write", rbac.PermProfileReadSelf), profH.DeleteMe)
		api.GET("/profiles/:user_id", mw.OptionalUser("profiles:read"), profH.GetPublicProfile)
		api.GET("/profiles/:user_id/decor/messages", mw.OptionalUser("profiles:read"), profH.ListDecorMessages)
		api.POST("/profiles/:user_id/decor/messages", mw.RequirePermission("social:write", rbac.PermSocialUse), profH.CreateDecorMessage)

		// 准入答题（pending_gate 角色的核心解锁入口）
		api.GET("/quiz/gate", mw.RequirePermission("quiz:read", rbac.PermGateQuizTake), commH.GetGatePaper)
		api.POST("/quiz/gate/submissions", mw.RequirePermission("quiz:write", rbac.PermGateQuizTake), commH.SubmitGate)

		// 广场帖子、草稿、Tag、图片上传、不感兴趣、举报与评论串（写操作受门禁 RBAC 保护）
		api.GET("/tags", postH.ListTags)
		api.POST("/files", mw.RequirePermission("posts:write", rbac.PermFilesUpload), postH.UploadFile)
		api.GET("/files/:file_id", postH.ServeFile)
		api.GET("/posts", mw.OptionalUser("posts:read"), postH.ListPosts)
		api.GET("/posts/drafts", mw.RequirePermission("posts:read", rbac.PermPostsWrite), postH.ListDrafts)
		api.POST("/posts", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.UpsertPost)
		api.GET("/posts/:post_id", mw.OptionalUser("posts:read"), postH.GetPost)
		api.DELETE("/posts/:post_id", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.DeletePost)
		api.POST("/posts/:post_id/not-interested", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.MarkNotInterested)
		api.DELETE("/posts/:post_id/not-interested", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.UndoNotInterested)
		api.POST("/posts/:post_id/like", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.LikePost)
		api.DELETE("/posts/:post_id/like", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.UnlikePost)
		api.POST("/posts/:post_id/bookmark", mw.RequirePermission("posts:read", rbac.PermProfileReadSelf), postH.BookmarkPost)
		api.DELETE("/posts/:post_id/bookmark", mw.RequirePermission("posts:read", rbac.PermProfileReadSelf), postH.UnbookmarkPost)
		api.GET("/bookmarks", mw.RequirePermission("posts:read", rbac.PermProfileReadSelf), postH.ListBookmarks)
		api.GET("/posts/:post_id/comments", mw.OptionalUser("posts:read"), postH.ListComments)
		api.POST("/posts/:post_id/comments", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.CreateComment)
		api.DELETE("/posts/:post_id/comments/:cmt_id", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.DeleteComment)
		api.POST("/posts/:post_id/comments/:cmt_id/like", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.LikeComment)
		api.DELETE("/posts/:post_id/comments/:cmt_id/like", mw.RequirePermission("posts:write", rbac.PermPostsWrite), postH.UnlikeComment)
		api.GET("/users/mentions", mw.RequirePermission("profiles:read", rbac.PermProfileReadSelf), postH.SearchMentionUsers)
		api.POST("/reports", mw.RequirePermission("social:write", rbac.PermSocialUse), postH.CreateReport)

		// 漂流瓶（受门禁 RBAC 保护）
		api.GET("/meet/bottles", mw.RequirePermission("meet:read", rbac.PermMeetUse), commH.ListBottles)
		api.POST("/meet/bottles", mw.RequirePermission("meet:write", rbac.PermMeetUse), commH.TossBottle)
		api.DELETE("/meet/bottles/:bottle_id", mw.RequirePermission("meet:write", rbac.PermMeetUse), commH.DeleteBottle)

		// 好友与聊天（普通私信/群聊受门禁 chat:use 保护；工单专属会话允许 pending_gate 申诉沟通）
		api.GET("/friends", mw.RequirePermission("social:read", rbac.PermSocialUse), commH.ListFriends)
		api.POST("/friend-requests", mw.RequirePermission("social:write", rbac.PermSocialUse), commH.CreateFriendRequest)
		api.GET("/chat/conversations", mw.RequirePermission("chat:read", rbac.PermTicketsUse), commH.ListConversations)
		api.POST("/chat/conversations", mw.RequirePermission("chat:write", rbac.PermChatUse), commH.CreateOrGetDMConversation)
		api.DELETE("/chat/conversations/:conv_id", mw.RequirePermission("chat:write", rbac.PermTicketsUse), commH.DeleteConversation)
		api.GET("/chat/conversations/:conv_id/messages", mw.RequirePermission("chat:read", rbac.PermTicketsUse), commH.ListMessages)
		api.POST("/chat/conversations/:conv_id/messages", mw.RequirePermission("chat:write", rbac.PermTicketsUse), commH.SendMessage)
		api.POST("/chat/conversations/:conv_id/archive", mw.RequirePermission("chat:write", rbac.PermTicketsUse), commH.ArchiveConversation)
		api.DELETE("/chat/conversations/:conv_id/archive", mw.RequirePermission("chat:write", rbac.PermTicketsUse), commH.UnarchiveConversation)
		api.GET("/chat/events", mw.RequirePermission("chat:read", rbac.PermTicketsUse), commH.StreamChatEvents)

		// 鱼板币（受门禁保护）与工单（允许 pending_gate 申诉求助，开单即创建专属工单会话）
		api.GET("/coins", mw.RequirePermission("coins:read", rbac.PermCoinsUse), commH.GetCoins)
		api.POST("/coins/checkins", mw.RequirePermission("coins:write", rbac.PermCoinsUse), commH.Checkin)
		api.POST("/coins/tasks/:task_id/claim", mw.RequirePermission("coins:write", rbac.PermCoinsUse), commH.ClaimCoinTask)
		api.GET("/tickets", mw.RequirePermission("tickets:read", rbac.PermTicketsUse), commH.ListTickets)
		api.POST("/tickets", mw.RequirePermission("tickets:write", rbac.PermTicketsUse), commH.CreateTicket)
		api.POST("/tickets/:ticket_id/close", mw.RequirePermission("tickets:write", rbac.PermTicketsUse), commH.CloseTicket)

		// 站内通知中心（含实时 SSE 推送，pending_gate 与正式成员均可用）
		api.GET("/notifications", mw.RequirePermission("profiles:read", rbac.PermProfileReadSelf), notiH.List)
		api.GET("/notifications/unread-count", mw.RequirePermission("profiles:read", rbac.PermProfileReadSelf), notiH.UnreadCount)
		api.GET("/notifications/events", mw.RequirePermission("profiles:read", rbac.PermProfileReadSelf), notiH.StreamEvents)
		api.POST("/notifications/read-all", mw.RequirePermission("profiles:write", rbac.PermProfileReadSelf), notiH.MarkAllRead)
		api.POST("/notifications/:noti_id/read", mw.RequirePermission("profiles:write", rbac.PermProfileReadSelf), notiH.MarkRead)
		api.DELETE("/notifications/read", mw.RequirePermission("profiles:write", rbac.PermProfileReadSelf), notiH.ClearRead)
		api.DELETE("/notifications/:noti_id", mw.RequirePermission("profiles:write", rbac.PermProfileReadSelf), notiH.DeleteOne)

		// 管理后台（精细化 RBAC 权限点控制）
		api.GET("/admin/overview", mw.RequirePermission("admin:read", rbac.PermAdminAccess), adminH.Overview)
		api.POST("/admin/notifications", mw.RequirePermission("admin:write", rbac.PermAdminOps), notiH.AdminSend)
		api.GET("/admin/users", mw.RequirePermission("admin:read", rbac.PermAdminUsers), adminH.ListUsers)
		api.PATCH("/admin/users/:user_id", mw.RequirePermission("admin:write", rbac.PermAdminUsers), adminH.PatchUser)
		api.PUT("/admin/users/:user_id/roles", mw.RequirePermission("admin:write", rbac.PermAdminRBACManage), adminH.SetUserRoles)
		api.GET("/admin/rbac/roles", mw.RequirePermission("admin:read", rbac.PermAdminAccess), adminH.ListRBACRoles)
		api.GET("/admin/reports", mw.RequirePermission("admin:read", rbac.PermAdminReview), adminH.ListReports)
		api.PATCH("/admin/reports/:report_id", mw.RequirePermission("admin:write", rbac.PermAdminReview), adminH.HandleReport)
		api.GET("/admin/tickets", mw.RequirePermission("admin:read", rbac.PermAdminUsers), adminH.ListTickets)
		api.POST("/admin/tickets/:ticket_id/replies", mw.RequirePermission("admin:write", rbac.PermAdminUsers), adminH.ReplyTicket)
		api.GET("/admin/config", mw.RequirePermission("admin:read", rbac.PermAdminSystem), adminH.GetConfig)
		api.PUT("/admin/config", mw.RequirePermission("admin:write", rbac.PermAdminSystem), adminH.UpdateConfig)
		api.GET("/admin/coin-tasks", mw.RequirePermission("admin:read", rbac.PermAdminOps), adminH.ListCoinTasks)
		api.POST("/admin/coin-tasks", mw.RequirePermission("admin:write", rbac.PermAdminOps), adminH.CreateCoinTask)
		api.PATCH("/admin/coin-tasks/:task_id", mw.RequirePermission("admin:write", rbac.PermAdminOps), adminH.UpdateCoinTask)
		api.GET("/admin/quiz", mw.RequirePermission("admin:read", rbac.PermAdminOps), adminH.ListQuiz)
		api.PATCH("/admin/quiz/:qst_id", mw.RequirePermission("admin:write", rbac.PermAdminOps), adminH.PatchQuiz)
	}

	r.NoRoute(func(c *gin.Context) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
	})

	return r
}
