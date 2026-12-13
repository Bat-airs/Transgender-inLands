package admin

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/coinexpr"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/notifications"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/rbac"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

type ChatPublisher interface {
	Publish(ctx context.Context, targetUserIDs []string, event string, payload any)
}

type Handler struct {
	Store   *store.Store
	RBAC    *rbac.Service
	Notif   *notifications.Service
	ChatHub ChatPublisher
}

func nsPtr(ns sql.NullString) *string {
	if !ns.Valid || strings.TrimSpace(ns.String) == "" {
		return nil
	}
	v := ns.String
	return &v
}

// GET /backend-api/admin/overview (admin:read)
func (h *Handler) Overview(c *gin.Context) {
	ctx := c.Request.Context()
	countOf := func(query string) int {
		var n int
		_ = h.Store.DB.QueryRowContext(ctx, query).Scan(&n)
		return n
	}

	audits := make([]gin.H, 0)
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT audit_id, actor_id, action, target, created_at FROM audit_log ORDER BY created_at DESC LIMIT 20`,
	)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var aid, actor, action, target string
			var ts int64
			if err := rows.Scan(&aid, &actor, &action, &target, &ts); err == nil {
				audits = append(audits, gin.H{
					"audit_id":   aid,
					"actor_id":   actor,
					"action":     action,
					"target":     target,
					"created_at": ts,
				})
			}
		}
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"stats": gin.H{
			"users_total":          countOf(`SELECT COUNT(*) FROM users WHERE status <> 'deleted'`),
			"users_pending_review": countOf(`SELECT COUNT(*) FROM users WHERE status = 'active' AND reviewed = 0`),
			"posts_active":         countOf(`SELECT COUNT(*) FROM posts WHERE status = 'active'`),
			"reports_open":         countOf(`SELECT COUNT(*) FROM reports WHERE status = 'open'`),
			"tickets_open":         countOf(`SELECT COUNT(*) FROM tickets WHERE status = 'open'`),
			"quiz_active":          countOf(`SELECT COUNT(*) FROM quiz_questions WHERE status = 'active'`),
		},
		"audit_logs": audits,
	})
}

// GET /backend-api/admin/users?q=&status= (admin:read)
func (h *Handler) ListUsers(c *gin.Context) {
	ctx := c.Request.Context()
	kw := strings.TrimSpace(c.Query("q"))
	statusFilter := strings.TrimSpace(c.Query("status"))

	where := `status <> 'deleted'`
	args := []any{}
	if statusFilter == "active" || statusFilter == "hidden" || statusFilter == "banned" {
		where += ` AND status = ?`
		args = append(args, statusFilter)
	} else if statusFilter == "pending_appeal" {
		where += ` AND a.appeal_status = 'pending'`
	} else if statusFilter == "pending_review" {
		where += ` AND status = 'active' AND reviewed = 0`
	}
	if kw != "" {
		like := "%" + kw + "%"
		where += ` AND (u.user_id LIKE ? OR name LIKE ? OR display_name LIKE ? OR email LIKE ? OR city LIKE ?)`
		args = append(args, like, like, like, like, like)
	}

	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT u.user_id, name, display_name, email, avatar, city, region, status, reviewed, gate_passed, is_admin, coin_balance, created_at,
                a.suspension_id, a.appeal_status, a.appeal_text, a.submitted_at
         FROM users u LEFT JOIN account_suspensions a ON a.active_user_id = u.user_id
         WHERE `+where+` ORDER BY IF(a.appeal_status = 'pending', 0, 1),
         IF(a.appeal_status = 'pending', a.submitted_at, NULL), created_at DESC LIMIT 100`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var uid, city, region, st string
		var name, dname, email, avatar, suspensionID, appealStatus, appealText sql.NullString
		var submittedAt *int64
		var reviewed, gatePassed, isAdmin bool
		var coins int
		var createdAt int64
		if err := rows.Scan(&uid, &name, &dname, &email, &avatar, &city, &region, &st, &reviewed, &gatePassed, &isAdmin, &coins, &createdAt, &suspensionID, &appealStatus, &appealText, &submittedAt); err != nil {
			httpx.SendDetailError(c, 500, "internal_error")
			return
		}
		var userRoles []string
		if h.RBAC != nil {
			userRoles, _ = h.RBAC.ListUserRoles(ctx, uid)
		}
		if len(userRoles) == 0 {
			if isAdmin {
				userRoles = []string{rbac.RoleAdmin, rbac.RoleMember}
			} else if gatePassed {
				userRoles = []string{rbac.RoleMember}
			} else {
				userRoles = []string{rbac.RolePendingGate}
			}
		}
		items = append(items, gin.H{
			"user_id":       uid,
			"name":          nsPtr(name),
			"display_name":  nsPtr(dname),
			"email":         nsPtr(email),
			"avatar":        nsPtr(avatar),
			"city":          city,
			"region":        region,
			"status":        st,
			"suspension_id": nsPtr(suspensionID),
			"appeal_status": nsPtr(appealStatus),
			"appeal_text":   nsPtr(appealText),
			"submitted_at":  submittedAt,
			"reviewed":      reviewed,
			"gate_passed":   gatePassed,
			"is_admin":      isAdmin,
			"roles":         userRoles,
			"coin_balance":  coins,
			"created_at":    createdAt,
		})
	}
	if rows.Err() != nil {
		httpx.SendDetailError(c, 500, "internal_error")
		return
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"users": items})
}

