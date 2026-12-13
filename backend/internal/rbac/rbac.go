package rbac

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

// 角色编码（稳定标识）
const (
	RoleRootAdmin   = "rootadmin"
	RoleSuperAdmin  = "superadmin"
	RoleAdmin       = "admin"
	RoleReviewer    = "reviewer"
	RoleMember      = "member"
	RolePendingGate = "pending_gate"
)

// 权限编码（稳定标识）
const (
	// 基础权限（含 pending_gate 未过门禁用户）
	PermAuthSessionManage = "auth:session:manage"
	PermProfileReadSelf   = "profile:read:self"
	PermGateQuizTake      = "gate:quiz:take"
	PermTicketsUse        = "tickets:use"

	// 门禁解锁权限（member 及以上角色拥有）
	PermProfileWriteSelf = "profile:write:self"
	PermPostsWrite       = "posts:write"
	PermFilesUpload      = "files:upload"
	PermMeetUse          = "meet:use"
	PermSocialUse        = "social:use"
	PermChatUse          = "chat:use"
	PermCoinsUse         = "coins:use"

	// 后台分级权限（对齐原版 legacy-workers/src/perms.js）
	PermAdminAccess     = "admin:access"
	PermAdminReview     = "admin:review"
	PermAdminContent    = "admin:content"
	PermAdminUsers      = "admin:users"
	PermAdminOps        = "admin:ops"
	PermAdminSystem     = "admin:system"
	PermAdminRBACManage = "admin:rbac:manage"
	PermAdminRBACRoot   = "admin:rbac:root"
)

const (
	LevelRootAdmin   = 0
	LevelSuperAdmin  = 1
	LevelAdmin       = 2
	LevelReviewer    = 3
	LevelMember      = 10
	LevelPendingGate = 20

	cacheTTL = 30 * time.Second
)

type RoleSpec struct {
	Code        string   `json:"role_code"`
	Name        string   `json:"name"`
	Level       int      `json:"level"`
	Description string   `json:"description"`
	Permissions []string `json:"permissions"`
}

