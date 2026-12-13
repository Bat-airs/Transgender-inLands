package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"strings"

	"golang.org/x/crypto/hkdf"
)

// SecretBox 用 AUTH_SECRET 派生的 AES-256-GCM 密钥加密落库敏感串（如 TOTP 密钥）。
// 密文带版本前缀；读取时兼容历史明文（无前缀）以便平滑迁移。
type SecretBox struct {
	key []byte
}

const secretBoxPrefix = "v1:"

func NewSecretBox(authSecret, info string) (*SecretBox, error) {
	if strings.TrimSpace(authSecret) == "" {
		return nil, errors.New("empty auth secret")
	}
	if info == "" {
		return nil, errors.New("empty key info")
	}
	r := hkdf.New(sha256.New, []byte(authSecret), []byte(info), []byte("AES-256-GCM secret at rest"))
	key := make([]byte, 32)
	if _, err := io.ReadFull(r, key); err != nil {
		return nil, err
	}
	return &SecretBox{key: key}, nil
}

func (b *SecretBox) Seal(plain string) (string, error) {
	block, err := aes.NewCipher(b.key)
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
	sealed := gcm.Seal(nonce, nonce, []byte(plain), nil)
	return secretBoxPrefix + base64.RawURLEncoding.EncodeToString(sealed), nil
}

// Open 解密；没有版本前缀视为历史明文原样返回（调用方可在下次写入时重封）。
func (b *SecretBox) Open(blob string) (string, error) {
	if !strings.HasPrefix(blob, secretBoxPrefix) {
		return blob, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(blob, secretBoxPrefix))
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(b.key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("ciphertext too short")
	}
	plain, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

// IsSealed 判断是否为已加密值。
func IsSealed(blob string) bool {
	return strings.HasPrefix(blob, secretBoxPrefix)
}