// PATCH /backend-api/admin/users/:user_id (admin:write)
func (h *Handler) PatchUser(c *gin.Context) {
	actorID := auth.UserID(c)
	targetID := c.Param("user_id")
	if !id.IsValid(targetID, id.User) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var req struct {
		Status       *string `json:"status"`
		SuspensionID string  `json:"suspension_id"`
		Decision     string  `json:"appeal_decision"`
		Reviewed     *bool   `json:"reviewed"`
		GatePassed   *bool   `json:"gate_passed"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}

	v := httpx.NewValidator()
	if req.Status != nil {
		s := strings.TrimSpace(*req.Status)
		if s != "active" && s != "hidden" && s != "banned" {
			v.Add("status", "invalid_enum", "status 只能为 active、hidden 或 banned")
		}
		if s == "banned" && targetID == actorID {
			v.Add("status", "invalid_target", "不能封禁当前管理员自己")
		}
	}
	if req.Decision != "" || req.SuspensionID != "" {
		if !id.IsValid(req.SuspensionID, id.Susp) {
			v.Add("suspension_id", "invalid_id", "暂停记录标识无效")
		}
		if (req.Decision != "approved" && req.Decision != "rejected") || req.Status != nil || req.Reviewed != nil || req.GatePassed != nil || targetID == actorID {
			v.Add("appeal_decision", "invalid_request", "请单独提交对其他成员的申诉决定")
		}
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	ctx := c.Request.Context()
	// 层级保护：不能对同级或更高级的管理员做任何状态变更（审计 §6）。
	if h.RBAC != nil {
		actorLevel, aerr := h.RBAC.MinLevelOf(ctx, actorID)
		targetLevel, terr := h.RBAC.MinLevelOf(ctx, targetID)
		if aerr == nil && terr == nil && targetLevel <= actorLevel {
			httpx.SendDetailError(c, http.StatusForbidden, "forbidden")
			return
		}
	}
	tx, err := h.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		httpx.SendDetailError(c, 500, "internal_error")
		return
	}
	defer tx.Rollback()
	var current string
	err = tx.QueryRowContext(ctx, `SELECT status FROM users WHERE user_id = ? AND status <> 'deleted' FOR UPDATE`, targetID).Scan(&current)
	if err == sql.ErrNoRows {
		httpx.SendDetailError(c, 404, "not_found")
		return
	}
	if err != nil {
		httpx.SendDetailError(c, 500, "internal_error")
		return
	}
	now := time.Now().Unix()
	sets := []string{"updated_at = ?"}
	args := []any{now}
	action := "admin_user_patch"
	var revoked []string
	if req.Status != nil || req.Decision != "" {
		next := current
		if req.Status != nil {
			next = strings.TrimSpace(*req.Status)
		}
		next, action, err = changeSuspension(ctx, tx, actorID, targetID, current, next, req.SuspensionID, req.Decision, now)
		if err == errSuspensionChanged {
			httpx.SendDetailError(c, 409, "suspension_changed")
			return
		}
		if err != nil {
			httpx.SendDetailError(c, 500, "internal_error")
			return
		}
		if (current == "banned") != (next == "banned") {
			revoked, err = revokeSessions(ctx, tx, targetID, now)
			if err != nil {
				httpx.SendDetailError(c, 500, "internal_error")
				return
			}
		}
		sets = append(sets, "status = ?")
		args = append(args, next)
	}
	if req.Reviewed != nil {
		sets = append(sets, "reviewed = ?")
		args = append(args, *req.Reviewed)
	}
	if req.GatePassed != nil {
		sets = append(sets, "gate_passed = ?")
		args = append(args, *req.GatePassed)
	}
	args = append(args, targetID)

	_, err = tx.ExecContext(ctx, `UPDATE users SET `+strings.Join(sets, ", ")+` WHERE user_id = ?`, args...)
	if err != nil || tx.Commit() != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if len(revoked) > 0 {
		h.publishSessionRevocations(ctx, targetID, revoked, action)
	}
	// 当管理员直接开关 gate_passed 时同步 RBAC 门禁角色并刷新权限缓存
	if req.GatePassed != nil && h.RBAC != nil {
		nowTs := time.Now().Unix()
		if *req.GatePassed {
			_, _ = h.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, ?, 'admin_gate_grant', ?)`,
				targetID, rbac.RoleMember, actorID, nowTs,
			)
			_, _ = h.Store.DB.ExecContext(ctx,
				`DELETE FROM rbac_user_roles WHERE user_id = ? AND role_code = ?`,
				targetID, rbac.RolePendingGate,
			)
		} else {
			// 仅非后台角色可回退为待准入状态
			curRoles, _ := h.RBAC.ListUserRoles(ctx, targetID)
			hasAdmin := false
			for _, r := range curRoles {
				if rbac.IsAdminRole(r) {
					hasAdmin = true
					break
				}
			}
			if !hasAdmin {
				_, _ = h.Store.DB.ExecContext(ctx,
					`DELETE FROM rbac_user_roles WHERE user_id = ? AND role_code = ?`,
					targetID, rbac.RoleMember,
				)
				_, _ = h.Store.DB.ExecContext(ctx,
					`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, ?, 'admin_gate_revoke', ?)`,
					targetID, rbac.RolePendingGate, actorID, nowTs,
				)
			}
		}
		h.RBAC.InvalidateUser(ctx, targetID)
	}
	h.Store.Audit(ctx, actorID, action, targetID)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"updated": true, "user_id": targetID})
}

