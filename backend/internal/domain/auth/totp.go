package authdomain

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/totp"
)

// App 两步验证（TOTP）：
//   - 开启：GET 状态 → POST setup（拿 secret/otpauth）→ 用户扫码 → POST enable（6 位码确认）
//   - 登录：会话创建后若用户已开启 2FA，会话标记为「未验证」，除 verify/status 外全部接口 403 totp_required
//   - 关闭：POST disable（需要当前 6 位码或恢复码）
const (
	totpIssuer          = "MTF群岛"
	totpAttemptLimit    = 10
	totpAttemptWindow   = 10 * time.Minute
	totpCodeWrongCode   = "totp_code_invalid"
	totpRequiredCode    = "totp_required"
	totpSetupMissing    = "totp_setup_required"
	totpAlreadyEnabled  = "totp_already_enabled"
	totpNotEnabledCode  = "totp_not_enabled"
	totpRateLimitedCode = "totp_rate_limited"
)

type totpCodeBody struct {
	Code string `json:"code"`
}

func (h *Handler) totpSalt() string {
	if h.Cfg != nil && h.Cfg.AuthSecret != "" {
		return h.Cfg.AuthSecret
	}
	return "inlands-totp"
}

// totpSecretBox 用 AUTH_SECRET 派生的密钥加密落库的 TOTP 密钥（库泄漏不等于 2FA 失效）。
func (h *Handler) totpSecretBox() (*auth.SecretBox, error) {
	secret := "inlands-totp-fallback"
	if h.Cfg != nil && strings.TrimSpace(h.Cfg.AuthSecret) != "" {
		secret = h.Cfg.AuthSecret
	}
	return auth.NewSecretBox(secret, "transgender-inlands:totp-secret:v1")
}

// sealTotpSecret 加密后落库；加密不可用时退回明文（不阻塞开启流程）。
func (h *Handler) sealTotpSecret(secret string) string {
	box, err := h.totpSecretBox()
	if err != nil {
		return secret
	}
	sealed, err := box.Seal(secret)
	if err != nil {
		return secret
	}
	return sealed
}

// openTotpSecret 解密；历史明文（无版本前缀）原样返回。
func (h *Handler) openTotpSecret(stored string) string {
	box, err := h.totpSecretBox()
	if err != nil {
		return stored
	}
	plain, err := box.Open(stored)
	if err != nil {
		return stored
	}
	return plain
}

// accountLabel 作为 otpauth 里的账号名：优先邮箱，其次昵称/ID。
func (h *Handler) accountLabel(ctx *gin.Context, userID string) string {
	var email, name, display sql.NullString
	_ = h.Store.DB.QueryRowContext(ctx.Request.Context(),
		`SELECT email, name, display_name FROM users WHERE user_id = ?`, userID,
	).Scan(&email, &name, &display)
	if email.Valid && strings.TrimSpace(email.String) != "" {
		return strings.TrimSpace(email.String)
	}
	if display.Valid && strings.TrimSpace(display.String) != "" {
		return strings.TrimSpace(display.String)
	}
	if name.Valid && strings.TrimSpace(name.String) != "" {
		return strings.TrimSpace(name.String)
	}
	return userID
}

func (h *Handler) sessionTotpVerified(ctx *gin.Context, sessionID string) bool {
	if sessionID == "" {
		return true
	}
	var verified sql.NullInt64
	err := h.Store.DB.QueryRowContext(ctx.Request.Context(),
		`SELECT totp_verified_at FROM auth_sessions WHERE session_id = ?`, sessionID,
	).Scan(&verified)
	return err == nil && verified.Valid
}

func (h *Handler) markSessionTotpVerified(ctx *gin.Context, userID, sessionID string) {
	_, _ = h.Store.DB.ExecContext(ctx.Request.Context(),
		`UPDATE auth_sessions SET totp_verified_at = ?, last_seen_at = ? WHERE session_id = ? AND user_id = ?`,
		time.Now().Unix(), time.Now().Unix(), sessionID, userID,
	)
}

