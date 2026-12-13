package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	_ "github.com/go-sql-driver/mysql"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/redis/go-redis/v9"
)

//go:embed seed_quiz.json
var seedQuizJSON []byte

type Store struct {
	DB          *sql.DB
	Redis       *redis.Client
	RedisPrefix string

	bclMu   sync.Mutex
	bclJTIs map[string]int64
}

func Open(ctx context.Context, mysqlDSN, redisURL, redisPrefix, migrationSQL string) (*Store, error) {
	db, err := sql.Open("mysql", mysqlDSN)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(25)
	db.SetMaxIdleConns(10)
	db.SetConnMaxLifetime(5 * time.Minute)

	var pingErr error
	for i := 0; i < 20; i++ {
		pingErr = db.PingContext(ctx)
		if pingErr == nil {
			break
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(500 * time.Millisecond):
		}
	}
	if pingErr != nil {
		return nil, fmt.Errorf("mysql ping failed: %w", pingErr)
	}

	var rdb *redis.Client
	if strings.TrimSpace(redisURL) != "" {
		opts, err := redis.ParseURL(redisURL)
		if err != nil {
			return nil, fmt.Errorf("invalid REDIS_URL: %w", err)
		}
		rdb = redis.NewClient(opts)
		if err := rdb.Ping(ctx).Err(); err != nil {
			return nil, fmt.Errorf("redis ping failed: %w", err)
		}
	}

	s := &Store{DB: db, Redis: rdb, RedisPrefix: redisPrefix}
	if err := s.migrate(ctx, migrationSQL); err != nil {
		return nil, err
	}
	if err := s.ensureColumn(ctx, "auth_sessions", "suspension_id", "ALTER TABLE auth_sessions ADD COLUMN suspension_id VARCHAR(48) NULL"); err != nil {
		return nil, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE auth_sessions s JOIN users u ON u.user_id = s.user_id
		SET s.revoked_at = UNIX_TIMESTAMP(), s.oidc_credentials_enc = NULL
		WHERE u.status = 'banned' AND s.revoked_at IS NULL AND s.suspension_id IS NULL`); err != nil {
		return nil, fmt.Errorf("revoke pre-suspension sessions: %w", err)
	}
	if err := s.ensureUsersUpgrade(ctx); err != nil {
		return nil, err
	}
	if err := s.ensurePostsUpgrade(ctx); err != nil {
		return nil, err
	}
	if err := s.ensureQuizUpgrade(ctx); err != nil {
		return nil, err
	}
	if err := s.ensureCoinTasksUpgrade(ctx); err != nil {
		return nil, err
	}
	if err := s.ensureTotpUpgrade(ctx); err != nil {
		return nil, err
	}
	if err := s.ensureTicketsChatUpgrade(ctx); err != nil {
		return nil, err
	}
	if err := s.seedDefaults(ctx); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) ensureColumn(ctx context.Context, table, col, ddl string) error {
	var n int
	err := s.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
		table, col,
	).Scan(&n)
	if err != nil {
		return fmt.Errorf("check %s.%s: %w", table, col, err)
	}
	if n == 0 {
		if _, err := s.DB.ExecContext(ctx, ddl); err != nil {
			return fmt.Errorf("upgrade %s.%s failed: %w", table, col, err)
		}
	}
	return nil
}

func (s *Store) ensureUsersUpgrade(ctx context.Context) error {
	if err := s.ensureColumn(ctx, "users", "is_admin", `ALTER TABLE users ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0`); err != nil {
		return err
	}
	return s.ensureColumn(ctx, "users", "home_decor", `ALTER TABLE users ADD COLUMN home_decor MEDIUMTEXT NOT NULL DEFAULT ('')`)
}

func (s *Store) ensureQuizUpgrade(ctx context.Context) error {
	qCols := []struct{ col, ddl string }{
		{"legacy_id", `ALTER TABLE quiz_questions ADD COLUMN legacy_id VARCHAR(64) NOT NULL DEFAULT ''`},
		{"q_type", `ALTER TABLE quiz_questions ADD COLUMN q_type ENUM('single','multi','bool','fill') NOT NULL DEFAULT 'single'`},
		{"img", `ALTER TABLE quiz_questions ADD COLUMN img VARCHAR(512) NOT NULL DEFAULT ''`},
		{"answer_json", `ALTER TABLE quiz_questions ADD COLUMN answer_json JSON NOT NULL DEFAULT (JSON_ARRAY())`},
		{"src_name", `ALTER TABLE quiz_questions ADD COLUMN src_name VARCHAR(120) NOT NULL DEFAULT ''`},
		{"src_url", `ALTER TABLE quiz_questions ADD COLUMN src_url VARCHAR(512) NOT NULL DEFAULT ''`},
		{"score", `ALTER TABLE quiz_questions ADD COLUMN score INT NOT NULL DEFAULT 1`},
		{"weight", `ALTER TABLE quiz_questions ADD COLUMN weight INT NOT NULL DEFAULT 1`},
		{"gate_kind", `ALTER TABLE quiz_questions ADD COLUMN gate_kind ENUM('optional','required','fixed') NOT NULL DEFAULT 'optional'`},
	}
	for _, c := range qCols {
		if err := s.ensureColumn(ctx, "quiz_questions", c.col, c.ddl); err != nil {
			return err
		}
	}
	aCols := []struct{ col, ddl string }{
		{"theme", `ALTER TABLE quiz_attempts ADD COLUMN theme VARCHAR(120) NOT NULL DEFAULT ''`},
		{"max_score", `ALTER TABLE quiz_attempts ADD COLUMN max_score INT NOT NULL DEFAULT 5`},
		{"pass_score", `ALTER TABLE quiz_attempts ADD COLUMN pass_score INT NOT NULL DEFAULT 4`},
	}
	for _, c := range aCols {
		if err := s.ensureColumn(ctx, "quiz_attempts", c.col, c.ddl); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) ensureCoinTasksUpgrade(ctx context.Context) error {
	// 运营任务「达成条件」列：condition_key 类型 + 数量 + 自定义描述/表达式。
	cols := []struct{ col, ddl string }{
		{"condition_key", `ALTER TABLE coin_tasks ADD COLUMN condition_key ENUM('none','post','comment','signin','profile','expr') NOT NULL DEFAULT 'none' AFTER recurring`},
		{"condition_count", `ALTER TABLE coin_tasks ADD COLUMN condition_count INT NOT NULL DEFAULT 1 AFTER condition_key`},
		{"condition_text", `ALTER TABLE coin_tasks ADD COLUMN condition_text VARCHAR(200) NOT NULL DEFAULT '' AFTER condition_count`},
	}
	for _, c := range cols {
		if err := s.ensureColumn(ctx, "coin_tasks", c.col, c.ddl); err != nil {
			return err
		}
	}
	// 老库的 condition_key 枚举不含 expr，幂等扩列。
	_, _ = s.DB.ExecContext(ctx, `ALTER TABLE coin_tasks MODIFY COLUMN condition_key ENUM('none','post','comment','signin','profile','expr') NOT NULL DEFAULT 'none'`)
	return nil
}

// ensureTotpUpgrade 为 App 两步验证（TOTP）补齐列：用户密钥/开关/确认时间与会话已验证标记。
func (s *Store) ensureTotpUpgrade(ctx context.Context) error {
	userCols := []struct{ col, ddl string }{
		{"totp_secret", `ALTER TABLE users ADD COLUMN totp_secret VARCHAR(160) NULL`},
		{"totp_enabled", `ALTER TABLE users ADD COLUMN totp_enabled TINYINT(1) NOT NULL DEFAULT 0`},
		{"totp_confirmed_at", `ALTER TABLE users ADD COLUMN totp_confirmed_at BIGINT NULL`},
	}
	for _, c := range userCols {
		if err := s.ensureColumn(ctx, "users", c.col, c.ddl); err != nil {
			return err
		}
	}
	// 密钥改为 AES-GCM 密文后约 84 字符；旧库列宽是 64，幂等放宽。
	var secretLen int
	if err := s.DB.QueryRowContext(ctx,
		`SELECT COALESCE(CHARACTER_MAXIMUM_LENGTH, 0) FROM INFORMATION_SCHEMA.COLUMNS
		 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'totp_secret'`,
	).Scan(&secretLen); err == nil && secretLen > 0 && secretLen < 160 {
		if _, err := s.DB.ExecContext(ctx, `ALTER TABLE users MODIFY COLUMN totp_secret VARCHAR(160) NULL`); err != nil {
			return fmt.Errorf("upgrade users.totp_secret width failed: %w", err)
		}
	}
	return s.ensureColumn(ctx, "auth_sessions", "totp_verified_at",
		`ALTER TABLE auth_sessions ADD COLUMN totp_verified_at BIGINT NULL`)
}

func (s *Store) ensurePostsUpgrade(ctx context.Context) error { // 对已存在的旧库做幂等升级，确保 posts 支持草稿、Tag、图片和评论计数
	_, _ = s.DB.ExecContext(ctx, `ALTER TABLE posts MODIFY COLUMN status ENUM('draft','active','hidden','deleted') NOT NULL DEFAULT 'active'`)
	_, _ = s.DB.ExecContext(ctx, `ALTER TABLE posts MODIFY COLUMN body MEDIUMTEXT NOT NULL`)
	cols := []struct {
		name string
		ddl  string
	}{
		{"tags_json", `ALTER TABLE posts ADD COLUMN tags_json JSON NOT NULL DEFAULT (JSON_ARRAY())`},
		{"images_json", `ALTER TABLE posts ADD COLUMN images_json JSON NOT NULL DEFAULT (JSON_ARRAY())`},
		{"comment_count", `ALTER TABLE posts ADD COLUMN comment_count INT NOT NULL DEFAULT 0`},
		{"updated_at", `ALTER TABLE posts ADD COLUMN updated_at BIGINT NOT NULL DEFAULT 0`},
	}
	for _, col := range cols {
		var n int
		err := s.DB.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'posts' AND COLUMN_NAME = ?`,
			col.name,
		).Scan(&n)
		if err == nil && n == 0 {
			if _, err := s.DB.ExecContext(ctx, col.ddl); err != nil {
				return fmt.Errorf("upgrade posts.%s failed: %w", col.name, err)
			}
		}
	}
	return nil
}

