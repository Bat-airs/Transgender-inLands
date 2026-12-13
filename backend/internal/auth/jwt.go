package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"strings"
	"time"

	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"golang.org/x/crypto/hkdf"
)

const (
	AccessTokenKeySalt        = "transgender-inlands:project-api-access:v1"
	AccessTokenKeyInfo        = "HS256 signed API access token"
	AccessTokenMaxAgeSeconds  = 15 * 60
	ServiceTokenMaxAgeSeconds = 60
)

type TokenVerifier struct {
	signingKey []byte
	issuer     string
	audience   string
}

type VerifiedToken struct {
	Subject   string
	SessionID string
	Jti       string
	Scope     string
	Claims    map[string]any
}

func NewTokenVerifier(authSecret, issuer, audience string) (*TokenVerifier, error) {
	r := hkdf.New(sha256.New, []byte(authSecret), []byte(AccessTokenKeySalt), []byte(AccessTokenKeyInfo))
	key := make([]byte, 32)
	if _, err := io.ReadFull(r, key); err != nil {
		return nil, err
	}
	return &TokenVerifier{
		signingKey: key,
		issuer:     strings.TrimRight(strings.TrimSpace(issuer), "/"),
		audience:   strings.TrimRight(strings.TrimSpace(audience), "/"),
	}, nil
}

func (v *TokenVerifier) SigningKey() []byte {
	out := make([]byte, len(v.signingKey))
	copy(out, v.signingKey)
	return out
}

func (v *TokenVerifier) Verify(authorization, requiredScope string, subjectPrefix id.Prefix) (*VerifiedToken, string) {
	if strings.TrimSpace(authorization) == "" {
		return nil, "missing_token"
	}
	parts := strings.Fields(authorization)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return nil, "invalid_token"
	}
	segments := strings.Split(parts[1], ".")
	if len(segments) != 3 || segments[0] == "" || segments[1] == "" || segments[2] == "" {
		return nil, "invalid_token"
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(segments[0])
	if err != nil {
		return nil, "invalid_token"
	}
	var header struct {
		Alg string `json:"alg"`
		Typ string `json:"typ"`
	}
	if err := json.Unmarshal(headerBytes, &header); err != nil || header.Alg != "HS256" || header.Typ != "JWT" {
		return nil, "invalid_token"
	}

	mac := hmac.New(sha256.New, v.signingKey)
	mac.Write([]byte(segments[0] + "." + segments[1]))
	expectedSig := mac.Sum(nil)
	actualSig, err := base64.RawURLEncoding.DecodeString(segments[2])
	if err != nil || !hmac.Equal(actualSig, expectedSig) {
		return nil, "invalid_token"
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(segments[1])
	if err != nil {
		return nil, "invalid_token"
	}
	var claims map[string]any
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return nil, "invalid_token"
	}

	iss, _ := claims["iss"].(string)
	if strings.TrimRight(iss, "/") != v.issuer {
		return nil, "invalid_token"
	}
	if !audienceMatches(claims["aud"], v.audience) {
		return nil, "invalid_token"
	}
	sub, _ := claims["sub"].(string)
	if !id.IsValid(sub, subjectPrefix) {
		return nil, "invalid_token"
	}
	jti, _ := claims["jti"].(string)
	if !id.IsValid(jti, id.Jti) {
		return nil, "invalid_token"
	}
	scope, _ := claims["scope"].(string)
	if scope == "" {
		return nil, "invalid_token"
	}

	iat, okIat := numberClaim(claims["iat"])
	exp, okExp := numberClaim(claims["exp"])
	now := time.Now().Unix()
	maxAge := int64(AccessTokenMaxAgeSeconds)
	if subjectPrefix == id.Svc {
		maxAge = ServiceTokenMaxAgeSeconds
	}
	if !okIat || !okExp || iat > now+30 || exp <= now || exp <= iat || exp-iat > maxAge {
		return nil, "invalid_token"
	}

	sessionID, _ := claims["session_id"].(string)
	if subjectPrefix == id.User && !id.IsValid(sessionID, id.Sess) {
		return nil, "invalid_token"
	}

	if requiredScope != "" && !hasScope(scope, requiredScope) {
		return nil, "insufficient_scope"
	}

	return &VerifiedToken{
		Subject:   sub,
		SessionID: sessionID,
		Jti:       jti,
		Scope:     scope,
		Claims:    claims,
	}, ""
}

func audienceMatches(raw any, expected string) bool {
	switch v := raw.(type) {
	case string:
		return strings.TrimRight(v, "/") == expected
	case []any:
		for _, item := range v {
			if s, ok := item.(string); ok && strings.TrimRight(s, "/") == expected {
				return true
			}
		}
	}
	return false
}

func numberClaim(raw any) (int64, bool) {
	f, ok := raw.(float64)
	if !ok {
		return 0, false
	}
	return int64(f), true
}

func hasScope(scopeStr, required string) bool {
	for _, s := range strings.Fields(scopeStr) {
		if s == required {
			return true
		}
	}
	return false
}

func SHA256Hex(body []byte) string {
	sum := sha256.Sum256(body)
	return strings.ToLower(fmtHex(sum[:]))
}

func fmtHex(b []byte) string {
	const digits = "0123456789abcdef"
	out := make([]byte, len(b)*2)
	for i, c := range b {
		out[i*2] = digits[c>>4]
		out[i*2+1] = digits[c&0x0f]
	}
	return string(out)
}
