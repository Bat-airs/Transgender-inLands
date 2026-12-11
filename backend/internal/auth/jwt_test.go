package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"testing"
	"time"

	"github.com/luminet2023/transgender-inlands/backend/internal/id"
)

func signTestJWT(t *testing.T, key []byte, claims map[string]any) string {
	t.Helper()
	h, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	p, _ := json.Marshal(claims)
	eh := base64.RawURLEncoding.EncodeToString(h)
	ep := base64.RawURLEncoding.EncodeToString(p)
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(eh + "." + ep))
	es := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return eh + "." + ep + "." + es
}

func TestTokenVerifier(t *testing.T) {
	v, err := NewTokenVerifier("super-secret-at-least-32-chars-012345", "https://auth.mtf.mom/realms/prod", "http://127.0.0.1:3000")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	uid := id.MustNew(id.User)
	sid := id.MustNew(id.Sess)
	tok := signTestJWT(t, v.SigningKey(), map[string]any{
		"iss":        "https://auth.mtf.mom/realms/prod",
		"aud":        "http://127.0.0.1:3000",
		"sub":        uid,
		"session_id": sid,
		"jti":        id.MustNew(id.Jti),
		"scope":      "profiles:read profiles:write sessions:read",
		"iat":        now,
		"exp":        now + 300,
	})

	vt, reason := v.Verify("Bearer "+tok, "profiles:write", id.User)
	if reason != "" || vt == nil || vt.Subject != uid || vt.SessionID != sid {
		t.Fatalf("expected valid token, got reason=%q vt=%+v", reason, vt)
	}
	if _, reason := v.Verify("Bearer "+tok, "chat:write", id.User); reason != "insufficient_scope" {
		t.Fatalf("expected insufficient_scope, got %q", reason)
	}
	if _, reason := v.Verify("", "profiles:read", id.User); reason != "missing_token" {
		t.Fatalf("expected missing_token, got %q", reason)
	}
	if _, reason := v.Verify("Bearer "+tok, "profiles:read", id.Svc); reason != "invalid_token" {
		t.Fatalf("expected invalid_token for wrong prefix, got %q", reason)
	}
}
