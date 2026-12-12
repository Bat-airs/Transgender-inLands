// Package main 实现一个极简的本地邮件捕获服务（Mailpit 等价物）。
//
// 背景：本机 Docker 无法从镜像仓库拉取新镜像（TLS 层损坏），
// 因此用项目自身已有的后端镜像运行本程序，提供：
//   - SMTP 收信（默认 :1025，无认证，仅容器网络内可达）
//   - HTTP 查看界面与 Mailpit 兼容的 JSON API（默认 :8025，只绑 127.0.0.1）
//
// 它只是开发期验证码通道，生产环境应把 SMTP_ADDR 换成真实邮件服务商。
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"html"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const maxMessages = 500

type message struct {
	ID      string    `json:"ID"`
	From    string    `json:"From"`
	To      []string  `json:"To"`
	Subject string    `json:"Subject"`
	Text    string    `json:"Text"`
	Created time.Time `json:"Created"`
}

type store struct {
	mu   sync.Mutex
	msgs []message // 新的在前
	seq  int
}

func (s *store) add(from string, to []string, subject, text string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	s.msgs = append([]message{{
		ID:      strconv.Itoa(s.seq),
		From:    from,
		To:      to,
		Subject: subject,
		Text:    text,
		Created: time.Now(),
	}}, s.msgs...)
	if len(s.msgs) > maxMessages {
		s.msgs = s.msgs[:maxMessages]
	}
}

func (s *store) list(limit int) []message {
	s.mu.Lock()
	defer s.mu.Unlock()
	if limit <= 0 || limit > len(s.msgs) {
		limit = len(s.msgs)
	}
	out := make([]message, limit)
	copy(out, s.msgs[:limit])
	return out
}

func (s *store) get(id string) (message, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, m := range s.msgs {
		if m.ID == id {
			return m, true
		}
	}
	return message{}, false
}

func (s *store) clear() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.msgs = nil
}

func decodeSubject(s string) string {
	if dec, err := new(mime.WordDecoder).DecodeHeader(s); err == nil {
		return dec
	}
	return s
}

// 从原始邮件中拆出 headers 与正文；正文取第一个空行之后的内容。
func parseMessage(raw string) (from string, subject string, text string) {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	head, body, _ := strings.Cut(raw, "\n\n")
	from = ""
	for _, line := range strings.Split(head, "\n") {
		name, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(name)) {
		case "from":
			from = strings.TrimSpace(value)
		case "subject":
			subject = decodeSubject(strings.TrimSpace(value))
		}
	}
	return from, subject, strings.TrimRight(body, "\n")
}

func handleConn(conn net.Conn, st *store, smtpPort int) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))
	br := bufio.NewReader(conn)
	bw := bufio.NewWriter(conn)
	reply := func(line string) error {
		if _, err := bw.WriteString(line + "\r\n"); err != nil {
			return err
		}
		return bw.Flush()
	}

	var from string
	var to []string

	if err := reply(fmt.Sprintf("220 mailsink ESMTP :%d", smtpPort)); err != nil {
		return
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		upper := strings.ToUpper(line)
		switch {
		case strings.HasPrefix(upper, "EHLO"):
			_, _ = bw.WriteString("250-mailpit\r\n250-8BITMIME\r\n250-SMTPUTF8\r\n250 OK\r\n")
			_ = bw.Flush()
		case strings.HasPrefix(upper, "HELO"):
			_ = reply("250 OK")
		case strings.HasPrefix(upper, "MAIL FROM:"):
			from = smtpPath(line)
			_ = reply("250 OK")
		case strings.HasPrefix(upper, "RCPT TO:"):
			if addr := smtpPath(line); addr != "" {
				to = append(to, addr)
			}
			_ = reply("250 OK")
		case upper == "DATA":
			if err := reply("354 End data with <CR><LF>.<CR><LF>"); err != nil {
				return
			}
			var sb strings.Builder
			for {
				dataLine, err := br.ReadString('\n')
				if err != nil {
					return
				}
				if dataLine == ".\r\n" || dataLine == ".\n" {
					break
				}
				if strings.HasPrefix(dataLine, "..") {
					dataLine = dataLine[1:] // dot-stuffing 还原
				}
				sb.WriteString(dataLine)
			}
			f, subj, body := parseMessage(sb.String())
			if f == "" {
				f = from
			}
			st.add(f, to, subj, body)
			log.Printf("[mailsink] captured mail to=%s subject=%q", strings.Join(to, ","), subj)
			from, to = "", nil
			_ = reply("250 OK: queued")
		case upper == "RSET":
			from, to = "", nil
			_ = reply("250 OK")
		case upper == "NOOP":
			_ = reply("250 OK")
		case upper == "QUIT":
			_ = reply("221 Bye")
			return
		default:
			_ = reply("250 OK")
		}
	}
}