type PermissionSpec struct {
	Code        string `json:"perm_code"`
	Category    string `json:"category"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

// AllPermissions 定义全站原子权限点清单。
var AllPermissions = []PermissionSpec{
	{Code: PermAuthSessionManage, Category: "auth", Name: "会话管理", Description: "查看与注销个人登录会话"},
	{Code: PermProfileReadSelf, Category: "profile", Name: "查看自身资料", Description: "查看自己的资料、准入状态与账号信息"},
	{Code: PermGateQuizTake, Category: "gate", Name: "准入答题", Description: "抽取与提交准入测试试卷"},
	{Code: PermTicketsUse, Category: "tickets", Name: "工单支持", Description: "提交与查看个人支持/申诉工单"},

	{Code: PermProfileWriteSelf, Category: "profile", Name: "编辑个人资料", Description: "修改岛内资料、个人主页与紧急隐身"},
	{Code: PermPostsWrite, Category: "posts", Name: "广场发帖与评论", Description: "发布/编辑/删除帖子、评论与草稿"},
	{Code: PermFilesUpload, Category: "posts", Name: "上传媒体附件", Description: "上传帖子图片或媒体文件"},
	{Code: PermMeetUse, Category: "meet", Name: "漂流瓶", Description: "浏览、投放与捞回漂流瓶"},
	{Code: PermSocialUse, Category: "social", Name: "好友与举报", Description: "发送好友申请、查看好友与提交举报"},
	{Code: PermChatUse, Category: "chat", Name: "消息聊天", Description: "发起私信、收发聊天消息与订阅实时流"},
	{Code: PermCoinsUse, Category: "coins", Name: "鱼板币与签到", Description: "查看鱼板币余额流水与每日签到"},

	{Code: PermAdminAccess, Category: "admin", Name: "进入管理后台", Description: "访问管理后台概览与只读面板"},
	{Code: PermAdminReview, Category: "admin", Name: "审核中心", Description: "处理资料审核与举报分诊"},
	{Code: PermAdminContent, Category: "admin", Name: "内容巡查", Description: "管理广场内容与主页巡查"},
	{Code: PermAdminUsers, Category: "admin", Name: "用户与工单管理", Description: "调整用户状态、审核标记与回复工单"},
	{Code: PermAdminOps, Category: "admin", Name: "题库运营", Description: "查看与维护准入题库"},
	{Code: PermAdminSystem, Category: "admin", Name: "站点系统配置", Description: "修改站点公告、注册开关与门禁抽题规则"},
	{Code: PermAdminRBACManage, Category: "rbac", Name: "角色权限管理", Description: "管理普通用户、审核员与管理员的角色分配"},
	{Code: PermAdminRBACRoot, Category: "rbac", Name: "超管账号管理", Description: "授予或撤销超级管理员（rootadmin）角色"},
}

var (
	pendingGatePerms = []string{
		PermAuthSessionManage,
		PermProfileReadSelf,
		PermGateQuizTake,
		PermTicketsUse,
	}
	memberPerms = append(append([]string(nil), pendingGatePerms...),
		PermProfileWriteSelf,
		PermPostsWrite,
		PermFilesUpload,
		PermMeetUse,
		PermSocialUse,
		PermChatUse,
		PermCoinsUse,
	)
	staffPerms = append(append([]string(nil), memberPerms...),
		PermAdminAccess,
		PermAdminReview,
		PermAdminContent,
		PermAdminUsers,
		PermAdminOps,
		PermAdminSystem,
	)
	// 审核员只做「看 + 审」：不进用户管理、不改站点配置、不发全站通知。
	reviewerPerms = append(append([]string(nil), memberPerms...),
		PermAdminAccess,
		PermAdminReview,
		PermAdminContent,
	)
	superAdminPerms = append(append([]string(nil), staffPerms...),
		PermAdminRBACManage,
	)
	rootAdminPerms = append(append([]string(nil), superAdminPerms...),
		PermAdminRBACRoot,
	)
)

// AllRoles 定义全站系统角色与默认权限矩阵。
var AllRoles = []RoleSpec{
	{
		Code:        RoleRootAdmin,
		Name:        "超级管理员",
		Level:       LevelRootAdmin,
		Description: "岛主，拥有全站及超管角色管理权限",
		Permissions: rootAdminPerms,
	},
	{
		Code:        RoleSuperAdmin,
		Name:        "高级管理员",
		Level:       LevelSuperAdmin,
		Description: "拥有全部业务管理权限，可管理管理员/审核员及成员角色",
		Permissions: superAdminPerms,
	},
	{
		Code:        RoleAdmin,
		Name:        "管理员",
		Level:       LevelAdmin,
		Description: "日常运营全集权限，不能管理后台角色",
		Permissions: staffPerms,
	},
	{
		Code:        RoleReviewer,
		Name:        "审核员",
		Level:       LevelReviewer,
		Description: "内容审核与只读后台：不含用户管理、系统配置与全站通知",
		Permissions: reviewerPerms,
	},
	{
		Code:        RoleMember,
		Name:        "群岛成员",
		Level:       LevelMember,
		Description: "通过准入答题的正式成员，解锁全部社区互动能力",
		Permissions: memberPerms,
	},
	{
		Code:        RolePendingGate,
		Name:        "待准入成员",
		Level:       LevelPendingGate,
		Description: "尚未通过准入答题的新成员，仅允许浏览公开内容、答题与提交工单",
		Permissions: pendingGatePerms,
	},
}

var roleSpecByCode = func() map[string]RoleSpec {
	m := make(map[string]RoleSpec, len(AllRoles))
	for _, r := range AllRoles {
		m[r.Code] = r
	}
	return m
}()

var gateProtectedPerms = map[string]bool{
	PermProfileWriteSelf: true,
	PermPostsWrite:       true,
	PermFilesUpload:      true,
	PermMeetUse:          true,
	PermSocialUse:        true,
	PermChatUse:          true,
	PermCoinsUse:         true,
}

func IsValidRole(code string) bool {
	_, ok := roleSpecByCode[code]
	return ok
}

func IsAdminRole(code string) bool {
	spec, ok := roleSpecByCode[code]
	return ok && spec.Level <= LevelReviewer
}

func IsGatePermission(perm string) bool {
	return gateProtectedPerms[perm]
}

// Snapshot 表示某个用户当前的实时授权快照。
type Snapshot struct {
	UserID      string   `json:"user_id"`
	Roles       []string `json:"roles"`
	Permissions []string `json:"permissions"`
	MinLevel    int      `json:"min_level"`
	IsAdmin     bool     `json:"is_admin"`
	GatePassed  bool     `json:"gate_passed"`
}

func (s *Snapshot) HasPermission(perm string) bool {
	if s == nil {
		return false
	}
	return slices.Contains(s.Permissions, perm)
}

func (s *Snapshot) HasRole(role string) bool {
	if s == nil {
		return false
	}
	return slices.Contains(s.Roles, role)
}

// NormalizeRoleSet 对角色列表去重、按层级升序排序；持有 member 或任意后台角色时自动清理 pending_gate。
func NormalizeRoleSet(roles []string) ([]string, error) {
	seen := make(map[string]bool, len(roles))
	out := make([]string, 0, len(roles))
	hasGateUnlock := false
	for _, raw := range roles {
		code := strings.TrimSpace(raw)
		if code == "" {
			continue
		}
		if !IsValidRole(code) {
			return nil, fmt.Errorf("未知角色编码：%s", code)
		}
		if seen[code] {
			continue
		}
		seen[code] = true
		if code == RoleMember || IsAdminRole(code) {
			hasGateUnlock = true
		}
		out = append(out, code)
	}
	if hasGateUnlock {
		filtered := make([]string, 0, len(out))
		for _, c := range out {
			if c != RolePendingGate {
				filtered = append(filtered, c)
			}
		}
		out = filtered
	}
	if len(out) == 0 {
		out = []string{RolePendingGate}
	}
	sort.Slice(out, func(i, j int) bool {
		li, lj := roleSpecByCode[out[i]].Level, roleSpecByCode[out[j]].Level
		if li != lj {
			return li < lj
		}
		return out[i] < out[j]
	})
	return out, nil
}

func minLevelOf(roles []string) int {
	best := LevelPendingGate
	for _, c := range roles {
		if spec, ok := roleSpecByCode[c]; ok && spec.Level < best {
			best = spec.Level
		}
	}
	return best
}

// MinLevelOf 返回用户当前角色里的最高权限层级（数字越小权限越大）。
func (s *Service) MinLevelOf(ctx context.Context, userID string) (int, error) {
	roles, err := s.ListUserRoles(ctx, userID)
	if err != nil {
		return LevelPendingGate, err
	}
	return minLevelOf(roles), nil
}

// CanManageRoleChange 校验角色分配操作是否满足权限分级、防越权、防自锁与保底 rootadmin 规则。
func CanManageRoleChange(actor *Snapshot, targetUserID string, targetCurrentRoles, targetNextRoles []string, rootAdminCount int) error {
	if actor == nil || !actor.HasPermission(PermAdminRBACManage) {
		return errors.New("只有超级管理员 / 高级管理员可以管理角色权限")
	}
	if actor.UserID == targetUserID {
		return errors.New("不能修改自己的角色权限，以防自锁")
	}

	curNorm, _ := NormalizeRoleSet(targetCurrentRoles)
	nextNorm, err := NormalizeRoleSet(targetNextRoles)
	if err != nil {
		return err
	}

	curHasRoot := slices.Contains(curNorm, RoleRootAdmin)
	nextHasRoot := slices.Contains(nextNorm, RoleRootAdmin)
	canTouchRoot := actor.HasPermission(PermAdminRBACRoot)

	if (curHasRoot || nextHasRoot) && !canTouchRoot {
		return errors.New("只有超级管理员（rootadmin）可以操作超级管理员角色")
	}
	if curHasRoot && !nextHasRoot && rootAdminCount <= 1 {
		return errors.New("至少要保留一个超级管理员（rootadmin）")
	}

	// 非 rootadmin（如 superadmin）只能管理严格低于自己层级的目标，且不能赋予不低于自己层级的角色
	if !canTouchRoot {
		targetCurLevel := minLevelOf(curNorm)
		if targetCurLevel <= actor.MinLevel {
			return errors.New("无法修改同级或更高级别管理员的角色")
		}
		for _, r := range nextNorm {
			if roleSpecByCode[r].Level <= actor.MinLevel {
				return fmt.Errorf("当前权限不足以授予角色 %s", r)
			}
		}
	}
	return nil
}

// Service 封装 RBAC 持久化读写与 Redis 缓存管理。
type Service struct {
	Store *store.Store
}

func NewService(st *store.Store) *Service {
	return &Service{Store: st}
}

func (s *Service) cacheKey(userID string) string {
	return s.Store.RedisPrefix + "rbac:user:" + userID
}

func (s *Service) InvalidateUser(ctx context.Context, userID string) {
	if s == nil || s.Store == nil || s.Store.Redis == nil || userID == "" {
		return
	}
	_ = s.Store.Redis.Del(ctx, s.cacheKey(userID)).Err()
}

// EnsureSeeded 幂等播种系统角色、权限映射，并为存量用户平滑回填初始角色。
func (s *Service) EnsureSeeded(ctx context.Context) error {
	now := time.Now().Unix()

	for _, r := range AllRoles {
		if _, err := s.Store.DB.ExecContext(ctx,
			`INSERT INTO rbac_roles (role_code, name, level, is_system, description, created_at)
			 VALUES (?, ?, ?, 1, ?, ?)
			 ON DUPLICATE KEY UPDATE name = VALUES(name), level = VALUES(level), description = VALUES(description)`,
			r.Code, r.Name, r.Level, r.Description, now,
		); err != nil {
			return fmt.Errorf("seed rbac_roles(%s): %w", r.Code, err)
		}
	}

	for _, p := range AllPermissions {
		if _, err := s.Store.DB.ExecContext(ctx,
			`INSERT INTO rbac_permissions (perm_code, category, name, description)
			 VALUES (?, ?, ?, ?)
			 ON DUPLICATE KEY UPDATE category = VALUES(category), name = VALUES(name), description = VALUES(description)`,
			p.Code, p.Category, p.Name, p.Description,
		); err != nil {
			return fmt.Errorf("seed rbac_permissions(%s): %w", p.Code, err)
		}
	}

	for _, r := range AllRoles {
		// 代码矩阵是系统角色的唯一真源：先清掉库里多出来的历史权限（例如
		// 早期 reviewer 与 admin 完全同权），再按矩阵写入（2026-12-13 审计 §6）。
		if _, err := s.Store.DB.ExecContext(ctx,
			`DELETE FROM rbac_role_permissions WHERE role_code = ?`, r.Code,
		); err != nil {
			return fmt.Errorf("reset rbac_role_permissions(%s): %w", r.Code, err)
		}
		for _, perm := range r.Permissions {
			if _, err := s.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_role_permissions (role_code, perm_code) VALUES (?, ?)`,
				r.Code, perm,
			); err != nil {
				return fmt.Errorf("seed rbac_role_permissions(%s,%s): %w", r.Code, perm, err)
			}
		}
	}

	// 存量用户平滑回填：
	// 1) users.is_admin = 1 且尚无任意后台角色 -> 授予 rootadmin + member
	rows, err := s.Store.DB.QueryContext(ctx, `SELECT user_id, is_admin, gate_passed, status FROM users WHERE status <> 'deleted'`)
	if err != nil {
		return fmt.Errorf("backfill rbac users query: %w", err)
	}
	defer rows.Close()

	type userRow struct {
		userID     string
		isAdmin    bool
		gatePassed bool
		status     string
	}
	var users []userRow
	for rows.Next() {
		var u userRow
		if err := rows.Scan(&u.userID, &u.isAdmin, &u.gatePassed, &u.status); err == nil {
			users = append(users, u)
		}
	}

	for _, u := range users {
		var existingCount int
		_ = s.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM rbac_user_roles WHERE user_id = ?`, u.userID).Scan(&existingCount)
		if existingCount == 0 {
			if u.isAdmin {
				_, _ = s.Store.DB.ExecContext(ctx,
					`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'system', 'backfill_admin', ?)`,
					u.userID, RoleRootAdmin, now,
				)
				_, _ = s.Store.DB.ExecContext(ctx,
					`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'system', 'backfill_admin_member', ?)`,
					u.userID, RoleMember, now,
				)
			} else if u.gatePassed || u.status == "active" {
				_, _ = s.Store.DB.ExecContext(ctx,
					`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'system', 'backfill_member', ?)`,
					u.userID, RoleMember, now,
				)
			} else {
				_, _ = s.Store.DB.ExecContext(ctx,
					`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'system', 'backfill_pending_gate', ?)`,
					u.userID, RolePendingGate, now,
				)
			}
			continue
		}
		// 若库中 is_admin=1 但尚无后台角色，补授 admin
		if u.isAdmin {
			var adminRoleCount int
			_ = s.Store.DB.QueryRowContext(ctx,
				`SELECT COUNT(*) FROM rbac_user_roles ur JOIN rbac_roles r ON r.role_code = ur.role_code WHERE ur.user_id = ? AND r.level <= ?`,
				u.userID, LevelReviewer,
			).Scan(&adminRoleCount)
			if adminRoleCount == 0 {
				_, _ = s.Store.DB.ExecContext(ctx,
					`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'system', 'sync_admin', ?)`,
					u.userID, RoleAdmin, now,
				)
			}
		}
		if u.gatePassed {
			_, _ = s.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'system', 'sync_gate_passed', ?)`,
				u.userID, RoleMember, now,
			)
			_, _ = s.Store.DB.ExecContext(ctx,
				`DELETE FROM rbac_user_roles WHERE user_id = ? AND role_code = ?`,
				u.userID, RolePendingGate,
			)
		}
	}
	return nil
}