// ensureTicketsChatUpgrade 幂等升级 conversations.kind 支持 'ticket'，为 tickets 增加 conv_id 并平滑回填历史工单会话。
func (s *Store) ensureTicketsChatUpgrade(ctx context.Context) error {
	_, _ = s.DB.ExecContext(ctx, `ALTER TABLE conversations MODIFY COLUMN kind ENUM('dm','group','ticket') NOT NULL`)
	_, _ = s.DB.ExecContext(ctx, `ALTER TABLE conversations MODIFY COLUMN title VARCHAR(160) NOT NULL DEFAULT ''`)
	if err := s.ensureColumn(ctx, "tickets", "conv_id", `ALTER TABLE tickets ADD COLUMN conv_id VARCHAR(48) NULL`); err != nil {
		return err
	}
	if err := s.ensureColumn(ctx, "chat_members", "archived_at", `ALTER TABLE chat_members ADD COLUMN archived_at BIGINT NULL`); err != nil {
		return err
	}
	if err := s.ensureColumn(ctx, "chat_members", "deleted_at", `ALTER TABLE chat_members ADD COLUMN deleted_at BIGINT NULL`); err != nil {
		return err
	}
	if err := s.ensureColumn(ctx, "chat_members", "cleared_before", `ALTER TABLE chat_members ADD COLUMN cleared_before BIGINT NOT NULL DEFAULT 0`); err != nil {
		return err
	}

	// 回填没有 conv_id 的历史工单，确保每个工单都绑定一个专属的 ticket 会话
	rows, err := s.DB.QueryContext(ctx,
		`SELECT ticket_id, user_id, subject, created_at, updated_at FROM tickets WHERE conv_id IS NULL OR conv_id = ''`,
	)
	if err != nil {
		return nil
	}
	type legacyTicket struct {
		ticketID  string
		userID    string
		subject   string
		createdAt int64
		updatedAt int64
	}
	var legacy []legacyTicket
	for rows.Next() {
		var lt legacyTicket
		if err := rows.Scan(&lt.ticketID, &lt.userID, &lt.subject, &lt.createdAt, &lt.updatedAt); err == nil {
			legacy = append(legacy, lt)
		}
	}
	_ = rows.Close()
	if len(legacy) == 0 {
		return nil
	}

	// 查询现有活跃管理员，加入历史工单会话成员
	var adminIDs []string
	if aRows, err := s.DB.QueryContext(ctx,
		`SELECT DISTINCT u.user_id
		 FROM users u
		 LEFT JOIN rbac_user_roles ur ON ur.user_id = u.user_id
		 WHERE u.status <> 'deleted' AND u.status <> 'banned'
		   AND (u.is_admin = 1 OR ur.role_code IN ('super_admin', 'admin', 'moderator', 'support'))`,
	); err == nil {
		for aRows.Next() {
			var aid string
			if err := aRows.Scan(&aid); err == nil && aid != "" {
				adminIDs = append(adminIDs, aid)
			}
		}
		_ = aRows.Close()
	}

	for _, lt := range legacy {
		convID := id.MustNew(id.Conv)
		if _, err := s.DB.ExecContext(ctx,
			`INSERT INTO conversations (conv_id, kind, title, owner_user_id, dm_pair_key, created_at, updated_at)
			 VALUES (?, 'ticket', ?, ?, NULL, ?, ?)`,
			convID, lt.subject, lt.userID, lt.createdAt, lt.updatedAt,
		); err != nil {
			continue
		}
		_, _ = s.DB.ExecContext(ctx,
			`INSERT IGNORE INTO chat_members (conv_id, user_id, role, last_read_at, joined_at) VALUES (?, ?, 'owner', ?, ?)`,
			convID, lt.userID, lt.updatedAt, lt.createdAt,
		)
		for _, aid := range adminIDs {
			if aid == lt.userID {
				continue
			}
			_, _ = s.DB.ExecContext(ctx,
				`INSERT IGNORE INTO chat_members (conv_id, user_id, role, last_read_at, joined_at) VALUES (?, ?, 'admin', 0, ?)`,
				convID, aid, lt.createdAt,
			)
		}
		// 复制历史 ticket_messages 到 chat_messages
		if mRows, err := s.DB.QueryContext(ctx,
			`SELECT sender_user_id, body, created_at FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at ASC`,
			lt.ticketID,
		); err == nil {
			for mRows.Next() {
				var senderUID, body string
				var ts int64
				if err := mRows.Scan(&senderUID, &body, &ts); err == nil {
					_, _ = s.DB.ExecContext(ctx,
						`INSERT INTO chat_messages (msg_id, conv_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?)`,
						id.MustNew(id.Msg), convID, senderUID, body, ts,
					)
				}
			}
			_ = mRows.Close()
		}
		_, _ = s.DB.ExecContext(ctx, `UPDATE tickets SET conv_id = ? WHERE ticket_id = ?`, convID, lt.ticketID)
	}
	return nil
}