// GET /backend-api/admin/reports?status= (admin:read)
func (h *Handler) ListReports(c *gin.Context) {
	ctx := c.Request.Context()
	st := strings.TrimSpace(c.Query("status"))
	where := `1 = 1`
	args := []any{}
	if st == "open" || st == "upheld" || st == "dismissed" {
		where += ` AND r.status = ?`
		args = append(args, st)
	}

	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT r.report_id, r.reporter_user_id, u.display_name, u.name,
		        r.target_type, r.target_id, r.reason, r.detail, r.status, r.created_at, r.handled_at
		 FROM reports r
		 LEFT JOIN users u ON u.user_id = r.reporter_user_id
		 WHERE `+where+` ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 100`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var rid, reporterUID, tType, tID, reason, detail, status string
		var rdname, runame sql.NullString
		var createdAt int64
		var handledAt sql.NullInt64
		if err := rows.Scan(&rid, &reporterUID, &rdname, &runame, &tType, &tID, &reason, &detail, &status, &createdAt, &handledAt); err == nil {
			rname := nsPtr(rdname)
			if rname == nil {
				rname = nsPtr(runame)
			}
			var preview string
			switch tType {
			case "post":
				var title, body string
				if err := h.Store.DB.QueryRowContext(ctx, `SELECT title, body FROM posts WHERE post_id = ?`, tID).Scan(&title, &body); err == nil {
					preview = title + " — " + body
				}
			case "comment":
				_ = h.Store.DB.QueryRowContext(ctx, `SELECT body FROM post_comments WHERE cmt_id = ?`, tID).Scan(&preview)
			case "user":
				var un sql.NullString
				_ = h.Store.DB.QueryRowContext(ctx, `SELECT COALESCE(display_name, name, user_id) FROM users WHERE user_id = ?`, tID).Scan(&un)
				if un.Valid {
					preview = un.String
				}
			}
			if len([]rune(preview)) > 160 {
				preview = string([]rune(preview)[:160]) + "…"
			}
			var handledPtr *int64
			if handledAt.Valid {
				v := handledAt.Int64
				handledPtr = &v
			}
			items = append(items, gin.H{
				"report_id":        rid,
				"reporter_user_id": reporterUID,
				"reporter_name":    rname,
				"target_type":      tType,
				"target_id":        tID,
				"target_preview":   preview,
				"reason":           reason,
				"detail":           detail,
				"status":           status,
				"created_at":       createdAt,
				"handled_at":       handledPtr,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"reports": items})
}

// PATCH /backend-api/admin/reports/:report_id (admin:write)
func (h *Handler) HandleReport(c *gin.Context) {
	actorID := auth.UserID(c)
	reportID := c.Param("report_id")
	if !id.IsValid(reportID, id.Rpt) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var req struct {
		Action string `json:"action"` // "uphold" | "dismiss"
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	action := strings.TrimSpace(req.Action)
	if action != "uphold" && action != "dismiss" {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "action",
			Location: "body.action",
			Code:     "invalid_enum",
			Message:  "action 只能为 uphold 或 dismiss",
		}})
		return
	}

	ctx := c.Request.Context()
	var tType, tID string
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT target_type, target_id FROM reports WHERE report_id = ?`, reportID).Scan(&tType, &tID); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	now := time.Now().Unix()
	nextStatus := "dismissed"
	if action == "uphold" {
		nextStatus = "upheld"
		switch tType {
		case "post":
			_, _ = h.Store.DB.ExecContext(ctx, `UPDATE posts SET status = 'hidden', updated_at = ? WHERE post_id = ?`, now, tID)
		case "comment":
			_, _ = h.Store.DB.ExecContext(ctx, `UPDATE post_comments SET status = 'deleted' WHERE cmt_id = ?`, tID)
		}
	}
	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE reports SET status = ?, handled_at = ? WHERE report_id = ?`, nextStatus, now, reportID)
	h.Store.Audit(ctx, actorID, "admin_report_"+action, reportID+":"+tType+":"+tID)

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"report_id": reportID, "status": nextStatus})
}

// GET /backend-api/admin/tickets (admin:read)
func (h *Handler) ListTickets(c *gin.Context) {
	ctx := c.Request.Context()
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT t.ticket_id, COALESCE(t.conv_id, ''), t.user_id, u.display_name, u.name, t.subject, t.status, t.created_at, t.updated_at,
		        COALESCE(
		          (SELECT cm.body FROM chat_messages cm WHERE cm.conv_id = t.conv_id AND cm.recalled = 0 ORDER BY cm.created_at DESC, cm.msg_id DESC LIMIT 1),
		          (SELECT m.body FROM ticket_messages m WHERE m.ticket_id = t.ticket_id ORDER BY m.created_at DESC LIMIT 1)
		        ) AS last_body
		 FROM tickets t
		 LEFT JOIN users u ON u.user_id = t.user_id
		 ORDER BY CASE t.status WHEN 'open' THEN 0 ELSE 1 END, t.updated_at DESC LIMIT 100`,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var tid, convID, uid, subject, st string
		var dname, uname, lastBody sql.NullString
		var createdAt, updatedAt int64
		if err := rows.Scan(&tid, &convID, &uid, &dname, &uname, &subject, &st, &createdAt, &updatedAt, &lastBody); err == nil {
			author := nsPtr(dname)
			if author == nil {
				author = nsPtr(uname)
			}
			items = append(items, gin.H{
				"ticket_id":   tid,
				"conv_id":     convID,
				"user_id":     uid,
				"author_name": author,
				"subject":     subject,
				"status":      st,
				"last_body":   nsPtr(lastBody),
				"created_at":  createdAt,
				"updated_at":  updatedAt,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"tickets": items})
}

