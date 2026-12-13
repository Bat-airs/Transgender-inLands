package community

import (
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/ratelimit"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
)

func dmPairKey(a, b string) string {
	if a < b {
		return a + ":" + b
	}
	return b + ":" + a
}

// POST /backend-api/chat/conversations (user scope: chat:write)
// 幂等创建或复用与目标用户的 1v1 私信会话
func (h *Handler) CreateOrGetDMConversation(c *gin.Context) {
	userID := auth.UserID(c)
	var req struct {
		TargetUserID string `json:"target_user_id"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}

	targetID := strings.TrimSpace(req.TargetUserID)
	v := httpx.NewValidator()
	if !id.IsValid(targetID, id.User) {
		v.Add("target_user_id", "invalid_id", "target_user_id 必须是合法的 user_ 标识符")
	} else if targetID == userID {
		v.Add("target_user_id", "invalid_target", "不能和自己发起私聊")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	ctx := c.Request.Context()
	var targetStatus string
	var dname, uname, avatar sql.NullString
	err := h.Store.DB.QueryRowContext(ctx,
		`SELECT status, display_name, name, avatar FROM users WHERE user_id = ?`,
		targetID,
	).Scan(&targetStatus, &dname, &uname, &avatar)
	if err != nil || targetStatus == "deleted" || targetStatus == "banned" {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	// 检查双向拉黑
	var blocked int
	_ = h.Store.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM blocks WHERE (blocker_user_id = ? AND target_user_id = ?) OR (blocker_user_id = ? AND target_user_id = ?)`,
		userID, targetID, targetID, userID,
	).Scan(&blocked)
	if blocked > 0 {
		httpx.SendDetailError(c, http.StatusForbidden, "无法向对方发起私聊")
		return
	}

	peerName := nsPtr(dname)
	if peerName == nil {
		peerName = nsPtr(uname)
	}
	peerObj := gin.H{
		"user_id":      targetID,
		"display_name": peerName,
		"avatar":       nsPtr(avatar),
	}

	pairKey := dmPairKey(userID, targetID)
	var existingConvID string
	err = h.Store.DB.QueryRowContext(ctx,
		`SELECT conv_id FROM conversations WHERE dm_pair_key = ?`,
		pairKey,
	).Scan(&existingConvID)
	if err == nil && existingConvID != "" {
		// 确保双方都在成员表里
		now := time.Now().Unix()
		_, _ = h.Store.DB.ExecContext(ctx,
			`INSERT IGNORE INTO chat_members (conv_id, user_id, role, last_read_at, joined_at) VALUES (?, ?, 'member', ?, ?), (?, ?, 'member', 0, ?)`,
			existingConvID, userID, now, now, existingConvID, targetID, now,
		)
		httpx.NoStore(c)
		c.JSON(http.StatusOK, gin.H{
			"conv_id": existingConvID,
			"kind":    "dm",
			"peer":    peerObj,
			"created": false,
		})
		return
	}

	tx, err := h.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer tx.Rollback()

	convID := id.MustNew(id.Conv)
	now := time.Now().Unix()
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO conversations (conv_id, kind, title, owner_user_id, dm_pair_key, created_at, updated_at)
		 VALUES (?, 'dm', '', NULL, ?, ?, ?)`,
		convID, pairKey, now, now,
	); err != nil {
		// 并发竞态时回查已创建的会话
		var raceID string
		if qerr := h.Store.DB.QueryRowContext(ctx, `SELECT conv_id FROM conversations WHERE dm_pair_key = ?`, pairKey).Scan(&raceID); qerr == nil && raceID != "" {
			httpx.NoStore(c)
			c.JSON(http.StatusOK, gin.H{
				"conv_id": raceID,
				"kind":    "dm",
				"peer":    peerObj,
				"created": false,
			})
			return
		}
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO chat_members (conv_id, user_id, role, last_read_at, joined_at)
		 VALUES (?, ?, 'member', ?, ?), (?, ?, 'member', 0, ?)`,
		convID, userID, now, now, convID, targetID, now,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	if err := tx.Commit(); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	h.Hub.Publish(ctx, []string{userID, targetID}, "conversation.created", gin.H{
		"conv_id":        convID,
		"kind":           "dm",
		"sender_user_id": userID,
		"updated_at":     now,
	})

	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"conv_id": convID,
		"kind":    "dm",
		"peer":    peerObj,
		"created": true,
	})
}