// ResolveUser 加载用户的实时 RBAC 授权快照（带 30 秒 Redis 短缓存）。
func (s *Service) ResolveUser(ctx context.Context, userID string) (*Snapshot, error) {
	if userID == "" {
		return nil, errors.New("empty user_id")
	}

	if s.Store.Redis != nil {
		if raw, err := s.Store.Redis.Get(ctx, s.cacheKey(userID)).Result(); err == nil && raw != "" {
			var snap Snapshot
			if json.Unmarshal([]byte(raw), &snap) == nil && snap.UserID == userID {
				return &snap, nil
			}
		}
	}

	roles, err := s.ListUserRoles(ctx, userID)
	if err != nil {
		return nil, err
	}
	if len(roles) == 0 {
		// 兜底检查 users 兼容字段
		var isAdmin, gatePassed bool
		if qErr := s.Store.DB.QueryRowContext(ctx, `SELECT is_admin, gate_passed FROM users WHERE user_id = ?`, userID).Scan(&isAdmin, &gatePassed); qErr == nil {
			if isAdmin {
				roles = []string{RoleAdmin, RoleMember}
			} else if gatePassed {
				roles = []string{RoleMember}
			} else {
				roles = []string{RolePendingGate}
			}
		} else {
			roles = []string{RolePendingGate}
		}
	}

	permSet := make(map[string]bool)
	placeholders := make([]string, len(roles))
	args := make([]any, len(roles))
	for i, r := range roles {
		placeholders[i] = "?"
		args[i] = r
	}
	rows, err := s.Store.DB.QueryContext(ctx,
		`SELECT DISTINCT perm_code FROM rbac_role_permissions WHERE role_code IN (`+strings.Join(placeholders, ",")+`)`,
		args...,
	)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var p string
			if rows.Scan(&p) == nil {
				permSet[p] = true
			}
		}
	}

	perms := make([]string, 0, len(permSet))
	for p := range permSet {
		perms = append(perms, p)
	}
	sort.Strings(perms)

	minLevel := minLevelOf(roles)
	isAdmin := minLevel <= LevelReviewer
	gatePassed := isAdmin || slices.Contains(roles, RoleMember)

	snap := &Snapshot{
		UserID:      userID,
		Roles:       roles,
		Permissions: perms,
		MinLevel:    minLevel,
		IsAdmin:     isAdmin,
		GatePassed:  gatePassed,
	}

	if s.Store.Redis != nil {
		if encoded, err := json.Marshal(snap); err == nil {
			_ = s.Store.Redis.Set(ctx, s.cacheKey(userID), string(encoded), cacheTTL).Err()
		}
	}
	return snap, nil
}

