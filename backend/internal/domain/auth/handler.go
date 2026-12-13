package authdomain

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/config"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/rbac"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

const (
	sessionMaxAgeSeconds   = 30 * 24 * 60 * 60
	profileRefreshCooldown = 60 // 秒
)

// SessionEventPublisher 用于在会话被反向通道注销或手动踢出时，通过 SSE 实时通知在线客户端。
type SessionEventPublisher interface {
	Publish(ctx context.Context, targetUserIDs []string, event string, payload any)
}

type Handler struct {
	Store         *store.Store
	OIDC          *auth.OIDCClient
	Cfg           *config.Config
	RBAC          *rbac.Service
	SessionEvents SessionEventPublisher
}

type callbackBody struct {
	OIDCCredentials *auth.OIDCCredentials `json:"oidc_credentials,omitempty"`
}

func optString(raw any, maxLen int) *string {
	s, ok := raw.(string)
	if !ok {
		return nil
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	if len(s) > maxLen {
		s = s[:maxLen]
	}
	return &s
}

func normProfileFromClaims(raw any) auth.IDPProfile {
	m, _ := raw.(map[string]any)
	if m == nil {
		return auth.IDPProfile{}
	}
	name := optString(m["name"], 120)
	displayName := optString(m["displayName"], 120)
	if displayName == nil {
		displayName = name
	}
	email := optString(m["email"], 320)
	if email != nil {
		lower := strings.ToLower(*email)
		email = &lower
	}
	avatar := optString(m["avatar"], 2048)
	if avatar != nil {
		u, err := url.Parse(*avatar)
		if err != nil || u.Scheme != "https" {
			avatar = nil
		}
	}
	return auth.IDPProfile{
		Name:        name,
		DisplayName: displayName,
		Email:       email,
		Avatar:      avatar,
	}
}

func nullStrPtr(ns sql.NullString) *string {
	if !ns.Valid || strings.TrimSpace(ns.String) == "" {
		return nil
	}
	v := ns.String
	return &v
}

func strEqPtr(a, b *string) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

// POST /backend-api/auth/callback (svc scope: auth:callback)
func (h *Handler) Callback(c *gin.Context) {
	claims := auth.SvcClaims(c)
	oidcIssuer, _ := claims["oidc_issuer"].(string)
	oidcSubject, _ := claims["oidc_subject"].(string)
	oidcIssuer = strings.TrimRight(strings.TrimSpace(oidcIssuer), "/")
	oidcSubject = strings.TrimSpace(oidcSubject)
	if oidcIssuer != config.MtfAuthIssuer || oidcSubject == "" {
		httpx.SendAuthError(c, http.StatusBadRequest, "invalid_request", "Invalid MTF Auth issuer or subject")
		return
	}
	oidcSid := optString(claims["oidc_sid"], 512)
	deviceLabel := optString(claims["device_label"], 160)
	prof := normProfileFromClaims(claims["profile"])
	claimAdmin, hasAdminClaim := claims["is_admin"].(bool)

	var body callbackBody
	_ = c.ShouldBindJSON(&body)
	var encCreds sql.NullString
	if body.OIDCCredentials != nil && body.OIDCCredentials.AccessToken != "" {
		if enc, err := h.OIDC.EncryptCredentials(body.OIDCCredentials); err == nil && enc != "" {
			encCreds = sql.NullString{String: enc, Valid: true}
		}
	}

	ctx := c.Request.Context()
	now := time.Now().Unix()

	var userID string
	var status string
	var profileVersion int
	var curAdmin bool
	var curName, curDisplay, curEmail, curAvatar sql.NullString
	isNew := false

	tx, err := h.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer tx.Rollback()

	err = tx.QueryRowContext(ctx,
		`SELECT user_id, status, profile_version, is_admin, name, display_name, email, avatar
		 FROM users WHERE oidc_issuer = ? AND oidc_subject = ? FOR UPDATE`,
		oidcIssuer, oidcSubject,
	).Scan(&userID, &status, &profileVersion, &curAdmin, &curName, &curDisplay, &curEmail, &curAvatar)

	isAdmin := curAdmin
	if hasAdminClaim {
		isAdmin = claimAdmin
	}

	if err == sql.ErrNoRows {
		// 检查站点注册开关
		var regOpen string
		_ = tx.QueryRowContext(ctx, `SELECT v FROM site_config WHERE k = 'registration_open'`).Scan(&regOpen)
		if regOpen == "0" {
			httpx.SendDetailError(c, http.StatusForbidden, "registration_closed")
			return
		}
		userID = id.MustNew(id.User)
		profileVersion = 1
		isNew = true
		_, err = tx.ExecContext(ctx,
			`INSERT INTO users (
				user_id, oidc_issuer, oidc_subject, name, display_name, email, avatar,
				profile_version, is_admin, status, bio, intent_json, contacts_json, home_md,
				coin_balance, last_active_at, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'hidden', '', '[]', '[]', '', 10, ?, ?, ?)`,
			userID, oidcIssuer, oidcSubject, prof.Name, prof.DisplayName, prof.Email, prof.Avatar,
			isAdmin, now, now, now,
		)
		if err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		_, err = tx.ExecContext(ctx,
			`INSERT INTO coin_txns (txn_id, user_id, delta, balance_after, reason, created_at) VALUES (?, ?, 10, 10, 'signup_bonus', ?)`,
			id.MustNew(id.Txn), userID, now,
		)
	} else if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	} else {
		if status == "banned" {
			var suspensionID, appealStatus string
			err = tx.QueryRowContext(ctx, `SELECT suspension_id, appeal_status FROM account_suspensions WHERE active_user_id = ?`, userID).Scan(&suspensionID, &appealStatus)
			if err != nil {
				httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
				return
			}
			sid, expires, _, err := createSessionRow(ctx, tx, userID, oidcIssuer, oidcSubject, oidcSid, deviceLabel, sql.NullString{}, &suspensionID)
			if err != nil || tx.Commit() != nil {
				httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
				return
			}
			httpx.NoStore(c)
			c.JSON(http.StatusOK, gin.H{"user": gin.H{"user_id": userID}, "session_id": sid, "expires_at": expires, "appeal_status": appealStatus})
			return
		}
		if status == "deleted" {
			httpx.SendDetailError(c, http.StatusForbidden, "account_deleted")
			return
		}
		changed := !strEqPtr(nullStrPtr(curName), prof.Name) ||
			!strEqPtr(nullStrPtr(curDisplay), prof.DisplayName) ||
			!strEqPtr(nullStrPtr(curEmail), prof.Email) ||
			!strEqPtr(nullStrPtr(curAvatar), prof.Avatar)
		if changed {
			profileVersion++
			_, err = tx.ExecContext(ctx,
				`UPDATE users SET name = ?, display_name = ?, email = ?, avatar = ?, is_admin = ?, profile_version = ?, last_active_at = ?, updated_at = ? WHERE user_id = ?`,
				prof.Name, prof.DisplayName, prof.Email, prof.Avatar, isAdmin, profileVersion, now, now, userID,
			)
		} else if isAdmin != curAdmin {
			_, err = tx.ExecContext(ctx, `UPDATE users SET is_admin = ?, last_active_at = ?, updated_at = ? WHERE user_id = ?`, isAdmin, now, now, userID)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE users SET last_active_at = ? WHERE user_id = ?`, now, userID)
		}
	}

	sessionID, expiresAt, totpRequired, err := createSessionRow(ctx, tx, userID, oidcIssuer, oidcSubject, oidcSid, deviceLabel, encCreds, nil)
	if err != nil || tx.Commit() != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	if isNew {
		h.Store.Audit(ctx, userID, "register", "mtf")
	}
	if h.RBAC != nil {
		_ = h.RBAC.EnsureInitialRoles(ctx, userID, hasAdminClaim, claimAdmin)
	}
	h.finishAuthSession(c, userID, sessionID, expiresAt, isNew, isAdmin, profileVersion, prof, totpRequired)
}

// createSessionRow 写入 auth_sessions 并返回 session_id、过期时间、是否需要两步验证。
// 未开启 2FA 的账号直接把会话标记为已验证；开启的用户会话需要 /auth/totp/verify。
func createSessionRow(
	ctx context.Context, tx *sql.Tx,
	userID, issuer, subject string,
	sid, deviceLabel *string,
	encCreds sql.NullString, suspensionID *string,
) (string, int64, bool, error) {
	now := time.Now().Unix()
	sessionID := id.MustNew(id.Sess)
	expiresAt := now + sessionMaxAgeSeconds

	var totpEnabled bool
	if err := tx.QueryRowContext(ctx,
		`SELECT totp_enabled FROM users WHERE user_id = ?`, userID,
	).Scan(&totpEnabled); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", 0, false, err
	}
	var verifiedAt sql.NullInt64
	if !totpEnabled {
		verifiedAt = sql.NullInt64{Int64: now, Valid: true}
	}

	_, err := tx.ExecContext(ctx,
		`INSERT INTO auth_sessions (
			session_id, user_id, oidc_issuer, oidc_subject, oidc_sid, device_label,
			oidc_credentials_enc, expires_at, created_at, last_seen_at, totp_verified_at, suspension_id
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		sessionID, userID, issuer, subject, sid, deviceLabel,
		encCreds, expiresAt, now, now, verifiedAt, suspensionID,
	)
	if err != nil {
		return "", 0, false, err
	}
	return sessionID, expiresAt, totpEnabled, nil
}

// finishAuthSession 解析实时 RBAC 快照并按统一契约输出登录结果。
func (h *Handler) finishAuthSession(
	c *gin.Context,
	userID, sessionID string,
	expiresAt int64,
	isNew, fallbackAdmin bool,
	profileVersion int,
	prof auth.IDPProfile,
	totpRequired bool,
) {
	var snap *rbac.Snapshot
	if h.RBAC != nil {
		snap, _ = h.RBAC.ResolveUser(c.Request.Context(), userID)
	}
	effAdmin := fallbackAdmin
	effGatePassed := false
	roles := []string{rbac.RolePendingGate}
	perms := []string{}
	if snap != nil {
		effAdmin = snap.IsAdmin
		effGatePassed = snap.GatePassed
		roles = snap.Roles
		perms = snap.Permissions
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"user": gin.H{
			"user_id":     userID,
			"name":        prof.Name,
			"displayName": prof.DisplayName,
			"email":       prof.Email,
			"avatar":      prof.Avatar,
		},
		"session_id":      sessionID,
		"expires_at":      expiresAt,
		"is_new_user":     isNew,
		"is_admin":        effAdmin,
		"gate_passed":     effGatePassed,
		"totp_required":   totpRequired,
		"roles":           roles,
		"permissions":     perms,
		"profile_version": profileVersion,
	})
}

// POST /backend-api/auth/profile/read (svc scope: auth:profile:read)
func (h *Handler) ProfileRead(c *gin.Context) {
	h.readOrRefreshProfile(c, false)
}

// POST /backend-api/auth/userinfo/refresh (svc scope: auth:profile:refresh)
func (h *Handler) UserInfoRefresh(c *gin.Context) {
	h.readOrRefreshProfile(c, true)
}

func (h *Handler) readOrRefreshProfile(c *gin.Context, refresh bool) {
	claims := auth.SvcClaims(c)
	userID, _ := claims["user_id"].(string)
	sessionID, _ := claims["session_id"].(string)
	if !id.IsValid(userID, id.User) || !id.IsValid(sessionID, id.Sess) {
		httpx.SendAuthorizationFailure(c, "invalid_token")
		return
	}

	ctx := c.Request.Context()
	now := time.Now().Unix()

	var revokedAt sql.NullInt64
	var expiresAt, lastRefresh int64
	var credsEnc, suspensionID, appealStatus sql.NullString
	var totpVerifiedAt sql.NullInt64
	var totpEnabled bool
	var status, issuer string
	var profileVersion int
	var isAdmin bool
	var name, displayName, email, avatar sql.NullString

	err := h.Store.DB.QueryRowContext(ctx,
		`SELECT s.revoked_at, s.expires_at, s.last_profile_refresh_at, s.oidc_credentials_enc, s.oidc_issuer,
		        s.suspension_id, a.appeal_status, s.totp_verified_at, u.totp_enabled,
		        u.status, u.profile_version, u.is_admin, u.name, u.display_name, u.email, u.avatar
		 FROM auth_sessions s
		 JOIN users u ON u.user_id = s.user_id
		 LEFT JOIN account_suspensions a ON a.suspension_id = s.suspension_id AND a.active_user_id = u.user_id
		 WHERE s.session_id = ? AND s.user_id = ?`,
		sessionID, userID,
	).Scan(&revokedAt, &expiresAt, &lastRefresh, &credsEnc, &issuer, &suspensionID, &appealStatus, &totpVerifiedAt, &totpEnabled, &status, &profileVersion, &isAdmin, &name, &displayName, &email, &avatar)
	if err != nil || revokedAt.Valid || expiresAt <= now || status == "deleted" ||
		(status == "banned") != suspensionID.Valid || suspensionID.Valid != appealStatus.Valid {
		httpx.SendAuthorizationFailure(c, "token_revoked")
		return
	}

	if suspensionID.Valid {
		if refresh {
			httpx.SendDetailError(c, http.StatusForbidden, "account_banned")
			return
		}
		httpx.NoStore(c)
		c.JSON(http.StatusOK, gin.H{"user_id": userID, "session_id": sessionID, "appeal_status": appealStatus.String})
		return
	}

	prof := auth.IDPProfile{
		Name:        nullStrPtr(name),
		DisplayName: nullStrPtr(displayName),
		Email:       nullStrPtr(email),
		Avatar:      nullStrPtr(avatar),
	}

	retryAfterMs := int64(0)
	if lastRefresh > 0 && now-lastRefresh < profileRefreshCooldown {
		retryAfterMs = (profileRefreshCooldown - (now - lastRefresh)) * 1000
	}

	if refresh {
		if retryAfterMs > 0 {
			httpx.NoStore(c)
			c.JSON(http.StatusTooManyRequests, gin.H{
				"error": gin.H{
					"message": "Please wait before syncing account profile again.",
					"type":    nil,
					"code":    "userinfo_rate_limited",
					"param":   nil,
				},
				"status":         http.StatusTooManyRequests,
				"retry_after_ms": retryAfterMs,
			})
			return
		}
		if !credsEnc.Valid || credsEnc.String == "" {
			httpx.SendAuthError(c, http.StatusConflict, "userinfo_reauth_required", "Please sign in again to refresh IDP profile.")
			return
		}
		creds, err := h.OIDC.DecryptCredentials(credsEnc.String)
		if err != nil {
			httpx.SendAuthError(c, http.StatusConflict, "userinfo_reauth_required", "Stored IDP credentials could not be read.")
			return
		}
		freshProf, freshCreds, err := h.OIDC.RefreshUserInfo(ctx, creds)
		if err != nil {
			httpx.SendAuthError(c, http.StatusBadGateway, "userinfo_unavailable", "Failed to fetch latest profile from MTF Auth.")
			return
		}
		changed := !strEqPtr(prof.Name, freshProf.Name) ||
			!strEqPtr(prof.DisplayName, freshProf.DisplayName) ||
			!strEqPtr(prof.Email, freshProf.Email) ||
			!strEqPtr(prof.Avatar, freshProf.Avatar)
		adminChanged := freshProf.IsAdmin != nil && *freshProf.IsAdmin != isAdmin
		if freshProf.IsAdmin != nil {
			isAdmin = *freshProf.IsAdmin
		}
		if changed || adminChanged {
			if changed {
				profileVersion++
			}
			prof = *freshProf
			_, _ = h.Store.DB.ExecContext(ctx,
				`UPDATE users SET name = ?, display_name = ?, email = ?, avatar = ?, is_admin = ?, profile_version = ?, updated_at = ? WHERE user_id = ?`,
				prof.Name, prof.DisplayName, prof.Email, prof.Avatar, isAdmin, profileVersion, now, userID,
			)
		}
		if freshProf.IsAdmin != nil && h.RBAC != nil {
			_ = h.RBAC.EnsureInitialRoles(ctx, userID, true, *freshProf.IsAdmin)
		}
		if newEnc, err := h.OIDC.EncryptCredentials(freshCreds); err == nil && newEnc != "" {
			_, _ = h.Store.DB.ExecContext(ctx,
				`UPDATE auth_sessions SET oidc_credentials_enc = ?, last_profile_refresh_at = ?, last_seen_at = ? WHERE session_id = ? AND revoked_at IS NULL`,
				newEnc, now, now, sessionID,
			)
		} else {
			_, _ = h.Store.DB.ExecContext(ctx,
				`UPDATE auth_sessions SET last_profile_refresh_at = ?, last_seen_at = ? WHERE session_id = ? AND revoked_at IS NULL`,
				now, now, sessionID,
			)
		}
		retryAfterMs = profileRefreshCooldown * 1000
	} else {
		_, _ = h.Store.DB.ExecContext(ctx, `UPDATE auth_sessions SET last_seen_at = ? WHERE session_id = ? AND revoked_at IS NULL`, now, sessionID)
	}

	var snap *rbac.Snapshot
	if h.RBAC != nil {
		snap, _ = h.RBAC.ResolveUser(ctx, userID)
	}
	effAdmin := isAdmin
	effGatePassed := false
	roles := []string{rbac.RolePendingGate}
	perms := []string{}
	if snap != nil {
		effAdmin = snap.IsAdmin
		effGatePassed = snap.GatePassed
		roles = snap.Roles
		perms = snap.Permissions
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"user_id":         userID,
		"session_id":      sessionID,
		"profile_version": profileVersion,
		"is_admin":        effAdmin,
		"gate_passed":     effGatePassed,
		"totp_enabled":    totpEnabled,
		"totp_verified":   !totpEnabled || totpVerifiedAt.Valid,
		"roles":           roles,
		"permissions":     perms,
		"profile":         prof,
		"retry_after_ms":  retryAfterMs,
	})
}