// GET /backend-api/auth/totp/status (user permission: auth:session:manage)
func (h *Handler) TotpStatus(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()

	var secret sql.NullString
	var enabled bool
	var confirmed sql.NullInt64
	err := h.Store.DB.QueryRowContext(ctx,
		`SELECT totp_secret, totp_enabled, totp_confirmed_at FROM users WHERE user_id = ?`, userID,
	).Scan(&secret, &enabled, &confirmed)
	if err != nil {
		if err == sql.ErrNoRows {
			httpx.SendDetailError(c, http.StatusNotFound, "not_found")
			return
		}
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	var recoveryLeft int
	_ = h.Store.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM user_totp_recovery WHERE user_id = ? AND used_at IS NULL`, userID,
	).Scan(&recoveryLeft)

	httpx.NoStore(c)
	out := gin.H{
		"enabled":             enabled,
		"pending_setup":       secret.Valid && strings.TrimSpace(secret.String) != "" && !enabled,
		"recovery_codes_left": recoveryLeft,
		"session_verified":    h.sessionTotpVerified(c, auth.SessionID(c)),
	}
	if confirmed.Valid {
		out["confirmed_at"] = confirmed.Int64
	}
	c.JSON(http.StatusOK, out)
}

// POST /backend-api/auth/totp/setup (user permission: auth:session:manage)
// 生成新密钥并暂存（未启用）。重复调用会作废旧密钥，重新出码。
func (h *Handler) TotpSetup(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()

	var enabled bool
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT totp_enabled FROM users WHERE user_id = ?`, userID,
	).Scan(&enabled); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if enabled {
		httpx.SendDetailError(c, http.StatusConflict, totpAlreadyEnabled)
		return
	}

	secret, err := totp.NewSecret()
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if _, err := h.Store.DB.ExecContext(ctx,
		`UPDATE users SET totp_secret = ?, totp_enabled = 0, totp_confirmed_at = NULL, updated_at = ? WHERE user_id = ?`,
		h.sealTotpSecret(secret), time.Now().Unix(), userID,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	account := h.accountLabel(c, userID)
	h.Store.Audit(ctx, userID, "totp_setup", "")
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"secret":       secret,
		"otpauth_url":  totp.URI(secret, account, totpIssuer),
		"issuer":       totpIssuer,
		"account":      account,
		"digits":       totp.Digits,
		"period":       int(totp.Step / time.Second),
		"algorithm":    "SHA1",
		"pending":      true,
	})
}

// POST /backend-api/auth/totp/enable (user permission: auth:session:manage)
// 校验 6 位码后正式开启，返回一次性恢复码（只此一次可见）。
func (h *Handler) TotpEnable(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()

	var body totpCodeBody
	if err := c.ShouldBindJSON(&body); err != nil {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	code := strings.TrimSpace(body.Code)

	var secret sql.NullString
	var enabled bool
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT totp_secret, totp_enabled FROM users WHERE user_id = ?`, userID,
	).Scan(&secret, &enabled); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if enabled {
		httpx.SendDetailError(c, http.StatusConflict, totpAlreadyEnabled)
		return
	}
	if !secret.Valid || strings.TrimSpace(secret.String) == "" {
		httpx.SendDetailError(c, http.StatusBadRequest, totpSetupMissing)
		return
	}
	if !h.consumeTotpAttempt(c, "enable:"+userID) {
		return
	}
	if !totp.Verify(h.openTotpSecret(secret.String), code, time.Now()) {
		httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", totpCodeWrongCode, "code", "验证码不正确，请重新输入。")
		return
	}
	// 历史明文密钥：确认开启时顺手转成密文。
	if !auth.IsSealed(secret.String) {
		_, _ = h.Store.DB.ExecContext(ctx,
			`UPDATE users SET totp_secret = ?, updated_at = ? WHERE user_id = ?`,
			h.sealTotpSecret(h.openTotpSecret(secret.String)), time.Now().Unix(), userID,
		)
	}

	now := time.Now().Unix()
	if _, err := h.Store.DB.ExecContext(ctx,
		`UPDATE users SET totp_enabled = 1, totp_confirmed_at = ?, updated_at = ? WHERE user_id = ?`,
		now, now, userID,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	// 重新生成恢复码：旧的作废。
	_, _ = h.Store.DB.ExecContext(ctx, `DELETE FROM user_totp_recovery WHERE user_id = ?`, userID)
	plain, hashes, err := totp.NewRecoveryCodes(totp.RecoveryCodeCount, h.totpSalt())
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	for _, hash := range hashes {
		_, _ = h.Store.DB.ExecContext(ctx,
			`INSERT INTO user_totp_recovery (code_id, user_id, code_hash, used_at, created_at) VALUES (?, ?, ?, NULL, ?)`,
			id.MustNew(id.Rcv), userID, hash, now,
		)
	}

	// 当前会话本身就是本人操作，直接视为已验证。
	h.markSessionTotpVerified(c, userID, auth.SessionID(c))
	h.Store.Audit(ctx, userID, "totp_enabled", "")
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"enabled":        true,
		"recovery_codes": plain,
	})
}

// POST /backend-api/auth/totp/verify (user permission: auth:session:manage)
// 登录后的第二因子校验：把当前会话标记为已验证。支持恢复码。
func (h *Handler) TotpVerify(c *gin.Context) {
	userID := auth.UserID(c)
	sessionID := auth.SessionID(c)
	ctx := c.Request.Context()

	var body totpCodeBody
	if err := c.ShouldBindJSON(&body); err != nil {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	code := strings.TrimSpace(body.Code)

	var secret sql.NullString
	var enabled bool
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT totp_secret, totp_enabled FROM users WHERE user_id = ?`, userID,
	).Scan(&secret, &enabled); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if !enabled {
		// 没开启两步验证：把会话标记为已验证，避免历史会话卡在闸门上。
		h.markSessionTotpVerified(c, userID, sessionID)
		httpx.NoStore(c)
		c.JSON(http.StatusOK, gin.H{"verified": true, "enabled": false})
		return
	}

	if !h.consumeTotpAttempt(c, "verify:"+sessionID) {
		return
	}

	verifiedBy := ""
	if secret.Valid && totp.Verify(h.openTotpSecret(secret.String), code, time.Now()) {
		verifiedBy = "totp"
	} else if h.consumeRecoveryCode(ctx, userID, code) {
		verifiedBy = "recovery"
	}
	if verifiedBy == "" {
		httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", totpCodeWrongCode, "code", "验证码不正确，请重新输入。")
		return
	}

	h.markSessionTotpVerified(c, userID, sessionID)
	h.resetTotpAttempt(c, "verify:"+sessionID)
	h.Store.Audit(ctx, userID, "totp_verified", verifiedBy)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"verified": true, "enabled": true, "method": verifiedBy})
}

