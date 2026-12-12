package community

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/notifications"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/profiles"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/rbac"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

type Handler struct {
	Store *store.Store
	Hub   *ChatHub
	RBAC  *rbac.Service
	Notif *notifications.Service
}

func nsPtr(ns sql.NullString) *string {
	if !ns.Valid || strings.TrimSpace(ns.String) == "" {
		return nil
	}
	v := ns.String
	return &v
}

// ---------------- 广场帖子 ----------------

// GET /backend-api/posts?board=
func (h *Handler) ListPosts(c *gin.Context) {
	board := strings.TrimSpace(c.Query("board"))
	args := []any{}
	where := `p.status = 'active'`
	if board != "" {
		where += ` AND p.board = ?`
		args = append(args, board)
	}
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT p.post_id, p.user_id, p.board, p.title, p.body, p.created_at, u.display_name, u.name, u.avatar
		 FROM posts p
		 JOIN users u ON u.user_id = p.user_id
		 WHERE `+where+` ORDER BY p.created_at DESC LIMIT 50`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var pid, uid, b, title, body string
		var createdAt int64
		var dname, uname, avatar sql.NullString
		if err := rows.Scan(&pid, &uid, &b, &title, &body, &createdAt, &dname, &uname, &avatar); err == nil {
			author := nsPtr(dname)
			if author == nil {
				author = nsPtr(uname)
			}
			items = append(items, gin.H{
				"post_id":     pid,
				"user_id":     uid,
				"author_name": author,
				"avatar":      nsPtr(avatar),
				"board":       b,
				"title":       title,
				"body":        body,
				"created_at":  createdAt,
			})
		}
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "boards": profiles.Boards})
}

// POST /backend-api/posts (user scope: posts:write)
func (h *Handler) CreatePost(c *gin.Context) {
	userID := auth.UserID(c)
	var req struct {
		Board string `json:"board"`
		Title string `json:"title"`
		Body  string `json:"body"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	board := strings.TrimSpace(req.Board)
	if board == "" {
		board = "chat"
	}
	title := strings.TrimSpace(req.Title)
	body := strings.TrimSpace(req.Body)
	v := httpx.NewValidator()
	if board != "chat" && board != "med" && board != "life" && board != "sos" {
		v.Add("board", "invalid_enum", "板块只能为 chat、med、life 或 sos")
	}
	if len([]rune(title)) > 120 {
		v.Add("title", "too_long", "标题最多 120 字")
	}
	if body == "" {
		v.Add("body", "required", "正文不能为空")
	} else if len([]rune(body)) > 1500 {
		v.Add("body", "too_long", "正文最多 1500 字")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	postID := id.MustNew(id.Post)
	now := time.Now().Unix()
	_, err := h.Store.DB.ExecContext(c.Request.Context(),
		`INSERT INTO posts (post_id, user_id, board, title, body, attachments_json, status, created_at) VALUES (?, ?, ?, ?, ?, '[]', 'active', ?)`,
		postID, userID, board, title, body, now,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	h.Store.Audit(c.Request.Context(), userID, "post_create", postID)
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"post_id": postID, "board": board, "title": title, "body": body, "created_at": now})
}

// DELETE /backend-api/posts/:post_id (user scope: posts:write)
func (h *Handler) DeletePost(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	res, err := h.Store.DB.ExecContext(c.Request.Context(),
		`UPDATE posts SET status = 'deleted' WHERE post_id = ? AND user_id = ? AND status <> 'deleted'`,
		postID, userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	h.Store.Audit(c.Request.Context(), userID, "post_delete", postID)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"deleted": true, "post_id": postID})
}

// ---------------- 漂流瓶 ----------------