func (s *Store) Close() error {
	var err error
	if s.Redis != nil {
		_ = s.Redis.Close()
	}
	if s.DB != nil {
		err = s.DB.Close()
	}
	return err
}

func (s *Store) migrate(ctx context.Context, migrationSQL string) error {
	for _, stmt := range strings.Split(migrationSQL, ";") {
		q := strings.TrimSpace(stmt)
		if q == "" {
			continue
		}
		// 跳过纯注释片段
		nonComment := false
		for _, line := range strings.Split(q, "\n") {
			l := strings.TrimSpace(line)
			if l != "" && !strings.HasPrefix(l, "--") {
				nonComment = true
				break
			}
		}
		if !nonComment {
			continue
		}
		if _, err := s.DB.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("migration statement failed: %w", err)
		}
	}
	return nil
}

func (s *Store) seedDefaults(ctx context.Context) error {
	now := time.Now().Unix()
	defaults := map[string]string{
		"notice":            "",
		"registration_open": "1",
		"gate_optional":     "10",
		"gate_required":     "0",
		"gate_pass_score":   "8",
		"home_md":           "欢迎来到 **MTF群岛**——一个安全、友善、互助的中文跨性别社群名录与交流空间。\n\n登录认证与账号基础资料统一由 **MTF Auth**（`auth.mtf.mom`）托管。",
		"group_create_cost": "5",
	}
	for k, v := range defaults {
		_, err := s.DB.ExecContext(ctx,
			`INSERT IGNORE INTO site_config (k, v, updated_by, updated_at) VALUES (?, ?, 'system', ?)`,
			k, v, now,
		)
		if err != nil {
			return err
		}
	}

	// 将完整题库（MtF.wiki + 跨性别文化 + 二次元，205 道题）幂等播种入库；
	// 若旧库里只有早期的 6 道占位题（legacy_id = ''），自动清理占位题并替换为完整原版题库。
	var legacyCount int
	if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM quiz_questions WHERE legacy_id <> ''`).Scan(&legacyCount); err == nil && legacyCount == 0 {
		_, _ = s.DB.ExecContext(ctx, `DELETE FROM quiz_questions WHERE legacy_id = ''`)
		var items []struct {
			LegacyID    string   `json:"legacy_id"`
			Cat         string   `json:"cat"`
			Type        string   `json:"type"`
			Prompt      string   `json:"prompt"`
			Img         string   `json:"img"`
			Options     []string `json:"options"`
			Answer      []any    `json:"answer"`
			AnswerIndex int      `json:"answer_index"`
			Explanation string   `json:"explanation"`
			SrcName     string   `json:"src_name"`
			SrcURL      string   `json:"src_url"`
			Score       int      `json:"score"`
			Weight      int      `json:"weight"`
			GateKind    string   `json:"gate_kind"`
		}
		if err := json.Unmarshal(seedQuizJSON, &items); err == nil {
			for _, it := range items {
				qType := it.Type
				if qType == "" {
					qType = "single"
				}
				score := it.Score
				if score <= 0 {
					score = 1
				}
				weight := it.Weight
				if weight <= 0 {
					weight = 1
				}
				gateKind := it.GateKind
				if gateKind == "" {
					gateKind = "optional"
				}
				opts, _ := json.Marshal(it.Options)
				ans := it.Answer
				if len(ans) == 0 {
					ans = []any{it.AnswerIndex}
				}
				ansRaw, _ := json.Marshal(ans)
				_, _ = s.DB.ExecContext(ctx,
					`INSERT INTO quiz_questions (qst_id, legacy_id, theme, q_type, prompt, img, options_json, answer_json, answer_index, explanation, src_name, src_url, score, weight, gate_kind, status, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
					id.MustNew(id.Qst), it.LegacyID, it.Cat, qType, it.Prompt, it.Img, string(opts), string(ansRaw), it.AnswerIndex, it.Explanation, it.SrcName, it.SrcURL, score, weight, gateKind, now,
				)
			}
		}
	}
	return nil
}

