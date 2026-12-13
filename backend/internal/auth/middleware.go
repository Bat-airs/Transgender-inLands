package auth

import (
	"bytes"
	"database/sql"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/rbac"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

const (
	CtxUserID    = "auth_user_id"
	CtxSessionID = "auth_session_id"
	CtxSvcClaims = "auth_svc_claims"
	CtxAuthz     = "auth_rbac_snapshot"
)

type Middleware struct {
	Verifier *TokenVerifier
	Store    *store.Store
	RBAC     *rbac.Service
}

func (m *Middleware) RequireServiceScope(scope string) gin.HandlerFunc {
	return func(c *gin.Context) {
		vt, reason := m.Verifier.Verify(c.GetHeader("Authorization"), scope, id.Svc)
		if reason != "" {
			httpx.SendAuthorizationFailure(c, reason)
			return
		}
		if expectedHash, ok := vt.Claims["body_sha256"].(string); ok && expectedHash != "" {
			bodyBytes, err := io.ReadAll(io.LimitReader(c.Request.Body, 2<<20))
			if err != nil {
				httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
				return
			}
			c.Request.Body = io.NopCloser(bytes.NewReader(bodyBytes))
			if !strings.EqualFold(SHA256Hex(bodyBytes), expectedHash) {
				httpx.SendAuthorizationFailure(c, "invalid_token")
				return
			}
		}
		c.Set(CtxSvcClaims, vt.Claims)
		c.Next()
	}
}

// totpPendingAllowed 是「两步验证未完成」时仍可访问的接口白名单。
var totpPendingAllowed = map[string]struct{}{
	"/backend-api/auth/totp/status": {},
	"/backend-api/auth/totp/verify": {},
	"/backend-api/auth/permissions": {},
	"/backend-api/auth/sessions":    {},
}

// userSession 校验 JWT + 会话状态（吊销/过期/封禁/申诉）与两步验证闸门。
func (m *Middleware) userSession(c *gin.Context, scope string) (*VerifiedToken, string) {
	vt, reason := m.Verifier.Verify(c.GetHeader("Authorization"), scope, id.User)
	if reason != "" {
		return nil, reason
	}
	if m.Store.IsSessionRevokedCached(c.Request.Context(), vt.SessionID) {
		return nil, "token_revoked"
	}
	var revokedAt sql.NullInt64
	var expiresAt int64
	var totpVerifiedAt sql.NullInt64
	var totpEnabled bool
	var status string
	var suspended bool
	err := m.Store.DB.QueryRowContext(c.Request.Context(),
		`SELECT s.revoked_at, s.expires_at, s.totp_verified_at, u.totp_enabled, u.status,
		        s.suspension_id IS NOT NULL
		 FROM auth_sessions s
		 JOIN users u ON u.user_id = s.user_id
		 WHERE s.session_id = ? AND s.user_id = ?`,
		vt.SessionID, vt.Subject,
	).Scan(&revokedAt, &expiresAt, &totpVerifiedAt, &totpEnabled, &status, &suspended)
	if err != nil || revokedAt.Valid || expiresAt <= time.Now().Unix() {
		return nil, "token_revoked"
	}
	if suspended && status == "banned" && scope == "appeals:write" {
		return vt, ""
	}
	if status == "banned" || status == "deleted" {
		return nil, "account_" + status
	}
	if suspended || scope == "appeals:write" {
		return nil, "token_revoked"
	}
	if totpEnabled && !totpVerifiedAt.Valid {
		if _, allowed := totpPendingAllowed[c.FullPath()]; !allowed {
			c.Header("X-Required-Action", "totp")
			return nil, "totp_required"
		}
	}
	return vt, ""
}

func (m *Middleware) verifyActiveUserSession(c *gin.Context, scope string) (userID, sessionID string, ok bool) {
	vt, reason := m.userSession(c, scope)
	if reason != "" {
		switch reason {
		case "account_banned", "account_deleted":
			httpx.SendDetailError(c, http.StatusForbidden, reason)
		case "totp_required":
			httpx.SendDetailError(c, http.StatusForbidden, "totp_required")
		default:
			httpx.SendAuthorizationFailure(c, reason)
		}
		return "", "", false
	}
	return vt.Subject, vt.SessionID, true
}

func (m *Middleware) RequireUserScope(scope string) gin.HandlerFunc {
	return func(c *gin.Context) {
		uid, sid, ok := m.verifyActiveUserSession(c, scope)
		if !ok {
			return
		}
		if scope != "appeals:write" && m.RBAC != nil {
			if snap, err := m.RBAC.ResolveUser(c.Request.Context(), uid); err == nil {
				c.Set(CtxAuthz, snap)
			}
		}
		c.Set(CtxUserID, uid)
		c.Set(CtxSessionID, sid)
		c.Next()
	}
}

// RequirePermission 双层防线：同时校验 JWT Scope 与实时 RBAC 权限点。
// 若缺失的权限属于门禁保护能力且用户尚未通过门禁，返回 403 gate_required + X-Required-Action: gate。
func (m *Middleware) RequirePermission(scope, permCode string) gin.HandlerFunc {
	return func(c *gin.Context) {
		uid, sid, ok := m.verifyActiveUserSession(c, scope)
		if !ok {
			return
		}
		if m.RBAC == nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		snap, err := m.RBAC.ResolveUser(c.Request.Context(), uid)
		if err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		if !snap.HasPermission(permCode) {
			if rbac.IsGatePermission(permCode) && !snap.GatePassed {
				c.Header("X-Required-Action", "gate")
				httpx.SendDetailError(c, http.StatusForbidden, "gate_required")
				return
			}
			httpx.SendDetailError(c, http.StatusForbidden, "forbidden")
			return
		}
		c.Set(CtxUserID, uid)
		c.Set(CtxSessionID, sid)
		c.Set(CtxAuthz, snap)
		c.Next()
	}
}

func (m *Middleware) RequireAdminScope(scope string) gin.HandlerFunc {
	return m.RequirePermission(scope, rbac.PermAdminAccess)
}

func (m *Middleware) OptionalUser(scope string) gin.HandlerFunc {
	return func(c *gin.Context) {
		authHeader := strings.TrimSpace(c.GetHeader("Authorization"))
		if authHeader == "" {
			c.Next()
			return
		}
		if vt, reason := m.userSession(c, scope); reason == "" {
			c.Set(CtxUserID, vt.Subject)
			c.Set(CtxSessionID, vt.SessionID)
			if m.RBAC != nil {
				if snap, err := m.RBAC.ResolveUser(c.Request.Context(), vt.Subject); err == nil {
					c.Set(CtxAuthz, snap)
				}
			}
		}
		c.Next()
	}
}

func UserID(c *gin.Context) string {
	v, _ := c.Get(CtxUserID)
	s, _ := v.(string)
	return s
}

func SessionID(c *gin.Context) string {
	v, _ := c.Get(CtxSessionID)
	s, _ := v.(string)
	return s
}

func Authz(c *gin.Context) *rbac.Snapshot {
	v, _ := c.Get(CtxAuthz)
	s, _ := v.(*rbac.Snapshot)
	return s
}

func SvcClaims(c *gin.Context) map[string]any {
	v, _ := c.Get(CtxSvcClaims)
	m, _ := v.(map[string]any)
	return m
}
