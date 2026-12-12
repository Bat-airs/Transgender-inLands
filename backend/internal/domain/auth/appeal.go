package authdomain

import (
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
)

func (h *Handler) SubmitAppeal(c *gin.Context) {
	var req struct {
		Message string `json:"message"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	message := strings.TrimSpace(req.Message)
	if message == "" || utf8.RuneCountInString(message) > 2000 {
		v := httpx.NewValidator()
		v.Add("message", "invalid_length", "申诉说明应为 1 至 2000 字")
		httpx.SendValidationErrors(c, v.Errors())
		return
	}
	ctx := c.Request.Context()
	userID := auth.UserID(c)
	res, err := h.Store.DB.ExecContext(ctx, `UPDATE account_suspensions a
		JOIN auth_sessions s ON s.suspension_id = a.suspension_id AND s.user_id = a.active_user_id
		SET a.appeal_status = 'pending', a.appeal_text = ?, a.submitted_at = UNIX_TIMESTAMP()
		WHERE s.session_id = ? AND s.user_id = ? AND s.revoked_at IS NULL
		AND s.expires_at > UNIX_TIMESTAMP() AND a.appeal_status = 'eligible'`, message, auth.SessionID(c), userID)
	if err != nil {
		httpx.SendDetailError(c, 500, "internal_error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.SendDetailError(c, http.StatusConflict, "appeal_closed")
		return
	}
	h.Store.Audit(ctx, userID, "appeal_submitted", userID)
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"appeal_status": "pending"})
}
