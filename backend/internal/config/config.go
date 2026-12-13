package config

import (
	"fmt"
	"os"
	"strings"
)

const MtfAuthIssuer = "https://auth.mtf.mom/realms/prod"
const devClientID = "app_T9DdP4daOW0VbgzDfnQ2"

type Config struct {
	Addr                string
	AppURL              string
	AuthSecret          string
	MtfAuthClientID     string
	MtfAuthClientSecret string
	MtfAuthAdminRole    string
	MySQLDSN            string
	RedisURL            string
	RedisKeyPrefix      string
	UploadDir           string
}

func Load() (*Config, error) {
	cfg := &Config{
		Addr:             envOr("BACKEND_ADDR", ":4000"),
		AppURL:           strings.TrimRight(strings.TrimSpace(envOr("APP_URL", "http://127.0.0.1:3000")), "/"),
		AuthSecret:       strings.TrimSpace(os.Getenv("AUTH_SECRET")),
		MtfAuthAdminRole: strings.TrimSpace(envOr("MTF_AUTH_ADMIN_ROLE", "inlands-admin")),
		MySQLDSN:         strings.TrimSpace(os.Getenv("MYSQL_DSN")),
		RedisURL:         strings.TrimSpace(os.Getenv("REDIS_URL")),
		RedisKeyPrefix:   envOr("REDIS_KEY_PREFIX", "inlands:dev:"),
		UploadDir:        envOr("UPLOAD_DIR", "./uploads"),
	}
	if os.Getenv("DEV_MODE") == "1" || os.Getenv("NODE_ENV") == "development" {
		cfg.MtfAuthClientID = devClientID
	} else {
		cfg.MtfAuthClientID = envOr("MTF_AUTH_CLIENT_ID", "app_JHQwKlsILxN1Y9hnZ6Rf")
		cfg.MtfAuthClientSecret = strings.TrimSpace(os.Getenv("MTF_AUTH_CLIENT_SECRET"))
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