// GET /backend-api/auth/permissions (user permission: auth:session:manage)
func (h *Handler) GetMyPermissions(c *gin.Context) {
	userID := auth.UserID(c)
	snap := auth.Authz(c)
	if snap == nil && h.RBAC != nil {
		snap, _ = h.RBAC.ResolveUser(c.Request.Context(), userID)
	}
	if snap == nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, snap)
}

// POST /backend-api/auth/sessions/revoke (svc scope: session:revoke)
func (h *Handler) RevokeServiceSession(c *gin.Context) {
	claims := auth.SvcClaims(c)
	userID, _ := claims["user_id"].(string)
	sessionID, _ := claims["session_id"].(string)
	if !id.IsValid(userID, id.User) || !id.IsValid(sessionID, id.Sess) {
		httpx.SendAuthorizationFailure(c, "invalid_token")
		return
	}
	now := time.Now().Unix()
	_, _ = h.Store.DB.ExecContext(c.Request.Context(),
		`UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE session_id = ? AND user_id = ?`,
		now, sessionID, userID,
	)
	h.Store.MarkSessionRevoked(c.Request.Context(), sessionID, 30*24*time.Hour)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"revoked": true})
}

// POST /backend-api/auth/oauth2/end_session (svc scope: auth:oidc:logout)
// 处理由前端 OIDC 反向通道端点校验通过后转发的 Logout Token 会话吊销请求。
func (h *Handler) BackchannelLogout(c *gin.Context) {
	claims := auth.SvcClaims(c)
	issuer, _ := claims["oidc_issuer"].(string)
	subject, _ := claims["oidc_subject"].(string)
	sid, _ := claims["oidc_sid"].(string)
	logoutJTI, _ := claims["logout_jti"].(string)

	issuer = strings.TrimRight(strings.TrimSpace(issuer), "/")
	subject = strings.TrimSpace(subject)
	sid = strings.TrimSpace(sid)
	logoutJTI = strings.TrimSpace(logoutJTI)

	if issuer != config.MtfAuthIssuer || (subject == "" && sid == "") {
		httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", "invalid_request", "", "Invalid MTF Auth issuer or missing subject/sid.")
		return
	}

	ctx := c.Request.Context()
	now := time.Now().Unix()

	if logoutJTI != "" {
		jtiTTL := 24 * time.Hour
		if expVal, ok := claims["logout_exp"].(float64); ok && int64(expVal) > now {
			if delta := time.Duration(int64(expVal)-now+300) * time.Second; delta > jtiTTL {
				jtiTTL = delta
			}
		}
		claimed, err := h.Store.ClaimLogoutTokenJTI(ctx, issuer, logoutJTI, jtiTTL)
		if err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		if !claimed {
			httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", "logout_token_replayed", "logout_token", "This logout token has already been processed.")
			return
		}
	}

	var rows *sql.Rows
	var err error
	switch {
	case sid != "" && subject != "":
		rows, err = h.Store.DB.QueryContext(ctx,
			`SELECT session_id, user_id FROM auth_sessions
			 WHERE oidc_issuer = ? AND oidc_subject = ? AND oidc_sid = ? AND revoked_at IS NULL`,
			issuer, subject, sid,
		)
	case sid != "":
		rows, err = h.Store.DB.QueryContext(ctx,
			`SELECT session_id, user_id FROM auth_sessions
			 WHERE oidc_issuer = ? AND oidc_sid = ? AND revoked_at IS NULL`,
			issuer, sid,
		)
	default:
		rows, err = h.Store.DB.QueryContext(ctx,
			`SELECT session_id, user_id FROM auth_sessions
			 WHERE oidc_issuer = ? AND oidc_subject = ? AND revoked_at IS NULL`,
			issuer, subject,
		)
	}
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	type revokedSession struct {
		sessionID string
		userID    string
	}
	var matched []revokedSession
	byUser := make(map[string][]string)
	for rows.Next() {
		var item revokedSession
		if err := rows.Scan(&item.sessionID, &item.userID); err == nil {
			matched = append(matched, item)
			byUser[item.userID] = append(byUser[item.userID], item.sessionID)
		}
	}
	if err := rows.Err(); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	for _, item := range matched {
		_, _ = h.Store.DB.ExecContext(ctx,
			`UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE session_id = ?`,
			now, item.sessionID,
		)
		h.Store.MarkSessionRevoked(ctx, item.sessionID, 30*24*time.Hour)
	}

	if h.SessionEvents != nil {
		for uid, sids := range byUser {
			h.SessionEvents.Publish(ctx, []string{uid}, "session.revoked", gin.H{
				"session_ids": sids,
				"reason":      "backchannel_logout",
				"revoked_at":  now,
			})
		}
	}

	if len(matched) > 0 {
		actor := "oidc:backchannel"
		target := fmt.Sprintf("sub=%s sid=%s count=%d", subject, sid, len(matched))
		if len(target) > 250 {
			target = target[:250]
		}
		h.Store.Audit(ctx, actor, "oidc_backchannel_logout", target)
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"revoked":       true,
		"revoked_count": len(matched),
	})
}