// GET /backend-api/chat/conversations (user scope: chat:read)
func (h *Handler) ListConversations(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT c.conv_id, c.kind, c.title, c.updated_at, m.role,
		        p.user_id, p.display_name, p.name, p.avatar,
		        lm.body, lm.created_at
		 FROM chat_members m
		 JOIN conversations c ON c.conv_id = m.conv_id
		 LEFT JOIN chat_members pm ON pm.conv_id = c.conv_id AND pm.user_id <> m.user_id AND c.kind = 'dm'
		 LEFT JOIN users p ON p.user_id = pm.user_id
		 LEFT JOIN chat_messages lm ON lm.msg_id = (
		   SELECT cm.msg_id FROM chat_messages cm
		   WHERE cm.conv_id = c.conv_id AND cm.recalled = 0
		   ORDER BY cm.created_at DESC, cm.msg_id DESC LIMIT 1
		 )
		 WHERE m.user_id = ?
		 ORDER BY c.updated_at DESC LIMIT 50`,
		userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var cid, kind, title, role string
		var updatedAt int64
		var peerUID, peerDname, peerUname, peerAvatar, lastBody sql.NullString
		var lastAt sql.NullInt64
		if err := rows.Scan(&cid, &kind, &title, &updatedAt, &role, &peerUID, &peerDname, &peerUname, &peerAvatar, &lastBody, &lastAt); err == nil {
			var peer any = nil
			if kind == "dm" && peerUID.Valid {
				pn := nsPtr(peerDname)
				if pn == nil {
					pn = nsPtr(peerUname)
				}
				peer = gin.H{
					"user_id":      peerUID.String,
					"display_name": pn,
					"avatar":       nsPtr(peerAvatar),
				}
			}
			var lastMsg any = nil
			if lastBody.Valid && lastAt.Valid {
				lastMsg = gin.H{
					"body":       lastBody.String,
					"created_at": lastAt.Int64,
				}
			}
			items = append(items, gin.H{
				"conv_id":      cid,
				"kind":         kind,
				"title":        title,
				"role":         role,
				"updated_at":   updatedAt,
				"peer":         peer,
				"last_message": lastMsg,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"conversations": items})
}

// GET /backend-api/chat/conversations/:conv_id/messages (user scope: chat:read)
func (h *Handler) ListMessages(c *gin.Context) {
	userID := auth.UserID(c)
	convID := c.Param("conv_id")
	if !id.IsValid(convID, id.Conv) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	ctx := c.Request.Context()
	var exists int
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT 1 FROM chat_members WHERE conv_id = ? AND user_id = ?`, convID, userID,
	).Scan(&exists); err != nil {
		httpx.SendDetailError(c, http.StatusForbidden, "forbidden")
		return
	}

	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT m.msg_id, m.sender_user_id, m.body, m.created_at, u.display_name, u.name, u.avatar
		 FROM chat_messages m
		 JOIN users u ON u.user_id = m.sender_user_id
		 WHERE m.conv_id = ? AND m.recalled = 0
		 ORDER BY m.created_at ASC, m.msg_id ASC
		 LIMIT 200`,
		convID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	msgs := make([]gin.H, 0)
	for rows.Next() {
		var mid, senderUID, body string
		var createdAt int64
		var dname, uname, avatar sql.NullString
		if err := rows.Scan(&mid, &senderUID, &body, &createdAt, &dname, &uname, &avatar); err == nil {
			sname := nsPtr(dname)
			if sname == nil {
				sname = nsPtr(uname)
			}
			msgs = append(msgs, gin.H{
				"msg_id":         mid,
				"conv_id":        convID,
				"sender_user_id": senderUID,
				"sender_name":    sname,
				"sender_avatar":  nsPtr(avatar),
				"body":           body,
				"created_at":     createdAt,
				"is_mine":        senderUID == userID,
			})
		}
	}

	_, _ = h.Store.DB.ExecContext(ctx,
		`UPDATE chat_members SET last_read_at = ? WHERE conv_id = ? AND user_id = ?`,
		time.Now().Unix(), convID, userID,
	)

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"conv_id": convID, "messages": msgs})
}

// POST /backend-api/chat/conversations/:conv_id/messages (user scope: chat:write)
func (h *Handler) SendMessage(c *gin.Context) {
	userID := auth.UserID(c)
	convID := c.Param("conv_id")
	if !id.IsValid(convID, id.Conv) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	ctx := c.Request.Context()
	// 防刷屏：同一用户 1 分钟最多 30 条
	if r := ratelimit.Allow(ctx, h.Store.Redis, h.Store.RedisPrefix,
		"chatmsg:"+userID, 30, time.Minute); !r.Allowed {
		httpx.SendRateLimited(c, r.RetryAfter, "发得太快了，等一秒再发。")
		return
	}
	var exists int
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT 1 FROM chat_members WHERE conv_id = ? AND user_id = ?`, convID, userID,
	).Scan(&exists); err != nil {
		httpx.SendDetailError(c, http.StatusForbidden, "forbidden")
		return
	}

	var req struct {
		Body string `json:"body"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	trimmed := strings.TrimSpace(req.Body)
	v := httpx.NewValidator()
	if trimmed == "" {
		v.Add("body", "required", "消息内容不能为空")
	} else if len([]rune(trimmed)) > 2000 {
		v.Add("body", "too_long", "单条消息最多 2000 字")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	msgID := id.MustNew(id.Msg)
	now := time.Now().Unix()
	if _, err := h.Store.DB.ExecContext(ctx,
		`INSERT INTO chat_messages (msg_id, conv_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?)`,
		msgID, convID, userID, trimmed, now,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE conversations SET updated_at = ? WHERE conv_id = ?`, now, convID)
	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE chat_members SET last_read_at = ? WHERE conv_id = ? AND user_id = ?`, now, convID, userID)

	var dname, uname, avatar sql.NullString
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT display_name, name, avatar FROM users WHERE user_id = ?`, userID).Scan(&dname, &uname, &avatar)
	sname := nsPtr(dname)
	if sname == nil {
		sname = nsPtr(uname)
	}

	// 广播给该会话所有成员（含发送者其他标签页）
	memberRows, merr := h.Store.DB.QueryContext(ctx, `SELECT user_id FROM chat_members WHERE conv_id = ?`, convID)
	if merr == nil {
		memberIDs := make([]string, 0, 4)
		for memberRows.Next() {
			var mid string
			if err := memberRows.Scan(&mid); err == nil {
				memberIDs = append(memberIDs, mid)
			}
		}
		memberRows.Close()
		h.Hub.Publish(ctx, memberIDs, "message.created", gin.H{
			"msg_id":         msgID,
			"conv_id":        convID,
			"sender_user_id": userID,
			"sender_name":    sname,
			"sender_avatar":  nsPtr(avatar),
			"body":           trimmed,
			"created_at":     now,
		})
	}

	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"msg_id":         msgID,
		"conv_id":        convID,
		"sender_user_id": userID,
		"sender_name":    sname,
		"sender_avatar":  nsPtr(avatar),
		"body":           trimmed,
		"created_at":     now,
		"is_mine":        true,
	})
}