// POST /backend-api/admin/tickets/:ticket_id/replies (admin:write)
func (h *Handler) ReplyTicket(c *gin.Context) {
	actorID := auth.UserID(c)
	ticketID := c.Param("ticket_id")
	if !id.IsValid(ticketID, id.Tkt) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var req struct {
		Body  string `json:"body"`
		Close bool   `json:"close"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	body := strings.TrimSpace(req.Body)
	if body == "" && !req.Close {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "body",
			Location: "body.body",
			Code:     "required",
			Message:  "回复内容不能为空",
		}})
		return
	}
	ctx := c.Request.Context()
	var ticketOwner, ticketSubject, convID string
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT user_id, subject, COALESCE(conv_id, '') FROM tickets WHERE ticket_id = ?`, ticketID).Scan(&ticketOwner, &ticketSubject, &convID); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	now := time.Now().Unix()
	var chatMsgID string
	if body != "" {
		_, _ = h.Store.DB.ExecContext(ctx,
			`INSERT INTO ticket_messages (msg_id, ticket_id, sender_user_id, is_admin, body, created_at) VALUES (?, ?, ?, 1, ?, ?)`,
			id.MustNew(id.Tmsg), ticketID, actorID, body, now,
		)
		if convID != "" {
			chatMsgID = id.MustNew(id.Msg)
			_, _ = h.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO chat_members (conv_id, user_id, role, last_read_at, joined_at) VALUES (?, ?, 'admin', ?, ?)`,
				convID, actorID, now, now,
			)
			_, _ = h.Store.DB.ExecContext(ctx,
				`INSERT INTO chat_messages (msg_id, conv_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?)`,
				chatMsgID, convID, actorID, body, now,
			)
			_, _ = h.Store.DB.ExecContext(ctx, `UPDATE conversations SET updated_at = ? WHERE conv_id = ?`, now, convID)
		}
	}
	nextStatus := "open"
	if req.Close {
		nextStatus = "closed"
	}
	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE tickets SET status = ?, updated_at = ? WHERE ticket_id = ?`, nextStatus, now, ticketID)
	if convID != "" && h.ChatHub != nil {
		memberIDs := []string{ticketOwner, actorID}
		if mRows, err := h.Store.DB.QueryContext(ctx, `SELECT user_id FROM chat_members WHERE conv_id = ?`, convID); err == nil {
			for mRows.Next() {
				var mid string
				if err := mRows.Scan(&mid); err == nil && mid != "" {
					memberIDs = append(memberIDs, mid)
				}
			}
			_ = mRows.Close()
		}
		if chatMsgID != "" {
			var dname, uname, avatar sql.NullString
			_ = h.Store.DB.QueryRowContext(ctx, `SELECT display_name, name, avatar FROM users WHERE user_id = ?`, actorID).Scan(&dname, &uname, &avatar)
			sname := nsPtr(dname)
			if sname == nil {
				sname = nsPtr(uname)
			}
			h.ChatHub.Publish(ctx, memberIDs, "message.created", gin.H{
				"msg_id":            chatMsgID,
				"conv_id":           convID,
				"sender_user_id":    actorID,
				"sender_name":       sname,
				"sender_avatar":     nsPtr(avatar),
				"sender_is_support": actorID != ticketOwner,
				"body":              body,
				"created_at":        now,
			})
		}
		if req.Close {
			h.ChatHub.Publish(ctx, memberIDs, "ticket.updated", gin.H{
				"ticket_id":  ticketID,
				"conv_id":    convID,
				"status":     nextStatus,
				"updated_at": now,
			})
		}
	}
	h.Store.Audit(ctx, actorID, "admin_ticket_reply", ticketID)
	if h.Notif != nil && ticketOwner != "" {
		msgBody := body
		if msgBody == "" {
			msgBody = "管理员已关闭该工单。"
		}
		targetLink := "/tickets"
		if convID != "" {
			targetLink = "/chat?conv=" + convID
		}
		_, _ = h.Notif.Create(ctx, notifications.CreateInput{
			UserID:      ticketOwner,
			ActorUserID: actorID,
			Category:    notifications.CategorySystem,
			EventType:   "ticket_reply",
			Title:       "你的工单《" + strings.TrimSpace(ticketSubject) + "》有新回复",
			Body:        msgBody,
			Link:        targetLink,
			TargetType:  "ticket",
			TargetID:    ticketID,
			AllowSelf:   true,
		})
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"ticket_id": ticketID, "conv_id": convID, "status": nextStatus})
}