// GET /backend-api/auth/sessions (user scope: sessions:read)
func (h *Handler) ListSessions(c *gin.Context) {
	userID := auth.UserID(c)
	currentSessionID := auth.SessionID(c)
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT session_id, device_label, created_at, last_seen_at, expires_at
		 FROM auth_sessions
		 WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
		 ORDER BY last_seen_at DESC LIMIT 50`,
		userID, time.Now().Unix(),
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var sid string
		var dev sql.NullString
		var createdAt, lastSeen, exp int64
		if err := rows.Scan(&sid, &dev, &createdAt, &lastSeen, &exp); err == nil {
			items = append(items, gin.H{
				"session_id":   sid,
				"device_label": nullStrPtr(dev),
				"current":      sid == currentSessionID,
				"created_at":   createdAt,
				"last_seen_at": lastSeen,
				"expires_at":   exp,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"sessions": items, "current_session_id": currentSessionID})
}

// DELETE /backend-api/auth/sessions (user scope: sessions:write) - 撤销除当前外的其他会话
func (h *Handler) RevokeOtherSessions(c *gin.Context) {
	userID := auth.UserID(c)
	currentSessionID := auth.SessionID(c)
	ctx := c.Request.Context()
	now := time.Now().Unix()

	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT session_id FROM auth_sessions WHERE user_id = ? AND session_id <> ? AND revoked_at IS NULL`,
		userID, currentSessionID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	var revoked []string
	for rows.Next() {
		var sid string
		if err := rows.Scan(&sid); err == nil {
			revoked = append(revoked, sid)
		}
	}
	for _, sid := range revoked {
		_, _ = h.Store.DB.ExecContext(ctx, `UPDATE auth_sessions SET revoked_at = ? WHERE session_id = ?`, now, sid)
		h.Store.MarkSessionRevoked(ctx, sid, 30*24*time.Hour)
	}
	if h.SessionEvents != nil && len(revoked) > 0 {
		h.SessionEvents.Publish(ctx, []string{userID}, "session.revoked", gin.H{
			"session_ids": revoked,
			"reason":      "session_revoked",
			"revoked_at":  now,
		})
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"revoked_count": len(revoked)})
}

// DELETE /backend-api/auth/sessions/:session_id (user scope: sessions:write)
func (h *Handler) RevokeOneSession(c *gin.Context) {
	userID := auth.UserID(c)
	currentSessionID := auth.SessionID(c)
	targetID := c.Param("session_id")
	if !id.IsValid(targetID, id.Sess) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_session_id")
		return
	}
	if targetID == currentSessionID {
		httpx.SendDetailError(c, http.StatusConflict, "sign_out_required")
		return
	}
	res, err := h.Store.DB.ExecContext(c.Request.Context(),
		`UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE session_id = ? AND user_id = ?`,
		time.Now().Unix(), targetID, userID,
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
	h.Store.MarkSessionRevoked(c.Request.Context(), targetID, 30*24*time.Hour)
	if h.SessionEvents != nil {
		h.SessionEvents.Publish(c.Request.Context(), []string{userID}, "session.revoked", gin.H{
			"session_ids": []string{targetID},
			"reason":      "session_revoked",
			"revoked_at":  time.Now().Unix(),
		})
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"revoked": true, "session_id": targetID})
}