func httpHandler(st *store) http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("/api/v1/info", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"Version": "mailsink-1.0", "Name": "inlands mailsink"})
	})
	mux.HandleFunc("/api/v1/messages", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodDelete:
			st.clear()
			writeJSON(w, map[string]bool{"ok": true})
		default:
			limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
			items := st.list(limit)
			out := make([]map[string]any, 0, len(items))
			for _, m := range items {
				recipients := make([]map[string]string, 0, len(m.To))
				for _, addr := range m.To {
					recipients = append(recipients, map[string]string{"Address": addr})
				}
				out = append(out, map[string]any{
					"ID":      m.ID,
					"Subject": m.Subject,
					"To":      recipients,
					"Created": m.Created.Format(time.RFC3339),
				})
			}
			writeJSON(w, map[string]any{"total": len(out), "messages": out})
		}
	})
	mux.HandleFunc("/api/v1/message/", func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimPrefix(r.URL.Path, "/api/v1/message/")
		m, ok := st.get(id)
		if !ok {
			http.NotFound(w, r)
			return
		}
		recipients := make([]map[string]string, 0, len(m.To))
		for _, addr := range m.To {
			recipients = append(recipients, map[string]string{"Address": addr})
		}
		writeJSON(w, map[string]any{
			"ID":      m.ID,
			"From":    map[string]string{"Address": m.From},
			"To":      recipients,
			"Subject": m.Subject,
			"Text":    m.Text,
			"Created": m.Created.Format(time.RFC3339),
		})
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		items := st.list(100)
		var b strings.Builder
		b.WriteString(`<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>本地邮件</title>`)
		b.WriteString(`<style>body{font:14px/1.6 system-ui,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#222}`)
		b.WriteString(`details{border:1px solid #ddd;border-radius:8px;padding:8px 12px;margin:8px 0}summary{cursor:pointer}`)
		b.WriteString(`pre{background:#f6f6f6;padding:10px;border-radius:6px;white-space:pre-wrap}</style></head><body>`)
		b.WriteString(`<h1>本地邮件捕获</h1><p>SMTP :1025 → 这里。共 <b>` + strconv.Itoa(len(items)) + `</b> 封。</p>`)
		if len(items) == 0 {
			b.WriteString(`<p>暂无邮件。</p>`)
		}
		for _, m := range items {
			b.WriteString(`<details><summary>` + html.EscapeString(m.Subject) + ` → ` + html.EscapeString(strings.Join(m.To, ", ")) + `</summary>`)
			b.WriteString(`<pre>` + html.EscapeString(m.Text) + `</pre></details>`)
		}
		b.WriteString(`</body></html>`)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(b.String()))
	})
	return mux
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(v)
}

func main() {
	smtpAddr := envOr("MAILSINK_SMTP_ADDR", ":1025")
	httpAddr := envOr("MAILSINK_HTTP_ADDR", ":8025")
	st := &store{}

	ln, err := net.Listen("tcp", smtpAddr)
	if err != nil {
		log.Fatalf("[mailsink] listen smtp %s: %v", smtpAddr, err)
	}
	_, portStr, _ := net.SplitHostPort(smtpAddr)
	port, _ := strconv.Atoi(portStr)
	go func() {
		log.Printf("[mailsink] SMTP listening on %s", smtpAddr)
		for {
			conn, err := ln.Accept()
			if err != nil {
				log.Printf("[mailsink] accept: %v", err)
				return
			}
			go handleConn(conn, st, port)
		}
	}()

	log.Printf("[mailsink] HTTP UI on %s", httpAddr)
	if err := http.ListenAndServe(httpAddr, httpHandler(st)); err != nil {
		log.Fatalf("[mailsink] http: %v", err)
	}
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

// smtpPath 从 "MAIL FROM:<a@b> BODY=8BITMIME" / "RCPT TO:<c@d>" 中取出邮箱地址。
func smtpPath(line string) string {
	i := strings.Index(line, ":")
	if i < 0 {
		return ""
	}
	rest := strings.TrimSpace(line[i+1:])
	if j := strings.Index(rest, ">"); j >= 0 {
		rest = rest[:j+1]
	}
	return strings.TrimSpace(strings.Trim(rest, "<>"))
}