// 长连接在转发事件和发送心跳前检查数据库，避免错过撤销广播后继续接收消息。
func (s *Store) StreamSessionActive(ctx context.Context, sessionID string) bool {
	var active bool
	err := s.DB.QueryRowContext(ctx, `SELECT revoked_at IS NULL AND expires_at > UNIX_TIMESTAMP()
        FROM auth_sessions WHERE session_id = ?`, sessionID).Scan(&active)
	return err == nil && active
}

func (s *Store) SessionRevokedKey(sessionID string) string {
	return s.RedisPrefix + "sess:revoked:" + sessionID
}

func (s *Store) MarkSessionRevoked(ctx context.Context, sessionID string, ttl time.Duration) {
	if s.Redis == nil || sessionID == "" {
		return
	}
	if ttl <= 0 {
		ttl = 30 * 24 * time.Hour
	}
	_ = s.Redis.Set(ctx, s.SessionRevokedKey(sessionID), "1", ttl).Err()
}

func (s *Store) IsSessionRevokedCached(ctx context.Context, sessionID string) bool {
	if s.Redis == nil || sessionID == "" {
		return false
	}
	v, err := s.Redis.Get(ctx, s.SessionRevokedKey(sessionID)).Result()
	return err == nil && v == "1"
}

// ClaimLogoutTokenJTI 记录 OIDC Back-Channel Logout Token 的 jti 防止重放攻击。
// 返回 true 表示首次收到该 jti，返回 false 表示该 jti 已被消费过（重放）。
func (s *Store) ClaimLogoutTokenJTI(ctx context.Context, issuer, jti string, ttl time.Duration) (bool, error) {
	issuer = strings.TrimRight(strings.TrimSpace(issuer), "/")
	jti = strings.TrimSpace(jti)
	if issuer == "" || jti == "" {
		return true, nil
	}
	if ttl <= 0 {
		ttl = 24 * time.Hour
	}
	sum := sha256.Sum256([]byte(issuer + "\x00" + jti))
	digest := hex.EncodeToString(sum[:])

	if s.Redis != nil {
		key := s.RedisPrefix + "oidc:bcl:jti:" + digest
		ok, err := s.Redis.SetNX(ctx, key, "1", ttl).Result()
		if err == nil {
			return ok, nil
		}
		// Redis 临时异常时降级到本地进程内存去重，不阻断正常注销
	}

	now := time.Now().Unix()
	exp := now + int64(ttl.Seconds())
	s.bclMu.Lock()
	defer s.bclMu.Unlock()
	if s.bclJTIs == nil {
		s.bclJTIs = make(map[string]int64)
	}
	if len(s.bclJTIs) > 4096 {
		for k, v := range s.bclJTIs {
			if v <= now {
				delete(s.bclJTIs, k)
			}
		}
	}
	if prevExp, exists := s.bclJTIs[digest]; exists && prevExp > now {
		return false, nil
	}
	s.bclJTIs[digest] = exp
	return true, nil
}

