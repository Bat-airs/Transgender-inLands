package router

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	admindomain "github.com/luminet2023/transgender-inlands/backend/internal/domain/admin"
	authdomain "github.com/luminet2023/transgender-inlands/backend/internal/domain/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/community"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/posts"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/profiles"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

func New(st *store.Store, verifier *auth.TokenVerifier, oidcClient *auth.OIDCClient, uploadDir string) *gin.Engine {
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())

	mw := &auth.Middleware{Verifier: verifier, Store: st}
	authH := &authdomain.Handler{Store: st, OIDC: oidcClient}
	profH := &profiles.Handler{Store: st}
	postH := &posts.Handler{Store: st, UploadDir: uploadDir}
	commH := &community.Handler{Store: st, Hub: community.NewChatHub(st)}
	adminH := &admindomain.Handler{Store: st}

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

		// 用户会话管理
		api.GET("/auth/sessions", mw.RequireUserScope("sessions:read"), authH.ListSessions)
		api.DELETE("/auth/sessions", mw.RequireUserScope("sessions:write"), authH.RevokeOtherSessions)
		api.DELETE("/auth/sessions/:session_id", mw.RequireUserScope("sessions:write"), authH.RevokeOneSession)

		// 站点公共只读数据（供 React Router Server Loader 直接读取）
		api.GET("/site/config", profH.SiteConfig)
		api.GET("/site/home", profH.SiteHome)
		api.GET("/site/stats", profH.SiteStats)
		api.GET("/memorials", profH.ListMemorials)

		// 群岛名录与扩展资料（/profiles/me 静态路径先于 :user_id 注册）
		api.GET("/profiles", mw.OptionalUser("profiles:read"), profH.ListProfiles)
		api.GET("/profiles/me", mw.RequireUserScope("profiles:read"), profH.GetMe)
		api.PATCH("/profiles/me", mw.RequireUserScope("profiles:write"), profH.PatchMe)
		api.POST("/profiles/me/panic", mw.RequireUserScope("profiles:write"), profH.TogglePanic)
		api.PUT("/profiles/me/home", mw.RequireUserScope("profiles:write"), profH.SaveMyHome)
		api.DELETE("/profiles/me", mw.RequireUserScope("profiles:write"), profH.DeleteMe)
		api.GET("/profiles/:user_id", mw.OptionalUser("profiles:read"), profH.GetPublicProfile)

		// 准入答题
		api.GET("/quiz/gate", mw.RequireUserScope("quiz:read"), commH.GetGatePaper)
		api.POST("/quiz/gate/submissions", mw.RequireUserScope("quiz:write"), commH.SubmitGate)

		// 广场帖子、草稿、Tag、图片上传、不感兴趣、举报与评论串
		api.GET("/tags", postH.ListTags)
		api.POST("/files", mw.RequireUserScope("posts:write"), postH.UploadFile)
		api.GET("/files/:file_id", postH.ServeFile)
		api.GET("/posts", mw.OptionalUser("posts:read"), postH.ListPosts)
		api.GET("/posts/drafts", mw.RequireUserScope("posts:read"), postH.ListDrafts)
		api.POST("/posts", mw.RequireUserScope("posts:write"), postH.UpsertPost)
		api.GET("/posts/:post_id", mw.OptionalUser("posts:read"), postH.GetPost)
		api.DELETE("/posts/:post_id", mw.RequireUserScope("posts:write"), postH.DeletePost)
		api.POST("/posts/:post_id/not-interested", mw.RequireUserScope("posts:write"), postH.MarkNotInterested)
		api.DELETE("/posts/:post_id/not-interested", mw.RequireUserScope("posts:write"), postH.UndoNotInterested)
		api.GET("/posts/:post_id/comments", mw.OptionalUser("posts:read"), postH.ListComments)
		api.POST("/posts/:post_id/comments", mw.RequireUserScope("posts:write"), postH.CreateComment)
		api.DELETE("/posts/:post_id/comments/:cmt_id", mw.RequireUserScope("posts:write"), postH.DeleteComment)
		api.POST("/reports", mw.RequireUserScope("social:write"), postH.CreateReport)

		// 漂流瓶
		api.GET("/meet/bottles", mw.RequireUserScope("meet:read"), commH.ListBottles)
		api.POST("/meet/bottles", mw.RequireUserScope("meet:write"), commH.TossBottle)
		api.DELETE("/meet/bottles/:bottle_id", mw.RequireUserScope("meet:write"), commH.DeleteBottle)

		// 好友与聊天
		api.GET("/friends", mw.RequireUserScope("social:read"), commH.ListFriends)
		api.POST("/friend-requests", mw.RequireUserScope("social:write"), commH.CreateFriendRequest)
		api.GET("/chat/conversations", mw.RequireUserScope("chat:read"), commH.ListConversations)
		api.POST("/chat/conversations", mw.RequireUserScope("chat:write"), commH.CreateOrGetDMConversation)
		api.GET("/chat/conversations/:conv_id/messages", mw.RequireUserScope("chat:read"), commH.ListMessages)
		api.POST("/chat/conversations/:conv_id/messages", mw.RequireUserScope("chat:write"), commH.SendMessage)
		api.GET("/chat/events", mw.RequireUserScope("chat:read"), commH.StreamChatEvents)

		// 鱼板币与工单
		api.GET("/coins", mw.RequireUserScope("coins:read"), commH.GetCoins)
		api.POST("/coins/checkins", mw.RequireUserScope("coins:write"), commH.Checkin)
		api.GET("/tickets", mw.RequireUserScope("tickets:read"), commH.ListTickets)
		api.POST("/tickets", mw.RequireUserScope("tickets:write"), commH.CreateTicket)

		// 管理后台（严格要求 admin:* scope 且数据库 users.is_admin = 1）
		api.GET("/admin/overview", mw.RequireAdminScope("admin:read"), adminH.Overview)
		api.GET("/admin/users", mw.RequireAdminScope("admin:read"), adminH.ListUsers)
		api.PATCH("/admin/users/:user_id", mw.RequireAdminScope("admin:write"), adminH.PatchUser)
		api.GET("/admin/reports", mw.RequireAdminScope("admin:read"), adminH.ListReports)
		api.PATCH("/admin/reports/:report_id", mw.RequireAdminScope("admin:write"), adminH.HandleReport)
		api.GET("/admin/tickets", mw.RequireAdminScope("admin:read"), adminH.ListTickets)
		api.POST("/admin/tickets/:ticket_id/replies", mw.RequireAdminScope("admin:write"), adminH.ReplyTicket)
		api.GET("/admin/config", mw.RequireAdminScope("admin:read"), adminH.GetConfig)
		api.PUT("/admin/config", mw.RequireAdminScope("admin:write"), adminH.UpdateConfig)
		api.GET("/admin/quiz", mw.RequireAdminScope("admin:read"), adminH.ListQuiz)
		api.PATCH("/admin/quiz/:qst_id", mw.RequireAdminScope("admin:write"), adminH.PatchQuiz)
	}

	r.NoRoute(func(c *gin.Context) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
	})

	return r
}
