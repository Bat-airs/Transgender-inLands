package rbac

import (
	"slices"
	"testing"
)

func TestNormalizeRoleSet(t *testing.T) {
	got, err := NormalizeRoleSet([]string{RolePendingGate, RoleMember})
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if !slices.Equal(got, []string{RoleMember}) {
		t.Fatalf("expected member to supersede pending_gate, got %v", got)
	}

	got, err = NormalizeRoleSet([]string{})
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if !slices.Equal(got, []string{RolePendingGate}) {
		t.Fatalf("expected empty set to default to pending_gate, got %v", got)
	}

	if _, err := NormalizeRoleSet([]string{"unknown_role"}); err == nil {
		t.Fatalf("expected unknown role to be rejected")
	}
}

func TestCanManageRoleChangeHierarchy(t *testing.T) {
	root := &Snapshot{
		UserID:      "user_RootAdmin00000000000001",
		Roles:       []string{RoleRootAdmin, RoleMember},
		Permissions: rootAdminPerms,
		MinLevel:    LevelRootAdmin,
		IsAdmin:     true,
		GatePassed:  true,
	}
	super := &Snapshot{
		UserID:      "user_SuperAdmin0000000000001",
		Roles:       []string{RoleSuperAdmin, RoleMember},
		Permissions: superAdminPerms,
		MinLevel:    LevelSuperAdmin,
		IsAdmin:     true,
		GatePassed:  true,
	}
	admin := &Snapshot{
		UserID:      "user_NormalAdmin000000000001",
		Roles:       []string{RoleAdmin, RoleMember},
		Permissions: staffPerms,
		MinLevel:    LevelAdmin,
		IsAdmin:     true,
		GatePassed:  true,
	}
	target := "user_TargetMember00000000001"

	// 普通管理员无 admin:rbac:manage 权限
	if err := CanManageRoleChange(admin, target, []string{RolePendingGate}, []string{RoleMember}, 1); err == nil {
		t.Fatalf("admin should not be allowed to manage roles")
	}

	// 高级管理员可以给普通用户授/撤 member / reviewer / admin
	if err := CanManageRoleChange(super, target, []string{RolePendingGate}, []string{RoleMember}, 1); err != nil {
		t.Fatalf("superadmin should manage member role: %v", err)
	}
	if err := CanManageRoleChange(super, target, []string{RoleMember}, []string{RoleAdmin, RoleMember}, 1); err != nil {
		t.Fatalf("superadmin should grant admin role: %v", err)
	}

	// 高级管理员不能授予 superadmin 或 rootadmin
	if err := CanManageRoleChange(super, target, []string{RoleMember}, []string{RoleSuperAdmin}, 1); err == nil {
		t.Fatalf("superadmin must not grant superadmin")
	}
	if err := CanManageRoleChange(super, target, []string{RoleMember}, []string{RoleRootAdmin}, 1); err == nil {
		t.Fatalf("superadmin must not grant rootadmin")
	}

	// 任何人不能修改自己（防自锁）
	if err := CanManageRoleChange(root, root.UserID, []string{RoleRootAdmin}, []string{RoleMember}, 2); err == nil {
		t.Fatalf("rootadmin must not modify own roles")
	}

	// 不能撤销最后一个 rootadmin
	if err := CanManageRoleChange(root, target, []string{RoleRootAdmin}, []string{RoleAdmin}, 1); err == nil {
		t.Fatalf("must not remove last rootadmin")
	}
	// 有 2 个 rootadmin 时，rootadmin 可以降级另一个 rootadmin
	if err := CanManageRoleChange(root, target, []string{RoleRootAdmin}, []string{RoleAdmin}, 2); err != nil {
		t.Fatalf("rootadmin should demote another rootadmin when count >= 2: %v", err)
	}
}

func TestGatePermissionClassification(t *testing.T) {
	if !IsGatePermission(PermPostsWrite) || !IsGatePermission(PermChatUse) || !IsGatePermission(PermProfileWriteSelf) {
		t.Fatalf("expected community write permissions to be gate-protected")
	}
	if IsGatePermission(PermGateQuizTake) || IsGatePermission(PermTicketsUse) || IsGatePermission(PermAdminAccess) {
		t.Fatalf("quiz, tickets, and admin permissions must not be classified as gate-protected")
	}
}