func (s *Service) ListUserRoles(ctx context.Context, userID string) ([]string, error) {
	rows, err := s.Store.DB.QueryContext(ctx,
		`SELECT ur.role_code
		 FROM rbac_user_roles ur
		 JOIN rbac_roles r ON r.role_code = ur.role_code
		 WHERE ur.user_id = ?
		 ORDER BY r.level ASC, ur.role_code ASC`,
		userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]string, 0, 2)
	for rows.Next() {
		var code string
		if rows.Scan(&code) == nil {
			out = append(out, code)
		}
	}
	return out, nil
}

// PromoteGatePassedTx 在事务内将用户从 pending_gate 晋升为 member（通过准入答题时调用）。
func (s *Service) PromoteGatePassedTx(ctx context.Context, tx *sql.Tx, userID, actorID, reason string) error {
	now := time.Now().Unix()
	if _, err := tx.ExecContext(ctx,
		`UPDATE users SET gate_passed = 1, updated_at = ? WHERE user_id = ?`,
		now, userID,
	); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, ?, ?, ?)`,
		userID, RoleMember, actorID, reason, now,
	); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM rbac_user_roles WHERE user_id = ? AND role_code = ?`,
		userID, RolePendingGate,
	); err != nil {
		return err
	}
	return nil
}

