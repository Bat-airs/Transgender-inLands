package admin

import (
	"context"
	"database/sql"
	"errors"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
)

var errSuspensionChanged = errors.New("suspension changed")

// 调用方已锁定 users 行，登录、封禁和解除暂停按同一顺序串行执行。
func changeSuspension(ctx context.Context, tx *sql.Tx, actor, target, current, next, suspensionID, decision string, now int64) (string, string, error) {
	if current != "banned" {
		if decision != "" {
			return "", "", errSuspensionChanged
		}
		if next != "banned" {
			return next, "admin_user_patch", nil
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO account_suspensions
            (suspension_id, user_id, previous_status, started_at) VALUES (?, ?, ?, ?)`,
			id.MustNew(id.Susp), target, current, now)
		return next, "account_banned", err
	}

	var activeID, previous, state string
	err := tx.QueryRowContext(ctx, `SELECT suspension_id, previous_status, appeal_status
        FROM account_suspensions WHERE active_user_id = ? FOR UPDATE`, target).Scan(&activeID, &previous, &state)
	if err != nil {
		return "", "", err
	}
	if decision != "" {
		if suspensionID != activeID || state != "pending" {
			return "", "", errSuspensionChanged
		}
		_, err = tx.ExecContext(ctx, `UPDATE account_suspensions SET appeal_status = ?, decided_by = ?, decided_at = ?,
            ended_at = IF(? = 'approved', ?, NULL) WHERE suspension_id = ?`, decision, actor, now, decision, now, activeID)
		if decision == "approved" {
			return previous, "appeal_approved", err
		}
		return "banned", "appeal_rejected", err
	}
	// 重复封禁不能重置申诉次数，待审申诉必须明确作出决定。
	if next == "banned" || state == "pending" {
		return "", "", errSuspensionChanged
	}
	_, err = tx.ExecContext(ctx, `UPDATE account_suspensions SET ended_at = ? WHERE suspension_id = ?`, now, activeID)
	if next == "hidden" {
		previous = "hidden"
	}
	return previous, "account_unbanned", err
}

func revokeSessions(ctx context.Context, tx *sql.Tx, userID string, now int64) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT session_id FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL FOR UPDATE`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var sid string
		if err := rows.Scan(&sid); err != nil {
			return nil, err
		}
		ids = append(ids, sid)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	_, err = tx.ExecContext(ctx, `UPDATE auth_sessions SET revoked_at = ?, oidc_credentials_enc = NULL
        WHERE user_id = ? AND revoked_at IS NULL`, now, userID)
	return ids, err
}

func (h *Handler) publishSessionRevocations(ctx context.Context, userID string, ids []string, reason string) {
	for _, sid := range ids {
		h.Store.MarkSessionRevoked(ctx, sid, 0)
	}
	payload := gin.H{"session_ids": ids, "reason": reason}
	if h.Notif != nil {
		h.Notif.Hub.Publish(ctx, []string{userID}, "session.revoked", payload)
	}
	if h.ChatHub != nil {
		h.ChatHub.Publish(ctx, []string{userID}, "session.revoked", payload)
	}
}
