package posts

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"strings"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/notifications"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
)

const maxMentionsPerText = 10

type MentionTarget struct {
	Token       string `json:"token"`
	UserID      string `json:"user_id"`
	Handle      string `json:"handle"`
	DisplayName string `json:"display_name"`
}

func isMentionBoundaryBefore(r rune) bool {
	if unicode.IsSpace(r) {
		return true
	}
	switch r {
	case '(', '[', '{', '<', '"', '\'', '（', '【', '「', '『', '《', ',', '.', '!', '?', ';', ':', '，', '。', '！', '？', '；', '：', '、', '/':
		return true
	default:
		return false
	}
}

func isMentionTokenRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' || r == '-' || r == '.'
}

// ExtractMentionTokens 从文本中提取去重后的 @提及 候选词（跳过邮箱中的 @ 与超长词）。
func ExtractMentionTokens(text string) []string {
	runes := []rune(text)
	seen := make(map[string]struct{})
	out := make([]string, 0)

	for i := 0; i < len(runes); i++ {
		if runes[i] != '@' {
			continue
		}
		if i > 0 && !isMentionBoundaryBefore(runes[i-1]) {
			continue
		}
		j := i + 1
		for j < len(runes) && isMentionTokenRune(runes[j]) && (j-(i+1)) < 40 {
			j++
		}
		raw := strings.TrimRight(string(runes[i+1:j]), ".,;:!?")
		if raw == "" {
			continue
		}
		key := strings.ToLower(raw)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, raw)
		if len(out) >= maxMentionsPerText {
			break
		}
	}
	return out
}

// ResolveMentions 批量解析文本中的 @提及 目标，映射到真实用户 user_id / handle / display_name。
func (h *Handler) ResolveMentions(ctx context.Context, text string) []MentionTarget {
	tokens := ExtractMentionTokens(text)
	if len(tokens) == 0 || h == nil || h.Store == nil {
		return []MentionTarget{}
	}

	out := make([]MentionTarget, 0, len(tokens))
	seenUsers := make(map[string]struct{})

	for _, tok := range tokens {
		var uid string
		var name, dname sql.NullString
		var err error
		if id.IsValid(tok, id.User) {
			err = h.Store.DB.QueryRowContext(ctx,
				`SELECT user_id, name, display_name FROM users WHERE user_id = ? AND status NOT IN ('deleted', 'banned') LIMIT 1`,
				tok,
			).Scan(&uid, &name, &dname)
		} else {
			err = h.Store.DB.QueryRowContext(ctx,
				`SELECT user_id, name, display_name FROM users
				 WHERE status NOT IN ('deleted', 'banned')
				   AND (LOWER(name) = LOWER(?) OR display_name = ?)
				 ORDER BY CASE WHEN LOWER(name) = LOWER(?) THEN 0 ELSE 1 END
				 LIMIT 1`,
				tok, tok, tok,
			).Scan(&uid, &name, &dname)
		}
		if err != nil || uid == "" {
			continue
		}
		if _, dup := seenUsers[uid]; dup {
			continue
		}
		seenUsers[uid] = struct{}{}

		handle := strings.TrimSpace(name.String)
		if handle == "" {
			handle = uid
		}
		display := strings.TrimSpace(dname.String)
		if display == "" {
			display = handle
		}
		out = append(out, MentionTarget{
			Token:       tok,
			UserID:      uid,
			Handle:      handle,
			DisplayName: display,
		})
	}
	return out
}

// notifyMentions 给被 @ 到的成员推送站内通知，自动跳过发帖/评论者本人与已收到回复通知的用户。
func (h *Handler) notifyMentions(
	ctx context.Context,
	actorUserID string,
	text string,
	postID string,
	targetType string,
	targetID string,
	contextLabel string,
	skipUserIDs ...string,
) {
	if h == nil || h.Notif == nil {
		return
	}
	mentions := h.ResolveMentions(ctx, text)
	if len(mentions) == 0 {
		return
	}
	skip := map[string]bool{actorUserID: true}
	for _, s := range skipUserIDs {
		if s != "" {
			skip[s] = true
		}
	}
	actorName := h.Notif.ActorDisplayName(ctx, actorUserID)
	for _, m := range mentions {
		if skip[m.UserID] {
			continue
		}
		skip[m.UserID] = true
		_, _ = h.Notif.Create(ctx, notifications.CreateInput{
			UserID:      m.UserID,
			ActorUserID: actorUserID,
			Category:    notifications.CategoryInteraction,
			EventType:   "mention",
			Title:       fmt.Sprintf("%s 在%s中提到了你", actorName, contextLabel),
			Body:        text,
			Link:        "/feed/" + postID,
			TargetType:  targetType,
			TargetID:    targetID,
		})
	}
}

// GET /backend-api/users/mentions?q= (登录用户搜索可 @ 成员候选)
func (h *Handler) SearchMentionUsers(c *gin.Context) {
	q := strings.TrimSpace(strings.TrimPrefix(c.Query("q"), "@"))
	ctx := c.Request.Context()

	var rows *sql.Rows
	var err error
	if q == "" {
		rows, err = h.Store.DB.QueryContext(ctx,
			`SELECT user_id, name, display_name, avatar
			 FROM users
			 WHERE status NOT IN ('deleted', 'banned')
			 ORDER BY updated_at DESC
			 LIMIT 8`,
		)
	} else {
		pattern := "%" + q + "%"
		prefix := q + "%"
		rows, err = h.Store.DB.QueryContext(ctx,
			`SELECT user_id, name, display_name, avatar
			 FROM users
			 WHERE status NOT IN ('deleted', 'banned')
			   AND (LOWER(COALESCE(name, '')) LIKE LOWER(?) OR LOWER(COALESCE(display_name, '')) LIKE LOWER(?))
			 ORDER BY
			   CASE
			     WHEN LOWER(COALESCE(name, '')) LIKE LOWER(?) THEN 0
			     WHEN LOWER(COALESCE(display_name, '')) LIKE LOWER(?) THEN 1
			     ELSE 2
			   END,
			   updated_at DESC
			 LIMIT 8`,
			pattern, pattern, prefix, prefix,
		)
	}
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	users := make([]gin.H, 0)
	for rows.Next() {
		var uid string
		var name, dname, avatar sql.NullString
		if err := rows.Scan(&uid, &name, &dname, &avatar); err == nil {
			handle := strings.TrimSpace(name.String)
			if handle == "" {
				handle = uid
			}
			display := strings.TrimSpace(dname.String)
			if display == "" {
				display = handle
			}
			users = append(users, gin.H{
				"user_id":      uid,
				"handle":       handle,
				"display_name": display,
				"avatar":       nsPtr(avatar),
			})
		}
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"users": users})
}
