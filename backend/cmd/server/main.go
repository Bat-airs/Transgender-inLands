package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/config"
	"github.com/luminet2023/transgender-inlands/backend/internal/mail"
	"github.com/luminet2023/transgender-inlands/backend/internal/rbac"
	"github.com/luminet2023/transgender-inlands/backend/internal/router"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
	"github.com/luminet2023/transgender-inlands/backend/migrations"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("config error: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	st, err := store.Open(ctx, cfg.MySQLDSN, cfg.RedisURL, cfg.RedisKeyPrefix, migrations.InitSQL)
	if err == nil {
		err = rbac.NewService(st).EnsureSeeded(ctx)
	}
	cancel()
	if err != nil {
		log.Fatalf("store init failed: %v", err)
	}
	defer st.Close()

	verifier, err := auth.NewTokenVerifier(cfg.AuthSecret, cfg.MtfAuthIssuer, cfg.AppURL)
	if err != nil {
		log.Fatalf("token verifier init failed: %v", err)
	}
	oidcClient, err := auth.NewOIDCClient(cfg.AuthSecret, cfg.MtfAuthIssuer, cfg.MtfAuthClientID, cfg.MtfAuthClientSecret, cfg.MtfAuthAdminRole)
	if err != nil {
		log.Fatalf("oidc client init failed: %v", err)
	}

	mailer := mail.New(cfg.SMTPAddr, cfg.SMTPFrom)
	engine := router.New(st, verifier, oidcClient, cfg, mailer)
	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           engine,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       20 * time.Second,
		// 聊天 SSE 是长连接，写超时交给各 handler 自己控制，这里不设全局值。
		WriteTimeout: 0,
		IdleTimeout:  90 * time.Second,
	}

	go func() {
		log.Printf("[backend] listening on %s (/backend-api/*)", cfg.Addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	log.Println("[backend] shutting down...")
	shutCtx, shutCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutCancel()
	_ = srv.Shutdown(shutCtx)
}
