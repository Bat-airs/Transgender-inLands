package notifications

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

type Handler struct {
	Store   *store.Store
	Service *Service
}

// GET /backend-api/notifications?filter=all|unread&category=all|interaction|social|system&limit=50
func (h *Handler) List(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()

	filter := strings.TrimSpace(c.Query("filter"))
	category := strings.TrimSpace(c.Query("category"))
	limit := 50
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}

	where := `n.user_id = ?`
	args := []any{userID}
	if filter == "unread" {
		where += ` AND n.is_read = 0`
	}
	if category == CategoryInteraction || category == CategorySocial || category == CategorySystem {
		where += ` AND n.category = ?`
		args = append(args, category)
	}
	args = append(args, limit)

	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT n.noti_id, n.user_id, n.actor_user_id, n.category, n.event_type, n.title, n.body,
		        n.link, n.target_type, n.target_id, n.is_read, n.read_at, n.created_at,
		        u.display_name, u.name, u.avatar
		 FROM notifications n
		 LEFT JOIN users u ON u.user_id = n.actor_user_id
		 WHERE `+where+`
		 ORDER BY n.created_at DESC
		 LIMIT ?`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]Item, 0)
	for rows.Next() {
		var it Item
		var actorUID, dname, uname, avatar sql.NullString
		var isRead int
		var readAt sql.NullInt64
		if err := rows.Scan(
			&it.NotiID, &it.UserID, &actorUID, &it.Category, &it.EventType, &it.Title, &it.Body,
			&it.Link, &it.TargetType, &it.TargetID, &isRead, &readAt, &it.CreatedAt,
			&dname, &uname, &avatar,
		); err == nil {
			it.ActorUserID = nsPtr(actorUID)
			name := nsPtr(dname)
			if name == nil {
				name = nsPtr(uname)
			}
			it.ActorName = name
			it.ActorAvatar = nsPtr(avatar)
			it.IsRead = isRead != 0
			if readAt.Valid {
				v := readAt.Int64
				it.ReadAt = &v
			}
			items = append(items, it)
		}
	}

	unreadCount, _ := h.Service.UnreadCount(ctx, userID)
	var totalCount int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM notifications WHERE user_id = ?`, userID).Scan(&totalCount)

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"items":        items,
		"unread_count": unreadCount,
		"total_count":  totalCount,
	})
}

// GET /backend-api/notifications/unread-count
func (h *Handler) UnreadCount(c *gin.Context) {
	userID := auth.UserID(c)
	unreadCount, err := h.Service.UnreadCount(c.Request.Context(), userID)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"unread_count": unreadCount})
}

