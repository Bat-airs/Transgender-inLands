package auth

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/hkdf"
)

type OIDCDiscovery struct {
	Issuer               string `json:"issuer"`
	TokenEndpoint        string `json:"token_endpoint"`
	UserinfoEndpoint     string `json:"userinfo_endpoint"`
	JwksURI              string `json:"jwks_uri"`
	EndSessionEndpoint   string `json:"end_session_endpoint"`
}

type OIDCCredentials struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token,omitempty"`
	ExpiresAt    int64  `json:"expires_at"`
}

type IDPProfile struct {
	Name        *string `json:"name"`
	DisplayName *string `json:"displayName"`
	Email       *string `json:"email"`
	Avatar      *string `json:"avatar"`
	IsAdmin     *bool   `json:"is_admin,omitempty"`
}

type OIDCClient struct {
	issuer       string
	clientID     string
	clientSecret string
	adminRole    string
	encKey       []byte
	httpClient   *http.Client

	mu        sync.Mutex
	cached    *OIDCDiscovery
	cachedAt  time.Time
}

func NewOIDCClient(authSecret, issuer, clientID, clientSecret, adminRole string) (*OIDCClient, error) {
	r := hkdf.New(sha256.New, []byte(authSecret), []byte("transgender-inlands:oidc-cred-enc:v1"), []byte("AES-256-GCM OIDC credentials"),)
	key := make([]byte, 32)
	if _, err := io.ReadFull(r, key); err != nil {
		return nil, err
	}
	role := strings.TrimSpace(adminRole)
	if role == "" {
		role = "inlands-admin"
	}
	return &OIDCClient{
		issuer:       strings.TrimRight(strings.TrimSpace(issuer), "/"),
		clientID:     strings.TrimSpace(clientID),
		clientSecret: strings.TrimSpace(clientSecret),
		adminRole:    role,
		encKey:       key,
		httpClient:   &http.Client{Timeout: 12 * time.Second},
	}, nil
}

// HasClientRole 检查 OIDC claims 中 resource_access[clientID].roles 是否包含目标角色。
func HasClientRole(raw map[string]any, clientID, role string) (found bool, hasRole bool) {
	if raw == nil || clientID == "" || role == "" {
		return false, false
	}
	ra, ok := raw["resource_access"].(map[string]any)
	if !ok {
		return false, false
	}
	clientEntry, ok := ra[clientID].(map[string]any)
	if !ok {
		return true, false
	}
	roles, ok := clientEntry["roles"].([]any)
	if !ok {
		return true, false
	}
	for _, item := range roles {
		if s, ok := item.(string); ok && strings.TrimSpace(s) == role {
			return true, true
		}
	}
	return true, false
}

func decodeJWTPayloadUnsafe(tok string) map[string]any {
	parts := strings.Split(tok, ".")
	if len(parts) != 3 {
		return nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil
	}
	return m
}

func (c *OIDCClient) EncryptCredentials(creds *OIDCCredentials) (string, error) {
	if creds == nil || creds.AccessToken == "" {
		return "", nil
	}
	plain, err := json.Marshal(creds)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(c.encKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, plain, nil)
	return base64.RawURLEncoding.EncodeToString(sealed), nil
}

func (c *OIDCClient) DecryptCredentials(blob string) (*OIDCCredentials, error) {
	if strings.TrimSpace(blob) == "" {
		return nil, errors.New("empty credentials")
	}
	raw, err := base64.RawURLEncoding.DecodeString(blob)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(c.encKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(raw) < gcm.NonceSize() {
		return nil, errors.New("ciphertext too short")
	}
	plain, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
	if err != nil {
		return nil, err
	}
	var creds OIDCCredentials
	if err := json.Unmarshal(plain, &creds); err != nil {
		return nil, err
	}
	return &creds, nil
}

func (c *OIDCClient) Discovery(ctx context.Context) (*OIDCDiscovery, error) {
	c.mu.Lock()
	if c.cached != nil && time.Since(c.cachedAt) < 5*time.Minute {
		d := *c.cached
		c.mu.Unlock()
		return &d, nil
	}
	c.mu.Unlock()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.issuer+"/.well-known/openid-configuration", nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("oidc discovery status %d", resp.StatusCode)
	}
	var d OIDCDiscovery
	if err := json.NewDecoder(resp.Body).Decode(&d); err != nil {
		return nil, err
	}
	if d.Issuer != c.issuer {
		return nil, errors.New("MTF Auth discovery issuer mismatch")
	}
	c.mu.Lock()
	c.cached = &d
	c.cachedAt = time.Now()
	c.mu.Unlock()
	return &d, nil
}

