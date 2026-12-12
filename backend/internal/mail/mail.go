// Package mail 负责发送本地登录验证码邮件。
//
// 开发/自建环境走 Mailpit（标准 SMTP，默认 127.0.0.1:1025，无认证）；
// 将来换真实 SMTP 服务商只改 SMTP_ADDR / SMTP_FROM，代码无需改动。
package mail

import (
	"context"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"strings"
	"time"
)

// ErrNotConfigured 表示未配置 SMTP_ADDR，调用方应回 503/email_unavailable。
var ErrNotConfigured = errors.New("smtp not configured")

type Mailer struct {
	Addr    string
	From    string
	Timeout time.Duration
}

func New(addr, from string) *Mailer {
	if from == "" {
		from = "MTF群岛 <no-reply@inlands.local>"
	}
	return &Mailer{Addr: strings.TrimSpace(addr), From: from, Timeout: 10 * time.Second}
}

func (m *Mailer) Configured() bool {
	return m != nil && m.Addr != ""
}

func (m *Mailer) fromAddress() string {
	if a, err := mail.ParseAddress(m.From); err == nil {
		return a.Address
	}
	return m.From
}

// SendVerifyCode 同步投递一封纯文本验证码邮件；ctx 取消或超时即中止。
func (m *Mailer) SendVerifyCode(ctx context.Context, to, code string, ttl time.Duration) error {
	if !m.Configured() {
		return ErrNotConfigured
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	subject := mime.QEncoding.Encode("utf-8", "MTF群岛 登录验证码")
	body := fmt.Sprintf(
		"你好，\r\n\r\n你的 MTF群岛 登录验证码是：\r\n\r\n    %s\r\n\r\n"+
			"验证码 %d 分钟内有效，仅可使用一次。如果不是你本人操作，请忽略这封邮件。\r\n\r\n"+
			"—— MTF群岛\r\n",
		code, int(ttl.Minutes()),
	)
	msg := strings.Join([]string{
		"From: " + m.From,
		"To: " + to,
		"Subject: " + subject,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: 8bit",
		"",
		body,
	}, "\r\n")

	dialer := &net.Dialer{Timeout: m.Timeout}
	conn, err := dialer.DialContext(ctx, "tcp", m.Addr)
	if err != nil {
		return fmt.Errorf("smtp dial %s: %w", m.Addr, err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(m.Timeout))

	host, _, err := net.SplitHostPort(m.Addr)
	if err != nil {
		host = m.Addr
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return fmt.Errorf("smtp handshake: %w", err)
	}
	defer client.Close()
	if err := client.Hello("localhost"); err != nil {
		return fmt.Errorf("smtp hello: %w", err)
	}
	if err := client.Mail(m.fromAddress()); err != nil {
		return fmt.Errorf("smtp mail from: %w", err)
	}
	if err := client.Rcpt(to); err != nil {
		return fmt.Errorf("smtp rcpt to: %w", err)
	}
	w, err := client.Data()
	if err != nil {
		return fmt.Errorf("smtp data: %w", err)
	}
	if _, err := w.Write([]byte(msg)); err != nil {
		_ = w.Close()
		return fmt.Errorf("smtp write: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("smtp data close: %w", err)
	}
	return client.Quit()
}
