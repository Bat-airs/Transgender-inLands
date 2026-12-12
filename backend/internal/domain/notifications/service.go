package notifications

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

const (
	CategoryInteraction = "interaction"
	CategorySocial      = "social"
	CategorySystem      = "system"
)

type Item struct {
	NotiID      string  `json:"noti_id"`
	UserID      string  `json:"user_id"`
	ActorUserID *string `json:"actor_user_id"`
	ActorName   *string `json:"actor_name"`
	ActorAvatar *string `json:"actor_avatar"`
	Category    string  `json:"category"`
	EventType   string  `json:"event_type"`
	Title       string  `json:"title"`
	Body        string  `json:"body"`
	Link        string  `json:"link"`
	TargetType  string  `json:"target_type"`
	TargetID    string  `json:"target_id"`
	IsRead      bool    `json:"is_read"`
	ReadAt      *int64  `json:"read_at"`
	CreatedAt   int64   `json:"created_at"`
}

type CreateInput struct {
	UserID      string
	ActorUserID string
	Category    string
	EventType   string
	Title       string
	Body        string
	Link        string
	TargetType  string
	TargetID    string
	AllowSelf   bool
}

type Service struct {
	Store *store.Store
	Hub   *Hub
}

func NewService(st *store.Store) *Service {
	return &Service{
		Store: st,
		Hub:   NewHub(st),
	}
}

// SanitizeLink 仅允许站内相对路径（以单斜杠开头），阻断开放重定向与危险协议。
func SanitizeLink(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" || !strings.HasPrefix(s, "/") || strings.HasPrefix(s, "//") {
		return ""
	}
	if len(s) > 250 {
		s = s[:250]
	}
	return s
}

func truncateRunes(s string, max int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= max {
		return string(r)
	}
	if max <= 1 {
		return string(r[:max])
	}
	return string(r[:max-1]) + "…"
}

func nsPtr(ns sql.NullString) *string {
	if !ns.Valid || strings.TrimSpace(ns.String) == "" {
		return nil
	}
	v := ns.String
	return &v
}

func normalizeCategory(cat string) string {
	switch strings.TrimSpace(cat) {
	case CategoryInteraction, CategorySocial, CategorySystem:
		return strings.TrimSpace(cat)
	default:
		return CategorySystem
	}
}

// ActorDisplayName 查询触发用户的显示昵称，查不到时回退为“一位岛民”。
func (s *Service) ActorDisplayName(ctx context.Context, userID string) string {
	if s == nil || s.Store == nil || !id.IsValid(userID, id.User) {
		return "一位岛民"
	}
	var dname, uname sql.NullString
	if err := s.Store.DB.QueryRowContext(ctx,
		`SELECT display_name, name FROM users WHERE user_id = ?`, userID,
	).Scan(&dname, &uname); err == nil {
		if dname.Valid && strings.TrimSpace(dname.String) != "" {
			return strings.TrimSpace(dname.String)
		}
		if uname.Valid && strings.TrimSpace(uname.String) != "" {
			return strings.TrimSpace(uname.String)
		}
	}
	return "一位岛民"
}

func (s *Service) UnreadCount(ctx context.Context, userID string) (int, error) {
	if s == nil || s.Store == nil || !id.IsValid(userID, id.User) {
		return 0, nil
	}
	var count int
	err := s.Store.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM notifications WHERE user_id = ? AND is_read = 0`,
		userID,
	).Scan(&count)
	return count, err
}

// Create 写入一条用户通知并实时推送至该用户的 SSE 通道。
func (s *Service) Create(ctx context.Context, in CreateInput) (*Item, error) {
	if s == nil || s.Store == nil || !id.IsValid(in.UserID, id.User) {
		return nil, nil
	}
	if !in.AllowSelf && in.ActorUserID != "" && in.ActorUserID == in.UserID {
		return nil, nil
	}

	title := truncateRunes(in.Title, 140)
	body := truncateRunes(in.Body, 500)
	if title == "" {
		return nil, nil
	}
	cat := normalizeCategory(in.Category)
	eventType := strings.TrimSpace(in.EventType)
	if eventType == "" {
		eventType = "system_notice"
	}
	link := SanitizeLink(in.Link)
	notiID := id.MustNew(id.Noti)
	now := time.Now().Unix()

	var actorArg sql.NullString
	if id.IsValid(in.ActorUserID, id.User) {
		actorArg = sql.NullString{String: in.ActorUserID, Valid: true}
	}

	_, err := s.Store.DB.ExecContext(ctx,
		`INSERT INTO notifications
		 (noti_id, user_id, actor_user_id, category, event_type, title, body, link, target_type, target_id, is_read, read_at, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
		notiID, in.UserID, actorArg, cat, eventType, title, body, link,
		truncateRunes(in.TargetType, 32), truncateRunes(in.TargetID, 48), now,
	)
	if err != nil {
		return nil, err
	}

	item := &Item{
		NotiID:     notiID,
		UserID:     in.UserID,
		Category:   cat,
		EventType:  eventType,
		Title:      title,
		Body:       body,
		Link:       link,
		TargetType: truncateRunes(in.TargetType, 32),
		TargetID:   truncateRunes(in.TargetID, 48),
		IsRead:     false,
		CreatedAt:  now,
	}

	if actorArg.Valid {
		aid := actorArg.String
		item.ActorUserID = &aid
		var dname, uname, avatar sql.NullString
		if err := s.Store.DB.QueryRowContext(ctx,
			`SELECT display_name, name, avatar FROM users WHERE user_id = ?`, aid,
		).Scan(&dname, &uname, &avatar); err == nil {
			name := nsPtr(dname)
			if name == nil {
				name = nsPtr(uname)
			}
			item.ActorName = name
			item.ActorAvatar = nsPtr(avatar)
		}
	}

	unread, _ := s.UnreadCount(ctx, in.UserID)
	if s.Hub != nil {
		s.Hub.Publish(ctx, []string{in.UserID}, "notification.new", map[string]any{
			"notification": item,
			"unread_count": unread,
		})
	}
	return item, nil
}