// POST /backend-api/notifications/:noti_id/read
func (h *Handler) MarkRead(c *gin.Context) {
	userID := auth.UserID(c)
	notiID := c.Param("noti_id")
	if !id.IsValid(notiID, id.Noti) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	var exists int
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT 1 FROM notifications WHERE noti_id = ? AND user_id = ?`, notiID, userID,
	).Scan(&exists); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	now := time.Now().Unix()
	if _, err := h.Store.DB.ExecContext(ctx,
		`UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, ?) WHERE noti_id = ? AND user_id = ?`,
		now, notiID, userID,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	unreadCount, _ := h.Service.UnreadCount(ctx, userID)
	if h.Service != nil && h.Service.Hub != nil {
		h.Service.Hub.Publish(ctx, []string{userID}, "notification.sync", gin.H{
			"unread_count": unreadCount,
			"read_noti_id": notiID,
		})
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"noti_id":      notiID,
		"is_read":      true,
		"unread_count": unreadCount,
	})
}

// POST /backend-api/notifications/read-all
func (h *Handler) MarkAllRead(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	now := time.Now().Unix()

	res, err := h.Store.DB.ExecContext(ctx,
		`UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, ?) WHERE user_id = ? AND is_read = 0`,
		now, userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	updated, _ := res.RowsAffected()

	if h.Service != nil && h.Service.Hub != nil {
		h.Service.Hub.Publish(ctx, []string{userID}, "notification.sync", gin.H{
			"unread_count": 0,
			"read_all":     true,
		})
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"updated":      updated,
		"unread_count": 0,
	})
}

// DELETE /backend-api/notifications/:noti_id
func (h *Handler) DeleteOne(c *gin.Context) {
	userID := auth.UserID(c)
	notiID := c.Param("noti_id")
	if !id.IsValid(notiID, id.Noti) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	res, err := h.Store.DB.ExecContext(ctx,
		`DELETE FROM notifications WHERE noti_id = ? AND user_id = ?`,
		notiID, userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	unreadCount, _ := h.Service.UnreadCount(ctx, userID)
	if h.Service != nil && h.Service.Hub != nil {
		h.Service.Hub.Publish(ctx, []string{userID}, "notification.sync", gin.H{
			"unread_count":    unreadCount,
			"deleted_noti_id": notiID,
		})
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"deleted":      true,
		"noti_id":      notiID,
		"unread_count": unreadCount,
	})
}

// DELETE /backend-api/notifications/read
func (h *Handler) ClearRead(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	res, err := h.Store.DB.ExecContext(ctx,
		`DELETE FROM notifications WHERE user_id = ? AND is_read = 1`,
		userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	deletedCount, _ := res.RowsAffected()
	unreadCount, _ := h.Service.UnreadCount(ctx, userID)

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"deleted_count": deletedCount,
		"unread_count":  unreadCount,
	})
}

// GET /backend-api/notifications/events (SSE)
func (h *Handler) StreamEvents(c *gin.Context) {
	userID := auth.UserID(c)
	if h.Service == nil {
		h.Service = NewService(h.Store)
	}
	if h.Service.Hub == nil {
		h.Service.Hub = NewHub(h.Store)
	}

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		c.AbortWithStatus(http.StatusInternalServerError)
		return
	}
	rc := http.NewResponseController(c.Writer)
	_ = rc.SetWriteDeadline(time.Time{})

	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	unreadCount, _ := h.Service.UnreadCount(c.Request.Context(), userID)
	readyRaw, _ := json.Marshal(gin.H{
		"connected":    true,
		"user_id":      userID,
		"unread_count": unreadCount,
		"ts":           time.Now().Unix(),
	})
	if err := writeSSEFrame(c.Writer, flusher, "ready", readyRaw); err != nil {
		return
	}

	ch, cancel := h.Service.Hub.Subscribe(userID)
	defer cancel()

	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()

	ctx := c.Request.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case frame, open := <-ch:
			if !open {
				return
			}
			active := h.Store.StreamSessionActive(ctx, auth.SessionID(c))
			if !active && frame.Event != "session.revoked" {
				return
			}
			if err := writeSSEFrame(c.Writer, flusher, frame.Event, frame.Data); err != nil || !active {
				return
			}
		case <-ticker.C:
			if !h.Store.StreamSessionActive(ctx, auth.SessionID(c)) {
				return
			}
			if _, err := fmt.Fprint(c.Writer, ": keepalive\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

// POST /backend-api/admin/notifications (admin:write / admin:ops)
// 支持管理员向指定 user_id 或全站活跃成员发送系统通知。
func (h *Handler) AdminSend(c *gin.Context) {
	actorID := auth.UserID(c)
	var req struct {
		TargetUserID string `json:"target_user_id"`
		Title        string `json:"title"`
		Body         string `json:"body"`
		Link         string `json:"link"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}

	v := httpx.NewValidator()
	title := strings.TrimSpace(req.Title)
	body := strings.TrimSpace(req.Body)
	targetUID := strings.TrimSpace(req.TargetUserID)
	if title == "" {
		v.Add("title", "required", "通知标题不能为空")
	} else if len([]rune(title)) > 140 {
		v.Add("title", "too_long", "通知标题最多 140 字")
	}
	if len([]rune(body)) > 500 {
		v.Add("body", "too_long", "通知内容最多 500 字")
	}
	if targetUID != "" && !id.IsValid(targetUID, id.User) {
		v.Add("target_user_id", "invalid_id", "target_user_id 必须是合法的 user_ 标识符")
	}
	if rawLink := strings.TrimSpace(req.Link); rawLink != "" && SanitizeLink(rawLink) == "" {
		v.Add("link", "invalid_format", "通知跳转链接必须是站内路径（以 / 开头）")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	ctx := c.Request.Context()
	var recipients []string
	if targetUID != "" {
		var exists int
		if err := h.Store.DB.QueryRowContext(ctx, `SELECT 1 FROM users WHERE user_id = ? AND status <> 'deleted'`, targetUID).Scan(&exists); err != nil {
			httpx.SendDetailError(c, http.StatusNotFound, "not_found")
			return
		}
		recipients = []string{targetUID}
	} else {
		rows, err := h.Store.DB.QueryContext(ctx, `SELECT user_id FROM users WHERE status = 'active' LIMIT 2000`)
		if err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		for rows.Next() {
			var uid string
			if err := rows.Scan(&uid); err == nil {
				recipients = append(recipients, uid)
			}
		}
		_ = rows.Close()
	}

	sent := 0
	for _, uid := range recipients {
		if _, err := h.Service.Create(ctx, CreateInput{
			UserID:      uid,
			ActorUserID: actorID,
			Category:    CategorySystem,
			EventType:   "system_notice",
			Title:       title,
			Body:        body,
			Link:        SanitizeLink(req.Link),
			TargetType:  "system",
			AllowSelf:   true,
		}); err == nil {
			sent++
		}
	}

	h.Store.Audit(ctx, actorID, "admin_send_notification", targetUID)
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"sent": sent})
}
