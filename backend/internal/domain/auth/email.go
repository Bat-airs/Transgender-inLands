package authdomain

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/redis/go-redis/v9"
)

// 邮箱验证码登录：不依赖外部 OIDC，身份映射为 oidc_issuer="local" / oidc_subject="email:<lower>"。
const (
	emailLocalIssuer   = "local"
	emailSendCooldown  = 60 * time.Second
	emailHourlyLimit   = 5
	emailIPHourlyLimit = 20
	emailMaxAttempts   = 5
)

var (
	emailPattern  = regexp.MustCompile(`^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$`)
	codePattern   = regexp.MustCompile(`^[0-9]{6}$`)
	defaultCodeTTL = 10 * time.Minute
)

type sendCodeBody struct {
	Email string `json:"email"`
}

type consumeCodeBody struct {
	Email       string  `json:"email"`
	Code        string  `json:"code"`
	DeviceLabel *string `json:"device_label"`
}

func normalizeEmail(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

func validEmail(email string) bool {
	return len(email) > 0 && len(email) <= 320 && emailPattern.MatchString(email)
}

func hashEmail(email string) string {
	sum := sha256.Sum256([]byte(normalizeEmail(email)))
	return hex.EncodeToString(sum[:])[:32]
}

func (h *Handler) codeStoreKey(email string) string {
	return h.Store.RedisPrefix + "email:code:" + hashEmail(email)
}

func (h *Handler) codeDigest(code string) string {
	secret := ""
	if h.Cfg != nil {
		secret = h.Cfg.AuthSecret
	}
	sum := sha256.Sum256([]byte(code + ":" + secret))
	return hex.EncodeToString(sum[:])
}

func (h *Handler) codeTTL() time.Duration {
	if h.Cfg != nil && h.Cfg.EmailCodeTTL > 0 {
		return h.Cfg.EmailCodeTTL
	}
	return defaultCodeTTL
}

func randomCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// clientIP 优先取反向代理写入的 X-Forwarded-For 首段，否则用直连地址。
func clientIP(c *gin.Context) string {
	if fwd := c.GetHeader("X-Forwarded-For"); fwd != "" {
		if first := strings.TrimSpace(strings.Split(fwd, ",")[0]); first != "" {
			return first
		}
	}
	return c.ClientIP()
}

func sendRateLimited(c *gin.Context, retryMs int64) {
	if retryMs < 0 {
		retryMs = 0
	}
	httpx.NoStore(c)
	c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
		"error": gin.H{
			"message": "请求过于频繁，请稍后再试。",
			"type":    "rate_limit_error",
			"param":   nil,
			"code":    "code_rate_limited",
		},
		"status":         http.StatusTooManyRequests,
		"retry_after_ms": retryMs,
	})
}

func sendCodeInvalid(c *gin.Context) {
	httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", "code_invalid", "code", "验证码不正确或已过期。")
}

// POST /backend-api/auth/email/send-code （公开路由，带三重限流；不暴露邮箱是否存在）
func (h *Handler) SendEmailCode(c *gin.Context) {
	if h.Store.Redis == nil {
		httpx.SendDetailError(c, http.StatusServiceUnavailable, "email_unavailable")
		return
	}
	var body sendCodeBody
	if err := c.ShouldBindJSON(&body); err != nil {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	email := normalizeEmail(body.Email)
	if !validEmail(email) {
		httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", "email_invalid", "email", "请输入有效的邮箱地址。")
		return
	}

	ctx := c.Request.Context()
	rdb := h.Store.Redis
	emailHash := hashEmail(email)

	// 限流 1：同邮箱 60 秒只能发一次。
	cooldownKey := h.Store.RedisPrefix + "email:rl:cooldown:" + emailHash
	ok, err := rdb.SetNX(ctx, cooldownKey, "1", emailSendCooldown).Result()
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if !ok {
		ttl, _ := rdb.TTL(ctx, cooldownKey).Result()
		sendRateLimited(c, ttl.Milliseconds())
		return
	}

	// 限流 2：同邮箱 1 小时最多 5 次。
	hourKey := h.Store.RedisPrefix + "email:rl:hour:email:" + emailHash
	hourCount, err := rdb.Incr(ctx, hourKey).Result()
	if err == nil && hourCount == 1 {
		rdb.Expire(ctx, hourKey, time.Hour)
	}
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if hourCount > emailHourlyLimit {
		ttl, _ := rdb.TTL(ctx, hourKey).Result()
		sendRateLimited(c, ttl.Milliseconds())
		return
	}

	// 限流 3：同 IP 1 小时最多 20 次。
	ipKey := h.Store.RedisPrefix + "email:rl:hour:ip:" + hashEmail(clientIP(c))
	ipCount, err := rdb.Incr(ctx, ipKey).Result()
	if err == nil && ipCount == 1 {
		rdb.Expire(ctx, ipKey, time.Hour)
	}
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if ipCount > emailIPHourlyLimit {
		ttl, _ := rdb.TTL(ctx, ipKey).Result()
		sendRateLimited(c, ttl.Milliseconds())
		return
	}

	code, err := randomCode()
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	ttl := h.codeTTL()
	if err := rdb.Set(ctx, h.codeStoreKey(email), h.codeDigest(code)+"|0", ttl).Err(); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if err := h.Mail.SendVerifyCode(ctx, email, code, ttl); err != nil {
		log.Printf("[email] send to %s failed: %v", email, err)
		httpx.SendDetailError(c, http.StatusBadGateway, "email_unavailable")
		return
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"sent":               true,
		"retry_after_ms":     emailSendCooldown.Milliseconds(),
		"expires_in_seconds": int64(ttl / time.Second),
	})
}

