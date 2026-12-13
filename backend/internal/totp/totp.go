// Package totp 实现 RFC 6238 TOTP（Authenticator App 两步验证）。
//
// 只依赖标准库：HMAC-SHA1、30 秒步长、6 位数字、允许 ±1 步偏移；
// 恢复码用 crypto/rand 生成、SHA-256 加盐存储。
package totp

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	// Step 按 RFC 6238 默认 30 秒。
	Step = 30 * time.Second
	// Digits 验证码位数。
	Digits = 6
	// Window 允许前后各 1 个时间步，容忍时钟漂移。
	Window = 1
	// SecretBytes 新密钥长度（160 bit，RFC 4226 推荐）。
	SecretBytes = 20
	// RecoveryCodeCount 恢复码数量。
	RecoveryCodeCount = 10
)

var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// NewSecret 生成一个新的 base32 密钥（无 padding、大写）。
func NewSecret() (string, error) {
	buf := make([]byte, SecretBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return b32.EncodeToString(buf), nil
}

// normalizeSecret 容忍用户输入里的空格、小写与 padding。
func normalizeSecret(secret string) string {
	s := strings.ToUpper(strings.TrimSpace(secret))
	s = strings.ReplaceAll(s, " ", "")
	s = strings.TrimRight(s, "=")
	return s
}

func decodeSecret(secret string) ([]byte, error) {
	raw, err := b32.DecodeString(normalizeSecret(secret))
	if err != nil {
		return nil, fmt.Errorf("invalid totp secret: %w", err)
	}
	return raw, nil
}

// Code 返回给定时刻的 6 位验证码。
func Code(secret string, at time.Time) (string, error) {
	key, err := decodeSecret(secret)
	if err != nil {
		return "", err
	}
	return codeAt(key, at.Unix()/int64(Step/time.Second)), nil
}

func codeAt(key []byte, counter int64) string {
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], uint64(counter))

	mac := hmac.New(sha1.New, key)
	mac.Write(buf[:])
	sum := mac.Sum(nil)

	offset := sum[len(sum)-1] & 0x0f
	bin := (uint32(sum[offset])&0x7f)<<24 |
		uint32(sum[offset+1])<<16 |
		uint32(sum[offset+2])<<8 |
		uint32(sum[offset+3])
	mod := uint32(1)
	for i := 0; i < Digits; i++ {
		mod *= 10
	}
	return fmt.Sprintf("%0*d", Digits, bin%mod)
}

// Verify 校验验证码；at 为服务器当前时间，允许 ±Window 步。
func Verify(secret, code string, at time.Time) bool {
	code = strings.TrimSpace(code)
	if len(code) != Digits {
		return false
	}
	key, err := decodeSecret(secret)
	if err != nil {
		return false
	}
	counter := at.Unix() / int64(Step/time.Second)
	for delta := -Window; delta <= Window; delta++ {
		expected := codeAt(key, counter+int64(delta))
		if subtle.ConstantTimeCompare([]byte(expected), []byte(code)) == 1 {
			return true
		}
	}
	return false
}

// URI 生成 otpauth:// 链接，供 Authenticator App 扫码或手动添加。
func URI(secret, account, issuer string) string {
	if issuer == "" {
		issuer = "MTF群岛"
	}
	label := issuer + ":" + account
	q := url.Values{}
	q.Set("secret", normalizeSecret(secret))
	q.Set("issuer", issuer)
	q.Set("algorithm", "SHA1")
	q.Set("digits", fmt.Sprint(Digits))
	q.Set("period", fmt.Sprint(int(Step/time.Second)))
	return "otpauth://totp/" + url.PathEscape(label) + "?" + q.Encode()
}

// NewRecoveryCodes 生成 n 个恢复码（形如 ABCD-EFGH），返回明文与哈希。
// 哈希使用 sha256(secret + ":" + code)，与邮箱验证码同样的加盐方式。
func NewRecoveryCodes(n int, salt string) (plain []string, hashes []string, err error) {
	if n <= 0 {
		n = RecoveryCodeCount
	}
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // 去掉易混字符 0/O/1/I
	for i := 0; i < n; i++ {
		raw := make([]byte, 8)
		if _, err := rand.Read(raw); err != nil {
			return nil, nil, err
		}
		var sb strings.Builder
		for j, b := range raw {
			if j == 4 {
				sb.WriteByte('-')
			}
			sb.WriteByte(alphabet[int(b)%len(alphabet)])
		}
		code := sb.String()
		plain = append(plain, code)
		hashes = append(hashes, HashRecoveryCode(code, salt))
	}
	return plain, hashes, nil
}

// HashRecoveryCode 统一大小写与分隔符后做加盐 SHA-256。
func HashRecoveryCode(code, salt string) string {
	normalized := strings.ToUpper(strings.TrimSpace(code))
	normalized = strings.ReplaceAll(normalized, "-", "")
	normalized = strings.ReplaceAll(normalized, " ", "")
	sum := sha256.Sum256([]byte(normalized + ":" + salt))
	return hex.EncodeToString(sum[:])
}