// GET /backend-api/meet/bottles (user scope: meet:read)
func (h *Handler) ListBottles(c *gin.Context) {
	province := strings.TrimSpace(c.Query("province"))
	args := []any{}
	where := `b.status = 'active'`
	if province != "" {
		where += ` AND (b.kind = 'general' OR b.province = ?)`
		args = append(args, province)
	}
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT b.bottle_id, b.user_id, b.kind, b.province, b.city, b.content, b.created_at, u.display_name, u.name
		 FROM meet_bottles b
		 JOIN users u ON u.user_id = b.user_id
		 WHERE `+where+` ORDER BY b.created_at DESC LIMIT 30`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var bid, uid, kind, prov, city, content string
		var createdAt int64
		var dname, uname sql.NullString
		if err := rows.Scan(&bid, &uid, &kind, &prov, &city, &content, &createdAt, &dname, &uname); err == nil {
			author := nsPtr(dname)
			if author == nil {
				author = nsPtr(uname)
			}
			items = append(items, gin.H{
				"bottle_id":   bid,
				"user_id":     uid,
				"author_name": author,
				"kind":        kind,
				"province":    prov,
				"city":        city,
				"content":     content,
				"created_at":  createdAt,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// POST /backend-api/meet/bottles (user scope: meet:write)
func (h *Handler) TossBottle(c *gin.Context) {
	userID := auth.UserID(c)
	var req struct {
		Kind     string `json:"kind"`
		Province string `json:"province"`
		City     string `json:"city"`
		Content  string `json:"content"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	v := httpx.NewValidator()
	kind := strings.TrimSpace(req.Kind)
	if kind == "" {
		kind = "local"
	}
	if kind != "local" && kind != "general" {
		v.Add("kind", "invalid_enum", "漂流瓶类型只能为 local 或 general")
	}
	content := strings.TrimSpace(req.Content)
	if content == "" {
		v.Add("content", "required", "漂流瓶内容不能为空")
	} else if len([]rune(content)) > 400 {
		v.Add("content", "too_long", "漂流瓶内容最多 400 字")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}
	bid := id.MustNew(id.Btl)
	now := time.Now().Unix()
	_, err := h.Store.DB.ExecContext(c.Request.Context(),
		`INSERT INTO meet_bottles (bottle_id, user_id, kind, province, city, content, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
		bid, userID, kind, strings.TrimSpace(req.Province), strings.TrimSpace(req.City), content, now,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"bottle_id": bid, "kind": kind, "created_at": now})
}

// DELETE /backend-api/meet/bottles/:bottle_id (user scope: meet:write)
func (h *Handler) DeleteBottle(c *gin.Context) {
	userID := auth.UserID(c)
	bid := c.Param("bottle_id")
	if !id.IsValid(bid, id.Btl) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	res, _ := h.Store.DB.ExecContext(c.Request.Context(),
		`UPDATE meet_bottles SET status = 'deleted' WHERE bottle_id = ? AND user_id = ?`, bid, userID,
	)
	if res != nil {
		if n, _ := res.RowsAffected(); n == 0 {
			httpx.SendDetailError(c, http.StatusNotFound, "not_found")
			return
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

// ---------------- 好友 & 聊天 ----------------

// GET /backend-api/friends (user scope: social:read)
func (h *Handler) ListFriends(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT u.user_id, u.display_name, u.name, u.avatar, u.city
		 FROM friendships f
		 JOIN users u ON u.user_id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
		 WHERE f.user_a = ? OR f.user_b = ?`,
		userID, userID, userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	friends := make([]gin.H, 0)
	for rows.Next() {
		var uid, city string
		var dname, uname, avatar sql.NullString
		if err := rows.Scan(&uid, &dname, &uname, &avatar, &city); err == nil {
			friends = append(friends, gin.H{
				"user_id":      uid,
				"display_name": nsPtr(dname),
				"name":         nsPtr(uname),
				"avatar":       nsPtr(avatar),
				"city":         city,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"friends": friends})
}

// POST /backend-api/friend-requests (user scope: social:write)
func (h *Handler) CreateFriendRequest(c *gin.Context) {
	userID := auth.UserID(c)
	var req struct {
		TargetUserID string `json:"target_user_id"`
		Message      string `json:"message"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	v := httpx.NewValidator()
	if !id.IsValid(req.TargetUserID, id.User) {
		v.Add("target_user_id", "invalid_id", "target_user_id 必须是合法的 user_ 标识符")
	} else if req.TargetUserID == userID {
		v.Add("target_user_id", "self_target", "不能向自己发送好友申请")
	}
	if len([]rune(strings.TrimSpace(req.Message))) > 140 {
		v.Add("message", "too_long", "附言最多 140 字")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}
	reqID := id.MustNew(id.Freq)
	now := time.Now().Unix()
	_, err := h.Store.DB.ExecContext(c.Request.Context(),
		`INSERT INTO friend_requests (request_id, from_user_id, to_user_id, message, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`,
		reqID, userID, req.TargetUserID, strings.TrimSpace(req.Message), now,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if h.Notif != nil {
		actorName := h.Notif.ActorDisplayName(c.Request.Context(), userID)
		note := strings.TrimSpace(req.Message)
		if note == "" {
			note = "希望与你成为好友，前往消息聊天查看。"
		}
		_, _ = h.Notif.Create(c.Request.Context(), notifications.CreateInput{
			UserID:      req.TargetUserID,
			ActorUserID: userID,
			Category:    notifications.CategorySocial,
			EventType:   "friend_request",
			Title:       actorName + " 向你发送了好友申请",
			Body:        note,
			Link:        "/chat",
			TargetType:  "friend_request",
			TargetID:    reqID,
		})
	}
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"request_id": reqID, "status": "pending"})
}

// ---------------- 鱼板币 & 工单 ----------------

// GET /backend-api/coins (user scope: coins:read)
func (h *Handler) GetCoins(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	var bal int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT coin_balance FROM users WHERE user_id = ?`, userID).Scan(&bal)
	dayKey := time.Now().UTC().Add(8 * time.Hour).Format("2006-01-02")
	var checked int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM coin_txns WHERE user_id = ? AND reason = 'checkin' AND day_key = ?`, userID, dayKey).Scan(&checked)

	rows, _ := h.Store.DB.QueryContext(ctx,
		`SELECT txn_id, delta, balance_after, reason, created_at FROM coin_txns WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`, userID,
	)
	txns := make([]gin.H, 0)
	if rows != nil {
		defer rows.Close()
		for rows.Next() {
			var tid, reason string
			var delta, after int
			var createdAt int64
			if err := rows.Scan(&tid, &delta, &after, &reason, &createdAt); err == nil {
				txns = append(txns, gin.H{"txn_id": tid, "delta": delta, "balance_after": after, "reason": reason, "created_at": createdAt})
			}
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"balance": bal, "checked_in_today": checked > 0, "transactions": txns})
}

// POST /backend-api/coins/checkins (user scope: coins:write)
func (h *Handler) Checkin(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	dayKey := time.Now().UTC().Add(8 * time.Hour).Format("2006-01-02")
	now := time.Now().Unix()

	tx, err := h.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer tx.Rollback()

	var bal int
	if err := tx.QueryRowContext(ctx, `SELECT coin_balance FROM users WHERE user_id = ? FOR UPDATE`, userID).Scan(&bal); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	nextBal := bal + 2
	txnID := id.MustNew(id.Txn)
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO coin_txns (txn_id, user_id, delta, balance_after, reason, day_key, created_at) VALUES (?, ?, 2, ?, 'checkin', ?, ?)`,
		txnID, userID, nextBal, dayKey, now,
	); err != nil {
		httpx.SendDetailError(c, http.StatusConflict, "already_checked_in")
		return
	}
	if _, err := tx.ExecContext(ctx, `UPDATE users SET coin_balance = ?, updated_at = ? WHERE user_id = ?`, nextBal, now, userID); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"txn_id": txnID, "delta": 2, "balance": nextBal})
}

func (h *Handler) listSupportAdminIDs(ctx context.Context) []string {
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT DISTINCT u.user_id
		 FROM users u
		 LEFT JOIN rbac_user_roles ur ON ur.user_id = u.user_id
		 WHERE u.status <> 'deleted' AND u.status <> 'banned'
		   AND (u.is_admin = 1 OR ur.role_code IN ('super_admin', 'admin', 'moderator', 'support'))`,
	)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := make([]string, 0)
	for rows.Next() {
		var uid string
		if err := rows.Scan(&uid); err == nil && uid != "" {
			out = append(out, uid)
		}
	}
	return out
}

// GET /backend-api/tickets (user scope: tickets:read)
func (h *Handler) ListTickets(c *gin.Context) {
	userID := auth.UserID(c)
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT t.ticket_id, COALESCE(t.conv_id, ''), t.subject, t.status, t.created_at, t.updated_at,
		        (SELECT cm.body FROM chat_messages cm WHERE cm.conv_id = t.conv_id AND cm.recalled = 0 ORDER BY cm.created_at DESC, cm.msg_id DESC LIMIT 1) AS last_body
		 FROM tickets t
		 WHERE t.user_id = ?
		 ORDER BY CASE t.status WHEN 'open' THEN 0 ELSE 1 END, t.updated_at DESC
		 LIMIT 30`,
		userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var tid, convID, subject, status string
		var createdAt, updatedAt int64
		var lastBody sql.NullString
		if err := rows.Scan(&tid, &convID, &subject, &status, &createdAt, &updatedAt, &lastBody); err == nil {
			items = append(items, gin.H{
				"ticket_id":    tid,
				"conv_id":      convID,
				"subject":      subject,
				"status":       status,
				"last_message": nsPtr(lastBody),
				"created_at":   createdAt,
				"updated_at":   updatedAt,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"tickets": items})
}

// POST /backend-api/tickets (user scope: tickets:write)
// 开启工单时自动创建一个特殊的 kind='ticket' 聊天会话，将发起人与支持团队加入该会话并写入首条工单内容。
func (h *Handler) CreateTicket(c *gin.Context) {
	userID := auth.UserID(c)
	var req struct {
		Subject string `json:"subject"`
		Body    string `json:"body"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	subject := strings.TrimSpace(req.Subject)
	body := strings.TrimSpace(req.Body)
	v := httpx.NewValidator()
	if subject == "" {
		v.Add("subject", "required", "工单主题不能为空")
	} else if len([]rune(subject)) > 160 {
		v.Add("subject", "too_long", "工单主题最多 160 字")
	}
	if body == "" {
		v.Add("body", "required", "工单详情不能为空")
	} else if len([]rune(body)) > 2000 {
		v.Add("body", "too_long", "工单详情最多 2000 字")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	ctx := c.Request.Context()
	tid := id.MustNew(id.Tkt)
	convID := id.MustNew(id.Conv)
	chatMsgID := id.MustNew(id.Msg)
	tmsgID := id.MustNew(id.Tmsg)
	now := time.Now().Unix()

	adminIDs := h.listSupportAdminIDs(ctx)

	tx, err := h.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO conversations (conv_id, kind, title, owner_user_id, dm_pair_key, created_at, updated_at)
		 VALUES (?, 'ticket', ?, ?, NULL, ?, ?)`,
		convID, subject, userID, now, now,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO tickets (ticket_id, user_id, conv_id, subject, status, created_at, updated_at)
		 VALUES (?, ?, ?, ?, 'open', ?, ?)`,
		tid, userID, convID, subject, now, now,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO chat_members (conv_id, user_id, role, last_read_at, joined_at) VALUES (?, ?, 'owner', ?, ?)`,
		convID, userID, now, now,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	participants := []string{userID}
	for _, aid := range adminIDs {
		if aid == userID {
			continue
		}
		_, _ = tx.ExecContext(ctx,
			`INSERT IGNORE INTO chat_members (conv_id, user_id, role, last_read_at, joined_at) VALUES (?, ?, 'admin', 0, ?)`,
			convID, aid, now,
		)
		participants = append(participants, aid)
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO chat_messages (msg_id, conv_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?)`,
		chatMsgID, convID, userID, body, now,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	_, _ = tx.ExecContext(ctx,
		`INSERT INTO ticket_messages (msg_id, ticket_id, sender_user_id, is_admin, body, created_at) VALUES (?, ?, ?, 0, ?, ?)`,
		tmsgID, tid, userID, body, now,
	)

	if err := tx.Commit(); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	if h.Hub != nil {
		h.Hub.Publish(ctx, participants, "conversation.created", gin.H{
			"conv_id":        convID,
			"kind":           "ticket",
			"ticket_id":      tid,
			"sender_user_id": userID,
			"updated_at":     now,
		})
	}
	if h.Notif != nil {
		actorName := h.Notif.ActorDisplayName(ctx, userID)
		for _, aid := range adminIDs {
			if aid == userID {
				continue
			}
			_, _ = h.Notif.Create(ctx, notifications.CreateInput{
				UserID:      aid,
				ActorUserID: userID,
				Category:    notifications.CategorySystem,
				EventType:   "ticket_reply",
				Title:       actorName + " 开启了新工单《" + subject + "》",
				Body:        body,
				Link:        "/chat?conv=" + convID,
				TargetType:  "ticket",
				TargetID:    tid,
			})
		}
	}

	h.Store.Audit(ctx, userID, "ticket_create", tid+":"+convID)
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"ticket_id":  tid,
		"conv_id":    convID,
		"subject":    subject,
		"status":     "open",
		"created_at": now,
	})
}

// POST /backend-api/tickets/:ticket_id/close (user scope: tickets:write)
func (h *Handler) CloseTicket(c *gin.Context) {
	userID := auth.UserID(c)
	ticketID := c.Param("ticket_id")
	if !id.IsValid(ticketID, id.Tkt) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	ctx := c.Request.Context()
	var ownerUID, convID, status string
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT user_id, COALESCE(conv_id, ''), status FROM tickets WHERE ticket_id = ?`,
		ticketID,
	).Scan(&ownerUID, &convID, &status); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	snap := auth.Authz(c)
	isAdmin := snap != nil && snap.HasPermission(rbac.PermAdminUsers)
	if ownerUID != userID && !isAdmin {
		httpx.SendDetailError(c, http.StatusForbidden, "forbidden")
		return
	}

	now := time.Now().Unix()
	if status != "closed" {
		if _, err := h.Store.DB.ExecContext(ctx,
			`UPDATE tickets SET status = 'closed', updated_at = ? WHERE ticket_id = ?`,
			now, ticketID,
		); err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		if convID != "" {
			_, _ = h.Store.DB.ExecContext(ctx, `UPDATE conversations SET updated_at = ? WHERE conv_id = ?`, now, convID)
			if h.Hub != nil {
				memberIDs := []string{ownerUID}
				if mRows, err := h.Store.DB.QueryContext(ctx, `SELECT user_id FROM chat_members WHERE conv_id = ?`, convID); err == nil {
					for mRows.Next() {
						var mid string
						if err := mRows.Scan(&mid); err == nil && mid != "" {
							memberIDs = append(memberIDs, mid)
						}
					}
					_ = mRows.Close()
				}
				h.Hub.Publish(ctx, memberIDs, "ticket.updated", gin.H{
					"ticket_id":  ticketID,
					"conv_id":    convID,
					"status":     "closed",
					"updated_at": now,
				})
			}
		}
		h.Store.Audit(ctx, userID, "ticket_close", ticketID)
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"ticket_id": ticketID,
		"conv_id":   convID,
		"status":    "closed",
	})
}
