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
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

const (
	CtxUserID    = "auth_user_id"
	CtxSessionID = "auth_session_id"
	CtxSvcClaims = "auth_svc_claims"
)

type Middleware struct {
	Verifier *TokenVerifier
	Store    *store.Store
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

func (m *Middleware) RequireUserScope(scope string) gin.HandlerFunc {
	return func(c *gin.Context) {
		vt, reason := m.Verifier.Verify(c.GetHeader("Authorization"), scope, id.User)
		if reason != "" {
			httpx.SendAuthorizationFailure(c, reason)
			return
		}
		if m.Store.IsSessionRevokedCached(c.Request.Context(), vt.SessionID) {
			httpx.SendAuthorizationFailure(c, "token_revoked")
			return
		}
		var revokedAt sql.NullInt64
		var expiresAt int64
		var status string
		err := m.Store.DB.QueryRowContext(c.Request.Context(),
			`SELECT s.revoked_at, s.expires_at, u.status
			 FROM auth_sessions s
			 JOIN users u ON u.user_id = s.user_id
			 WHERE s.session_id = ? AND s.user_id = ?`,
			vt.SessionID, vt.Subject,
		).Scan(&revokedAt, &expiresAt, &status)
		if err != nil || revokedAt.Valid || expiresAt <= time.Now().Unix() {
			httpx.SendAuthorizationFailure(c, "token_revoked")
			return
		}
		if status == "banned" {
			httpx.SendDetailError(c, http.StatusForbidden, "account_banned")
			return
		}
		if status == "deleted" {
			httpx.SendDetailError(c, http.StatusForbidden, "account_deleted")
			return
		}
		c.Set(CtxUserID, vt.Subject)
		c.Set(CtxSessionID, vt.SessionID)
		c.Next()
	}
}

func (m *Middleware) RequireAdminScope(scope string) gin.HandlerFunc {
	return func(c *gin.Context) {
		vt, reason := m.Verifier.Verify(c.GetHeader("Authorization"), scope, id.User)
		if reason != "" {
			httpx.SendAuthorizationFailure(c, reason)
			return
		}
		if m.Store.IsSessionRevokedCached(c.Request.Context(), vt.SessionID) {
			httpx.SendAuthorizationFailure(c, "token_revoked")
			return
		}
		var revokedAt sql.NullInt64
		var expiresAt int64
		var status string
		var isAdmin bool
		err := m.Store.DB.QueryRowContext(c.Request.Context(),
			`SELECT s.revoked_at, s.expires_at, u.status, u.is_admin
			 FROM auth_sessions s
			 JOIN users u ON u.user_id = s.user_id
			 WHERE s.session_id = ? AND s.user_id = ?`,
			vt.SessionID, vt.Subject,
		).Scan(&revokedAt, &expiresAt, &status, &isAdmin)
		if err != nil || revokedAt.Valid || expiresAt <= time.Now().Unix() {
			httpx.SendAuthorizationFailure(c, "token_revoked")
			return
		}
		if status == "banned" || status == "deleted" || !isAdmin {
			httpx.SendDetailError(c, http.StatusForbidden, "forbidden")
			return
		}
		c.Set(CtxUserID, vt.Subject)
		c.Set(CtxSessionID, vt.SessionID)
		c.Next()
	}
}

func (m *Middleware) OptionalUser(scope string) gin.HandlerFunc {
	return func(c *gin.Context) {
		authHeader := strings.TrimSpace(c.GetHeader("Authorization"))
		if authHeader == "" {
			c.Next()
			return
		}
		vt, reason := m.Verifier.Verify(authHeader, scope, id.User)
		if reason == "" && !m.Store.IsSessionRevokedCached(c.Request.Context(), vt.SessionID) {
			c.Set(CtxUserID, vt.Subject)
			c.Set(CtxSessionID, vt.SessionID)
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

func SvcClaims(c *gin.Context) map[string]any {
	v, _ := c.Get(CtxSvcClaims)
	m, _ := v.(map[string]any)
	return m
}