// POST /backend-api/auth/email/consume (svc scope: auth:email)
// 校验验证码 → 查/建 local 用户 → 建会话 → 返回统一登录结果。
func (h *Handler) ConsumeEmailCode(c *gin.Context) {
	var body consumeCodeBody
	if err := c.ShouldBindJSON(&body); err != nil {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	email := normalizeEmail(body.Email)
	code := strings.TrimSpace(body.Code)
	if !validEmail(email) {
		httpx.SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", "email_invalid", "email", "请输入有效的邮箱地址。")
		return
	}
	if !codePattern.MatchString(code) {
		sendCodeInvalid(c)
		return
	}
	if h.Store.Redis == nil {
		httpx.SendDetailError(c, http.StatusServiceUnavailable, "email_unavailable")
		return
	}

	ctx := c.Request.Context()
	rdb := h.Store.Redis
	key := h.codeStoreKey(email)

	raw, err := rdb.Get(ctx, key).Result()
	if errors.Is(err, redis.Nil) {
		log.Printf("[email] consume %s: code missing or expired", email)
		sendCodeInvalid(c)
		return
	}
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	storedDigest, attempts := splitStoredCode(raw)
	if attempts >= emailMaxAttempts {
		rdb.Del(ctx, key)
		log.Printf("[email] consume %s: attempts exhausted, code invalidated", email)
		sendCodeInvalid(c)
		return
	}
	if subtle.ConstantTimeCompare([]byte(storedDigest), []byte(h.codeDigest(code))) != 1 {
		attempts++
		if attempts >= emailMaxAttempts {
			rdb.Del(ctx, key)
			log.Printf("[email] consume %s: too many wrong attempts, code invalidated", email)
		} else {
			remain, _ := rdb.TTL(ctx, key).Result()
			if remain <= 0 {
				remain = time.Second
			}
			_ = rdb.Set(ctx, key, fmt.Sprintf("%s|%d", storedDigest, attempts), remain).Err()
		}
		sendCodeInvalid(c)
		return
	}

	// 一次性：校验成功立刻删除。
	rdb.Del(ctx, key)

	userID, status, profileVersion, prof, isNew, err := h.ensureLocalUser(ctx, email)
	if err != nil {
		if errors.Is(err, errRegistrationClosed) {
			httpx.SendDetailError(c, http.StatusForbidden, "registration_closed")
			return
		}
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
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

	// 首位 BOOTSTRAP_ADMIN_EMAIL 用户直接成为 rootadmin（仅库内无 rootadmin 时生效）。
	if h.Cfg != nil && h.Cfg.BootstrapAdminEmail != "" && h.Cfg.BootstrapAdminEmail == email && h.RBAC != nil {
		if err := h.RBAC.EnsureBootstrapAdmin(ctx, userID); err != nil {
			log.Printf("[email] bootstrap admin %s failed: %v", email, err)
		}
	}
	if h.RBAC != nil {
		_ = h.RBAC.EnsureInitialRoles(ctx, userID, false, false)
	}

	deviceLabel := body.DeviceLabel
	if deviceLabel != nil {
		v := strings.TrimSpace(*deviceLabel)
		if len(v) > 160 {
			v = v[:160]
		}
		if v == "" {
			deviceLabel = nil
		} else {
			deviceLabel = &v
		}
	}

	sessionID, expiresAt, totpRequired, err := h.createSessionRow(
		ctx, userID, emailLocalIssuer, "email:"+email, nil, deviceLabel, sql.NullString{},
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	h.finishAuthSession(c, userID, sessionID, expiresAt, isNew, false, profileVersion, prof, totpRequired)
}

var errRegistrationClosed = errors.New("registration closed")

// ensureLocalUser 按 (local, email:<lower>) 查用户；不存在则按站点注册开关创建。
func (h *Handler) ensureLocalUser(
	ctx context.Context,
	email string,
) (userID, status string, profileVersion int, prof auth.IDPProfile, isNew bool, err error) {
	subject := "email:" + email
	var curName, curDisplay, curEmail, curAvatar sql.NullString

	err = h.Store.DB.QueryRowContext(ctx,
		`SELECT user_id, status, profile_version, name, display_name, email, avatar
		 FROM users WHERE oidc_issuer = ? AND oidc_subject = ?`,
		emailLocalIssuer, subject,
	).Scan(&userID, &status, &profileVersion, &curName, &curDisplay, &curEmail, &curAvatar)
	if err == nil {
		prof = auth.IDPProfile{
			Name:        nullStrPtr(curName),
			DisplayName: nullStrPtr(curDisplay),
			Email:       &email,
			Avatar:      nullStrPtr(curAvatar),
		}
		if prof.Name == nil {
			n := localPart(email)
			prof.Name = &n
		}
		if prof.DisplayName == nil {
			prof.DisplayName = prof.Name
		}
		if !curEmail.Valid || curEmail.String != email {
			_, _ = h.Store.DB.ExecContext(ctx, `UPDATE users SET email = ?, updated_at = ? WHERE user_id = ?`,
				email, time.Now().Unix(), userID)
		}
		return userID, status, profileVersion, prof, false, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", "", 0, prof, false, err
	}

	var regOpen string
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT v FROM site_config WHERE k = 'registration_open'`).Scan(&regOpen)
	if regOpen == "0" {
		return "", "", 0, prof, false, errRegistrationClosed
	}

	now := time.Now().Unix()
	userID = id.MustNew(id.User)
	name := localPart(email)
	prof = auth.IDPProfile{Name: &name, DisplayName: &name, Email: &email}
	if _, err := h.Store.DB.ExecContext(ctx,
		`INSERT INTO users (
			user_id, oidc_issuer, oidc_subject, name, display_name, email, avatar,
			profile_version, is_admin, status, bio, intent_json, contacts_json, home_md,
			coin_balance, last_active_at, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, 0, 'hidden', '', '[]', '[]', '', 10, ?, ?, ?)`,
		userID, emailLocalIssuer, subject, name, name, email, now, now, now,
	); err != nil {
		return "", "", 0, prof, false, err
	}
	_, _ = h.Store.DB.ExecContext(ctx,
		`INSERT INTO coin_txns (txn_id, user_id, delta, balance_after, reason, created_at) VALUES (?, ?, 10, 10, 'signup_bonus', ?)`,
		id.MustNew(id.Txn), userID, now,
	)
	h.Store.Audit(ctx, userID, "register", "email")
	return userID, "hidden", 1, prof, true, nil
}

func localPart(email string) string {
	part := email
	if i := strings.IndexByte(email, '@'); i > 0 {
		part = email[:i]
	}
	part = strings.TrimSpace(part)
	if part == "" {
		part = "岛民"
	}
	if len(part) > 120 {
		part = part[:120]
	}
	return part
}

// splitStoredCode 解析 Redis 中 "digest|attempts" 结构，容错历史脏值。
func splitStoredCode(raw string) (string, int) {
	digest, attemptsRaw, ok := strings.Cut(raw, "|")
	if !ok {
		return raw, 0
	}
	n, _ := strconv.Atoi(strings.TrimSpace(attemptsRaw))
	if n < 0 {
		n = 0
	}
	return digest, n
}
