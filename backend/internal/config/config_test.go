package config

import (
	"strings"
	"testing"
)

func TestMtfAuthClient(t *testing.T) {
	t.Setenv("AUTH_SECRET", strings.Repeat("x", 32))
	t.Setenv("MYSQL_DSN", "test")
	t.Setenv("MTF_AUTH_CLIENT_ID", "production-client")
	t.Setenv("MTF_AUTH_CLIENT_SECRET", t.Name())
	for _, tc := range []struct {
		mode, env, clientID, secret string
	}{
		{"1", "production", "app_T9DdP4daOW0VbgzDfnQ2", ""},
		{"0", "development", "app_T9DdP4daOW0VbgzDfnQ2", ""},
		{"0", "production", "production-client", t.Name()},
	} {
		t.Run(tc.mode+"-"+tc.env, func(t *testing.T) {
			t.Setenv("DEV_MODE", tc.mode)
			t.Setenv("NODE_ENV", tc.env)
			cfg, err := Load()
			if err != nil {
				t.Fatal(err)
			}
			if cfg.MtfAuthClientID != tc.clientID || cfg.MtfAuthClientSecret != tc.secret {
				t.Fatal("wrong MTF Auth client or authentication method")
			}
		})
	}
}