// GET /backend-api/admin/config (admin:read)
func (h *Handler) GetConfig(c *gin.Context) {
	rows, err := h.Store.DB.QueryContext(c.Request.Context(), `SELECT k, v FROM site_config`)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	cfg := map[string]string{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err == nil {
			cfg[k] = v
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"config": cfg})
}

// PUT /backend-api/admin/config (admin:write)
func (h *Handler) UpdateConfig(c *gin.Context) {
	actorID := auth.UserID(c)
	var req map[string]string
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	allowed := map[string]bool{
		"notice":            true,
		"home_md":           true,
		"registration_open": true,
		"gate_optional":     true,
		"gate_required":     true,
		"gate_pass_score":   true,
		"group_create_cost": true,
	}
	v := httpx.NewValidator()
	for k, val := range req {
		if !allowed[k] {
			v.Add(k, "unknown_key", "不支持的配置项")
			continue
		}
		if k == "gate_optional" || k == "gate_required" || k == "gate_pass_score" || k == "group_create_cost" {
			if n, err := strconv.Atoi(strings.TrimSpace(val)); err != nil || n < 0 || n > 100 {
				v.Add(k, "invalid_number", "必须为 0～100 的整数")
			}
		}
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	ctx := c.Request.Context()
	now := time.Now().Unix()
	for k, val := range req {
		_, _ = h.Store.DB.ExecContext(ctx,
			`INSERT INTO site_config (k, v, updated_by, updated_at) VALUES (?, ?, ?, ?)
			 ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
			k, val, actorID, now,
		)
	}
	h.Store.Audit(ctx, actorID, "admin_config_update", "site_config")
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"updated": true})
}

// GET /backend-api/admin/quiz (admin:read)
func (h *Handler) ListQuiz(c *gin.Context) {
	ctx := c.Request.Context()
	kw := strings.TrimSpace(c.Query("q"))
	where := `1 = 1`
	args := []any{}
	if kw != "" {
		like := "%" + kw + "%"
		where += ` AND (prompt LIKE ? OR theme LIKE ? OR explanation LIKE ?)`
		args = append(args, like, like, like)
	}

	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT qst_id, legacy_id, theme, q_type, prompt, options_json, answer_index, explanation, src_name, src_url, score, gate_kind, status
		 FROM quiz_questions WHERE `+where+` ORDER BY theme ASC, created_at DESC LIMIT 200`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var qid, lid, cat, qtype, prompt, optsJSON, why, srcName, srcURL, gateKind, status string
		var ansIdx, score int
		if err := rows.Scan(&qid, &lid, &cat, &qtype, &prompt, &optsJSON, &ansIdx, &why, &srcName, &srcURL, &score, &gateKind, &status); err == nil {
			var opts []string
			_ = json.Unmarshal([]byte(optsJSON), &opts)
			items = append(items, gin.H{
				"qst_id":       qid,
				"legacy_id":    lid,
				"cat":          cat,
				"type":         qtype,
				"prompt":       prompt,
				"options":      opts,
				"answer_index": ansIdx,
				"why":          why,
				"src_name":     srcName,
				"src_url":      srcURL,
				"score":        score,
				"gate_kind":    gateKind,
				"status":       status,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"questions": items})
}

// PATCH /backend-api/admin/quiz/:qst_id (admin:write)
func (h *Handler) PatchQuiz(c *gin.Context) {
	actorID := auth.UserID(c)
	qstID := c.Param("qst_id")
	if !id.IsValid(qstID, id.Qst) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var req struct {
		Status   *string `json:"status"`
		GateKind *string `json:"gate_kind"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	sets := []string{}
	args := []any{}
	if req.Status != nil {
		s := strings.TrimSpace(*req.Status)
		if s != "active" && s != "disabled" {
			httpx.SendValidationErrors(c, []httpx.FieldError{{Field: "status", Location: "body.status", Code: "invalid_enum", Message: "status 只能为 active 或 disabled"}})
			return
		}
		sets = append(sets, "status = ?")
		args = append(args, s)
	}
	if req.GateKind != nil {
		g := strings.TrimSpace(*req.GateKind)
		if g != "optional" && g != "required" && g != "fixed" {
			httpx.SendValidationErrors(c, []httpx.FieldError{{Field: "gate_kind", Location: "body.gate_kind", Code: "invalid_enum", Message: "gate_kind 只能为 optional、required 或 fixed"}})
			return
		}
		sets = append(sets, "gate_kind = ?")
		args = append(args, g)
	}
	if len(sets) == 0 {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	args = append(args, qstID)
	res, err := h.Store.DB.ExecContext(c.Request.Context(), `UPDATE quiz_questions SET `+strings.Join(sets, ", ")+` WHERE qst_id = ?`, args...)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	h.Store.Audit(c.Request.Context(), actorID, "admin_quiz_patch", qstID)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"updated": true, "qst_id": qstID})
}

// GET /backend-api/admin/rbac/roles (admin:access)
func (h *Handler) ListRBACRoles(c *gin.Context) {
	if h.RBAC == nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	roles, perms, err := h.RBAC.ListRoleCatalog(c.Request.Context())
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"roles":       roles,
		"permissions": perms,
		"actor":       auth.Authz(c),
	})
}

// PUT /backend-api/admin/users/:user_id/roles (admin:rbac:manage)
func (h *Handler) SetUserRoles(c *gin.Context) {
	if h.RBAC == nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	targetID := c.Param("user_id")
	if !id.IsValid(targetID, id.User) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var req struct {
		Roles  []string `json:"roles"`
		Reason string   `json:"reason"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}

	var exists int
	if err := h.Store.DB.QueryRowContext(c.Request.Context(), `SELECT 1 FROM users WHERE user_id = ? AND status <> 'deleted'`, targetID).Scan(&exists); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	reason := strings.TrimSpace(req.Reason)
	if len([]rune(reason)) > 160 {
		reason = string([]rune(reason)[:160])
	}
	if reason == "" {
		reason = "admin_rbac_update"
	}

	snap, err := h.RBAC.SetUserRoles(c.Request.Context(), auth.Authz(c), targetID, req.Roles, reason)
	if err != nil {
		httpx.SendDetailError(c, http.StatusForbidden, err.Error())
		return
	}

	if h.Notif != nil {
		_, _ = h.Notif.Create(c.Request.Context(), notifications.CreateInput{
			UserID:      targetID,
			ActorUserID: auth.UserID(c),
			Category:    notifications.CategorySystem,
			EventType:   "role_updated",
			Title:       "你的账号角色权限已更新",
			Body:        "当前角色：" + strings.Join(snap.Roles, "、"),
			Link:        "/account",
			TargetType:  "user",
			TargetID:    targetID,
			AllowSelf:   true,
		})
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"updated":     true,
		"user_id":     snap.UserID,
		"roles":       snap.Roles,
		"permissions": snap.Permissions,
		"is_admin":    snap.IsAdmin,
		"gate_passed": snap.GatePassed,
	})
}

// ---------------- 鱼板币运营任务 ----------------

type coinTaskReq struct {
	Title          string `json:"title"`
	Description    string `json:"description"`
	Reward         int    `json:"reward"`
	Audience       string `json:"audience"`
	Recurring      string `json:"recurring"`
	ConditionKey   string `json:"condition_key"`
	ConditionCount int    `json:"condition_count"`
	ConditionText  string `json:"condition_text"`
	Active         *bool  `json:"active"`
}

func validAudience(v string) bool {
	return v == "all" || v == "newcomer"
}

func validRecurring(v string) bool {
	return v == "once" || v == "daily"
}

func validConditionKey(v string) bool {
	switch v {
	case "none", "post", "comment", "signin", "profile", "expr":
		return true
	}
	return false
}

// GET /backend-api/admin/coin-tasks (admin:read)
func (h *Handler) ListCoinTasks(c *gin.Context) {
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT task_id, title, description, reward, audience, recurring, condition_key, condition_count, condition_text, active, created_by, created_at, updated_at
		 FROM coin_tasks ORDER BY created_at DESC LIMIT 100`,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var taskID, title, description, audience, recurring, condKey, condText, createdBy string
		var reward, condCount int
		var active bool
		var createdAt, updatedAt int64
		if err := rows.Scan(&taskID, &title, &description, &reward, &audience, &recurring, &condKey, &condCount, &condText, &active, &createdBy, &createdAt, &updatedAt); err == nil {
			items = append(items, gin.H{
				"task_id":         taskID,
				"title":           title,
				"description":     description,
				"reward":          reward,
				"audience":        audience,
				"recurring":       recurring,
				"condition_key":   condKey,
				"condition_count": condCount,
				"condition_text":  condText,
				"active":          active,
				"created_by":      createdBy,
				"created_at":      createdAt,
				"updated_at":      updatedAt,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"tasks": items})
}

// POST /backend-api/admin/coin-tasks (admin:write)
func (h *Handler) CreateCoinTask(c *gin.Context) {
	actorID := auth.UserID(c)
	var req coinTaskReq
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	title := strings.TrimSpace(req.Title)
	description := strings.TrimSpace(req.Description)
	audience := strings.TrimSpace(req.Audience)
	if audience == "" {
		audience = "all"
	}
	recurring := strings.TrimSpace(req.Recurring)
	if recurring == "" {
		recurring = "once"
	}
	condKey := strings.TrimSpace(req.ConditionKey)
	if condKey == "" {
		condKey = "none"
	}
	condCount := req.ConditionCount
	if condCount <= 0 {
		condCount = 1
	}
	condText := strings.TrimSpace(req.ConditionText)
	v := httpx.NewValidator()
	if title == "" || len([]rune(title)) > 60 {
		v.Add("title", "invalid_length", "任务名称需为 1～60 字")
	}
	if len([]rune(description)) > 300 {
		v.Add("description", "too_long", "任务说明最多 300 字")
	}
	if req.Reward <= 0 || req.Reward > 1000 {
		v.Add("reward", "invalid_number", "奖励需为 1～1000 的整数")
	}
	if !validAudience(audience) {
		v.Add("audience", "invalid_enum", "受众只能为 all（全体）或 newcomer（新人）")
	}
	if !validRecurring(recurring) {
		v.Add("recurring", "invalid_enum", "周期只能为 once（一次性）或 daily（每日）")
	}
	if !validConditionKey(condKey) {
		v.Add("condition_key", "invalid_enum", "达成条件类型不合法")
	}
	if condCount > 1000 {
		v.Add("condition_count", "invalid_number", "条件数量需在 1～1000 之间")
	}
	if len([]rune(condText)) > 200 {
		v.Add("condition_text", "too_long", "条件描述最多 200 字")
	}
	// 自定义表达式条件：发布时校验语法，避免坏表达式在领取时才报错。
	if condKey == "expr" {
		if condText == "" {
			v.Add("condition_text", "required", "自定义条件需要填写表达式")
		} else if _, err := coinexpr.Parse(condText); err != nil {
			v.Add("condition_text", "invalid_expression", "表达式语法错误："+err.Error())
		}
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}
	active := true
	if req.Active != nil {
		active = *req.Active
	}
	taskID := id.MustNew(id.Task)
	now := time.Now().Unix()
	_, err := h.Store.DB.ExecContext(c.Request.Context(),
		`INSERT INTO coin_tasks (task_id, title, description, reward, audience, recurring, condition_key, condition_count, condition_text, active, created_by, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		taskID, title, description, req.Reward, audience, recurring, condKey, condCount, condText, active, actorID, now, now,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	h.Store.Audit(c.Request.Context(), actorID, "admin_coin_task_create", taskID)
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"task_id": taskID})
}

// PATCH /backend-api/admin/coin-tasks/:task_id (admin:write)
func (h *Handler) UpdateCoinTask(c *gin.Context) {
	actorID := auth.UserID(c)
	taskID := c.Param("task_id")
	if !id.IsValid(taskID, id.Task) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var req coinTaskReq
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	ctx := c.Request.Context()
	var exists int
	var curCondKey, curCondText string
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT 1, condition_key, condition_text FROM coin_tasks WHERE task_id = ?`, taskID).Scan(&exists, &curCondKey, &curCondText); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	title := strings.TrimSpace(req.Title)
	audience := strings.TrimSpace(req.Audience)
	recurring := strings.TrimSpace(req.Recurring)
	condKey := strings.TrimSpace(req.ConditionKey)
	condText := strings.TrimSpace(req.ConditionText)
	v := httpx.NewValidator()
	if title != "" && len([]rune(title)) > 60 {
		v.Add("title", "invalid_length", "任务名称最多 60 字")
	}
	if req.Reward != 0 && (req.Reward < 0 || req.Reward > 1000) {
		v.Add("reward", "invalid_number", "奖励需为 1～1000 的整数")
	}
	if audience != "" && !validAudience(audience) {
		v.Add("audience", "invalid_enum", "受众只能为 all 或 newcomer")
	}
	if recurring != "" && !validRecurring(recurring) {
		v.Add("recurring", "invalid_enum", "周期只能为 once 或 daily")
	}
	if condKey != "" && !validConditionKey(condKey) {
		v.Add("condition_key", "invalid_enum", "达成条件类型不合法")
	}
	if req.ConditionCount < 0 || req.ConditionCount > 1000 {
		v.Add("condition_count", "invalid_number", "条件数量需在 1～1000 之间")
	}
	if len([]rune(condText)) > 200 {
		v.Add("condition_text", "too_long", "条件描述最多 200 字")
	}
	// 自定义表达式条件：按更新后的最终值校验，避免改成坏表达式。
	finalCondKey := curCondKey
	if condKey != "" {
		finalCondKey = condKey
	}
	finalCondText := curCondText
	if condText != "" {
		finalCondText = condText
	}
	if finalCondKey == "expr" {
		if finalCondText == "" {
			v.Add("condition_text", "required", "自定义条件需要填写表达式")
		} else if _, err := coinexpr.Parse(finalCondText); err != nil {
			v.Add("condition_text", "invalid_expression", "表达式语法错误："+err.Error())
		}
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}
	now := time.Now().Unix()
	_, err := h.Store.DB.ExecContext(ctx,
		`UPDATE coin_tasks SET
			title = COALESCE(NULLIF(?, ''), title),
			description = CASE WHEN ? <> '' THEN ? ELSE description END,
			reward = CASE WHEN ? > 0 THEN ? ELSE reward END,
			audience = COALESCE(NULLIF(?, ''), audience),
			recurring = COALESCE(NULLIF(?, ''), recurring),
			condition_key = COALESCE(NULLIF(?, ''), condition_key),
			condition_count = CASE WHEN ? > 0 THEN ? ELSE condition_count END,
			condition_text = COALESCE(NULLIF(?, ''), condition_text),
			active = COALESCE(?, active),
			updated_at = ?
		 WHERE task_id = ?`,
		title, strings.TrimSpace(req.Description), strings.TrimSpace(req.Description),
		req.Reward, req.Reward, audience, recurring,
		condKey, req.ConditionCount, req.ConditionCount, condText,
		req.Active, now, taskID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	h.Store.Audit(ctx, actorID, "admin_coin_task_update", taskID)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"updated": true})
}