// EnsureInitialRoles 为新注册或 OIDC 登录用户确保初始角色并同步 OIDC 管理员标记。
func (s *Service) EnsureInitialRoles(ctx context.Context, userID string, hasOidcAdminClaim bool, oidcAdmin bool) error {
	now := time.Now().Unix()
	curRoles, err := s.ListUserRoles(ctx, userID)
	if err != nil {
		return err
	}
	if len(curRoles) == 0 {
		if hasOidcAdminClaim && oidcAdmin {
			// 若全站尚无任何 rootadmin，首位 OIDC 管理员授予 rootadmin；否则授予 admin
			rootCount, _ := s.CountRootAdmins(ctx)
			adminRole := RoleAdmin
			if rootCount == 0 {
				adminRole = RoleRootAdmin
			}
			_, _ = s.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'oidc', 'oidc_admin_init', ?)`,
				userID, adminRole, now,
			)
			_, _ = s.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'oidc', 'oidc_admin_member', ?)`,
				userID, RoleMember, now,
			)
			_, _ = s.Store.DB.ExecContext(ctx,
				`UPDATE users SET is_admin = 1, gate_passed = 1, updated_at = ? WHERE user_id = ?`,
				now, userID,
			)
		} else {
			_, _ = s.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'system', 'signup_default', ?)`,
				userID, RolePendingGate, now,
			)
		}
		s.InvalidateUser(ctx, userID)
		return nil
	}

	// 已有用户：仅当 OIDC 明确携带管理员声明时同步升降级（若本地已是 rootadmin/superadmin 则保留更高级别）
	if hasOidcAdminClaim {
		hasAnyAdmin := false
		for _, r := range curRoles {
			if IsAdminRole(r) {
				hasAnyAdmin = true
				break
			}
		}
		if oidcAdmin && !hasAnyAdmin {
			rootCount, _ := s.CountRootAdmins(ctx)
			adminRole := RoleAdmin
			if rootCount == 0 {
				adminRole = RoleRootAdmin
			}
			_, _ = s.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'oidc', 'oidc_admin_sync', ?)`,
				userID, adminRole, now,
			)
			_, _ = s.Store.DB.ExecContext(ctx,
				`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'oidc', 'oidc_admin_member', ?)`,
				userID, RoleMember, now,
			)
			_, _ = s.Store.DB.ExecContext(ctx,
				`DELETE FROM rbac_user_roles WHERE user_id = ? AND role_code = ?`,
				userID, RolePendingGate,
			)
			_, _ = s.Store.DB.ExecContext(ctx,
				`UPDATE users SET is_admin = 1, gate_passed = 1, updated_at = ? WHERE user_id = ?`,
				now, userID,
			)
			s.InvalidateUser(ctx, userID)
		}
	}
	return nil
}