func (c *OIDCClient) RefreshUserInfo(ctx context.Context, creds *OIDCCredentials) (*IDPProfile, *OIDCCredentials, error) {
	disc, err := c.Discovery(ctx)
	if err != nil {
		return nil, nil, err
	}
	active := *creds
	if active.ExpiresAt > 0 && time.Now().Unix() >= active.ExpiresAt-30 && active.RefreshToken != "" && disc.TokenEndpoint != "" {
		refreshed, err := c.refreshToken(ctx, disc.TokenEndpoint, active.RefreshToken)
		if err == nil {
			active = *refreshed
		}
	}

	prof, status, err := c.fetchUserInfo(ctx, disc.UserinfoEndpoint, active.AccessToken)
	if err != nil && status == http.StatusUnauthorized && active.RefreshToken != "" && disc.TokenEndpoint != "" {
		refreshed, rerr := c.refreshToken(ctx, disc.TokenEndpoint, active.RefreshToken)
		if rerr != nil {
			return nil, nil, rerr
		}
		active = *refreshed
		prof, _, err = c.fetchUserInfo(ctx, disc.UserinfoEndpoint, active.AccessToken)
		if err != nil {
			return nil, nil, err
		}
	} else if err != nil {
		return nil, nil, err
	}
	return prof, &active, nil
}

func (c *OIDCClient) refreshToken(ctx context.Context, tokenEndpoint, refreshToken string) (*OIDCCredentials, error) {
	form := url.Values{}
	form.Set("grant_type", "refresh_token")
	form.Set("refresh_token", refreshToken)
	if c.clientSecret == "" {
		form.Set("client_id", c.clientID)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, tokenEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if c.clientSecret != "" {
		req.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(c.clientID)+":"+url.QueryEscape(c.clientSecret))))
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("refresh token status %d", resp.StatusCode)
	}
	var tok struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int64  `json:"expires_in"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&tok); err != nil || tok.AccessToken == "" {
		return nil, errors.New("invalid refresh response")
	}
	rt := tok.RefreshToken
	if rt == "" {
		rt = refreshToken
	}
	exp := int64(0)
	if tok.ExpiresIn > 0 {
		exp = time.Now().Unix() + tok.ExpiresIn
	}
	return &OIDCCredentials{AccessToken: tok.AccessToken, RefreshToken: rt, ExpiresAt: exp}, nil
}

func (c *OIDCClient) fetchUserInfo(ctx context.Context, endpoint, accessToken string) (*IDPProfile, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, resp.StatusCode, fmt.Errorf("userinfo status %d", resp.StatusCode)
	}
	var raw map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, resp.StatusCode, err
	}
	prof := ExtractProfile(raw)
	if found, ok := HasClientRole(raw, c.clientID, c.adminRole); found {
		v := ok
		prof.IsAdmin = &v
	} else if tokClaims := decodeJWTPayloadUnsafe(accessToken); tokClaims != nil {
		if foundTok, okTok := HasClientRole(tokClaims, c.clientID, c.adminRole); foundTok {
			v := okTok
			prof.IsAdmin = &v
		}
	}
	return prof, resp.StatusCode, nil
}

func ExtractProfile(raw map[string]any) *IDPProfile {
	pick := func(keys ...string) *string {
		for _, k := range keys {
			if s, ok := raw[k].(string); ok {
				s = strings.TrimSpace(s)
				if s != "" {
					return &s
				}
			}
		}
		return nil
	}
	displayName := pick("nickname", "name", "preferred_username")
	name := pick("preferred_username", "name", "nickname")
	email := pick("email")
	if email != nil {
		lower := strings.ToLower(*email)
		email = &lower
	}
	avatar := pick("picture", "avatar")
	if avatar != nil {
		u, err := url.Parse(*avatar)
		if err != nil || u.Scheme != "https" {
			avatar = nil
		}
	}
	return &IDPProfile{
		Name:        name,
		DisplayName: displayName,
		Email:       email,
		Avatar:      avatar,
	}
}
