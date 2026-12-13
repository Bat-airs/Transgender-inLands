package config

import (
	"fmt"
	"os"
	"strings"
	"time"
)

type Config struct {
	Addr                string
	AppURL              string
	AuthSecret          string
	MtfAuthIssuer       string
	MtfAuthClientID     string
	MtfAuthClientSecret string
	MtfAuthAdminRole    string
	MySQLDSN            string
	RedisURL            string
	RedisKeyPrefix      string
	UploadDir           string

	// 本地邮箱验证码登录（不依赖外部 OIDC）
	SMTPAddr            string
	SMTPFrom            string
	BootstrapAdminEmail string
	EmailCodeTTL        time.Duration
}

func Load() (*Config, error) {
	cfg := &Config{
		Addr:                envOr("BACKEND_ADDR", ":4000"),
		AppURL:              strings.TrimRight(strings.TrimSpace(envOr("APP_URL", "http://127.0.0.1:3000")), "/"),
		AuthSecret:          strings.TrimSpace(os.Getenv("AUTH_SECRET")),
		MtfAuthIssuer:       strings.TrimRight(strings.TrimSpace(envOr("MTF_AUTH_ISSUER", "https://auth.mtf.mom/realms/prod")), "/"),
		MtfAuthClientID:     strings.TrimSpace(envOr("MTF_AUTH_CLIENT_ID", "app_JHQwKlsILxN1Y9hnZ6Rf")),
		MtfAuthClientSecret: strings.TrimSpace(os.Getenv("MTF_AUTH_CLIENT_SECRET")),
		MtfAuthAdminRole:    strings.TrimSpace(envOr("MTF_AUTH_ADMIN_ROLE", "inlands-admin")),
		MySQLDSN:            strings.TrimSpace(os.Getenv("MYSQL_DSN")),
		RedisURL:            strings.TrimSpace(os.Getenv("REDIS_URL")),
		RedisKeyPrefix:      envOr("REDIS_KEY_PREFIX", "inlands:dev:"),
		UploadDir:           envOr("UPLOAD_DIR", "./uploads"),

		SMTPAddr:            strings.TrimSpace(os.Getenv("SMTP_ADDR")),
		SMTPFrom:            strings.TrimSpace(envOr("SMTP_FROM", "MTF群岛 <no-reply@inlands.local>")),
		BootstrapAdminEmail: strings.ToLower(strings.TrimSpace(os.Getenv("BOOTSTRAP_ADMIN_EMAIL"))),
		EmailCodeTTL:        parseDurationOr("EMAIL_CODE_TTL", 10*time.Minute),
	}
	if len(cfg.AuthSecret) < 32 {
		return nil, fmt.Errorf("AUTH_SECRET must be at least 32 characters (use a random 64-char hex string)")
	}
	if cfg.MySQLDSN == "" {
		return nil, fmt.Errorf("MYSQL_DSN is required")
	}
	if cfg.AppURL == "" {
		return nil, fmt.Errorf("APP_URL is required")
	}
	return cfg, nil
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func parseDurationOr(key string, fallback time.Duration) time.Duration {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		return fallback
	}
	return d
}