// EnsureBootstrapAdmin 在库内尚无任何 rootadmin 时，把首次以 BOOTSTRAP_ADMIN_EMAIL 注册的用户
// 直接提升为 rootadmin + member（跳过准入门禁），保证新部署立刻有人能进管理后台。
// 已有 rootadmin 时为空操作，避免重复提权。
func (s *Service) EnsureBootstrapAdmin(ctx context.Context, userID string) error {
	rootCount, err := s.CountRootAdmins(ctx)
	if err != nil {
		return err
	}
	if rootCount > 0 {
		return nil
	}
	now := time.Now().Unix()
	if _, err := s.Store.DB.ExecContext(ctx,
		`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'bootstrap', 'bootstrap_admin', ?)`,
		userID, RoleRootAdmin, now,
	); err != nil {
		return err
	}
	if _, err := s.Store.DB.ExecContext(ctx,
		`INSERT IGNORE INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, 'bootstrap', 'bootstrap_admin_member', ?)`,
		userID, RoleMember, now,
	); err != nil {
		return err
	}
	if _, err := s.Store.DB.ExecContext(ctx,
		`UPDATE users SET is_admin = 1, gate_passed = 1, updated_at = ? WHERE user_id = ?`,
		now, userID,
	); err != nil {
		return err
	}
	_, _ = s.Store.DB.ExecContext(ctx,
		`DELETE FROM rbac_user_roles WHERE user_id = ? AND role_code = ?`,
		userID, RolePendingGate,
	)
	s.InvalidateUser(ctx, userID)
	s.Store.Audit(ctx, userID, "bootstrap_admin", "email")
	return nil
}