// POST /backend-api/auth/totp/disable (user permission: auth:session:manage)
// 关闭两步验证，需要当前 TOTP 码或一枚未使用的恢复码。
func (h *Handler) TotpDisable(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()

	var body totpCodeBody
	if err := c.ShouldBindJSON(&body); err != nil {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	code := strings.TrimSpace(body.Code)

	var secret sql.NullString
	var enabled bool
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT totp_secret, totp_enabled FROM users WHERE user_id = ?`, userID,
	).Scan(&secret, &enabled); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if !enabled {
		httpx.SendDetailError(c, http.StatusBadRequest, totpNotEnabledCode)
		return
	}
	if !h.consumeTotpAttempt(c, "disable:"+userID) {
		return
	}
	if !(secret.Valid && totp.Verify(h.openTotpSecret(secret.String), code, time.Now())) && !h.consumeRecoveryCode(ctx, userID, code) {
		httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", totpCodeWrongCode, "code", "验证码不正确，请重新输入。")
		return
	}

	now := time.Now().Unix()
	if _, err := h.Store.DB.ExecContext(ctx,
		`UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_confirmed_at = NULL, updated_at = ? WHERE user_id = ?`,
		now, userID,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	_, _ = h.Store.DB.ExecContext(ctx, `DELETE FROM user_totp_recovery WHERE user_id = ?`, userID)
	_, _ = h.Store.DB.ExecContext(ctx,
		`UPDATE auth_sessions SET totp_verified_at = ? WHERE user_id = ? AND totp_verified_at IS NULL`,
		now, userID,
	)
	h.Store.Audit(ctx, userID, "totp_disabled", "")
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"enabled": false})
}

// consumeRecoveryCode 命中未使用的恢复码则标记已用。
func (h *Handler) consumeRecoveryCode(ctx context.Context, userID, code string) bool {
	normalized := strings.TrimSpace(code)
	if normalized == "" {
		return false
	}
	hash := totp.HashRecoveryCode(normalized, h.totpSalt())
	var codeID string
	err := h.Store.DB.QueryRowContext(ctx,
		`SELECT code_id FROM user_totp_recovery WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1`,
		userID, hash,
	).Scan(&codeID)
	if err != nil {
		return false
	}
	res, err := h.Store.DB.ExecContext(ctx,
		`UPDATE user_totp_recovery SET used_at = ? WHERE code_id = ? AND used_at IS NULL`,
		time.Now().Unix(), codeID,
	)
	if err != nil {
		return false
	}
	affected, _ := res.RowsAffected()
	return affected == 1
}

// resetTotpAttempt 验证成功后清空该主体的尝试计数。
func (h *Handler) resetTotpAttempt(c *gin.Context, subject string) {
	if h.Store.Redis == nil {
		return
	}
	_, _ = h.Store.Redis.Del(c.Request.Context(), h.Store.RedisPrefix+"totp:rl:"+subject).Result()
}

// consumeTotpAttempt 简单的 Redis 限流：同一会话/用户 10 分钟内最多 10 次尝试。
func (h *Handler) consumeTotpAttempt(c *gin.Context, subject string) bool {
	if h.Store.Redis == nil {
		return true
	}
	key := h.Store.RedisPrefix + "totp:rl:" + subject
	n, err := h.Store.Redis.Incr(c.Request.Context(), key).Result()
	if err == nil && n == 1 {
		h.Store.Redis.Expire(c.Request.Context(), key, totpAttemptWindow)
	}
	if err == nil && n > totpAttemptLimit {
		ttl, _ := h.Store.Redis.TTL(c.Request.Context(), key).Result()
		retry := ttl.Milliseconds()
		if retry < 0 {
			retry = 0
		}
		httpx.NoStore(c)
		c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
			"error": gin.H{
				"message": "尝试次数过多，请稍后再试。",
				"type":    "rate_limit_error",
				"param":   nil,
				"code":    totpRateLimitedCode,
			},
			"status":         http.StatusTooManyRequests,
			"retry_after_ms": retry,
		})
		return false
	}
	return true
}