func (s *Store) Audit(ctx context.Context, actorID, action, target string) {
	_, _ = s.DB.ExecContext(ctx,
		`INSERT INTO audit_log (audit_id, actor_id, action, target, created_at) VALUES (?, ?, ?, ?, ?)`,
		id.MustNew(id.Aud), actorID, action, target, time.Now().Unix(),
	)
}

// AwardCoins 幂等发放鱼板币：唯一键 (user_id, reason, day_key) 保证同一 reason+dayKey
// 只会入账一次；重复领取返回 granted=false。返回是否发放成功与最新余额。
func (s *Store) AwardCoins(ctx context.Context, userID, reason string, delta int, dayKey string) (granted bool, balance int, err error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, 0, err
	}
	defer tx.Rollback()

	if err := tx.QueryRowContext(ctx, `SELECT coin_balance FROM users WHERE user_id = ? FOR UPDATE`, userID).Scan(&balance); err != nil {
		return false, 0, err
	}
	nextBal := balance + delta
	now := time.Now().Unix()
	_, err = tx.ExecContext(ctx,
		`INSERT INTO coin_txns (txn_id, user_id, delta, balance_after, reason, day_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		id.MustNew(id.Txn), userID, delta, nextBal, reason, dayKey, now)
	if err != nil {
		// 唯一键冲突 = 该奖励已领取过，按幂等成功返回。
		if strings.Contains(err.Error(), "Duplicate entry") {
			return false, balance, nil
		}
		return false, 0, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE users SET coin_balance = ?, updated_at = ? WHERE user_id = ?`, nextBal, now, userID); err != nil {
		return false, 0, err
	}
	if err := tx.Commit(); err != nil {
		return false, 0, err
	}
	return true, nextBal, nil
}