func (s *Service) CountRootAdmins(ctx context.Context) (int, error) {
	var n int
	err := s.Store.DB.QueryRowContext(ctx,
		`SELECT COUNT(DISTINCT ur.user_id)
		 FROM rbac_user_roles ur
		 JOIN users u ON u.user_id = ur.user_id
		 WHERE ur.role_code = ? AND u.status <> 'deleted'`,
		RoleRootAdmin,
	).Scan(&n)
	return n, err
}

// SetUserRoles 在事务内替换目标用户的角色集合，同步 users.is_admin / users.gate_passed 并清理缓存。
func (s *Service) SetUserRoles(ctx context.Context, actor *Snapshot, targetUserID string, requestedRoles []string, reason string) (*Snapshot, error) {
	curRoles, err := s.ListUserRoles(ctx, targetUserID)
	if err != nil {
		return nil, err
	}
	rootCount, err := s.CountRootAdmins(ctx)
	if err != nil {
		return nil, err
	}
	if err := CanManageRoleChange(actor, targetUserID, curRoles, requestedRoles, rootCount); err != nil {
		return nil, err
	}
	nextNorm, err := NormalizeRoleSet(requestedRoles)
	if err != nil {
		return nil, err
	}

	now := time.Now().Unix()
	isAdmin := minLevelOf(nextNorm) <= LevelReviewer
	gatePassed := isAdmin || slices.Contains(nextNorm, RoleMember)

	tx, err := s.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, `DELETE FROM rbac_user_roles WHERE user_id = ?`, targetUserID); err != nil {
		return nil, err
	}
	for _, roleCode := range nextNorm {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) VALUES (?, ?, ?, ?, ?)`,
			targetUserID, roleCode, actor.UserID, reason, now,
		); err != nil {
			return nil, err
		}
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE users SET is_admin = ?, gate_passed = ?, updated_at = ? WHERE user_id = ?`,
		isAdmin, gatePassed, now, targetUserID,
	); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	s.InvalidateUser(ctx, targetUserID)
	s.Store.Audit(ctx, actor.UserID, "rbac_set_roles", targetUserID+":"+strings.Join(nextNorm, ","))
	return s.ResolveUser(ctx, targetUserID)
}

// ListRoleCatalog 返回全部角色及其包含的权限点清单（供管理后台展示）。
func (s *Service) ListRoleCatalog(ctx context.Context) ([]RoleSpec, []PermissionSpec, error) {
	roles := make([]RoleSpec, 0, len(AllRoles))
	rows, err := s.Store.DB.QueryContext(ctx,
		`SELECT role_code, name, level, description FROM rbac_roles ORDER BY level ASC, role_code ASC`,
	)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r RoleSpec
		if rows.Scan(&r.Code, &r.Name, &r.Level, &r.Description) == nil {
			roles = append(roles, r)
		}
	}

	permRows, err := s.Store.DB.QueryContext(ctx,
		`SELECT role_code, perm_code FROM rbac_role_permissions ORDER BY perm_code ASC`,
	)
	if err == nil {
		defer permRows.Close()
		byRole := map[string][]string{}
		for permRows.Next() {
			var rc, pc string
			if permRows.Scan(&rc, &pc) == nil {
				byRole[rc] = append(byRole[rc], pc)
			}
		}
		for i := range roles {
			roles[i].Permissions = byRole[roles[i].Code]
			if roles[i].Permissions == nil {
				roles[i].Permissions = []string{}
			}
		}
	}

	return roles, AllPermissions, nil
}
