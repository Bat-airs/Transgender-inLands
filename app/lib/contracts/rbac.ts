export const RBAC_ROLES = {
  ROOT_ADMIN: "rootadmin",
  SUPER_ADMIN: "superadmin",
  ADMIN: "admin",
  REVIEWER: "reviewer",
  MEMBER: "member",
  PENDING_GATE: "pending_gate",
} as const;

export type RoleCode = (typeof RBAC_ROLES)[keyof typeof RBAC_ROLES];

export const RBAC_PERMS = {
  AUTH_SESSION_MANAGE: "auth:session:manage",
  PROFILE_READ_SELF: "profile:read:self",
  GATE_QUIZ_TAKE: "gate:quiz:take",
  TICKETS_USE: "tickets:use",

  PROFILE_WRITE_SELF: "profile:write:self",
  POSTS_WRITE: "posts:write",
  FILES_UPLOAD: "files:upload",
  MEET_USE: "meet:use",
  SOCIAL_USE: "social:use",
  CHAT_USE: "chat:use",
  COINS_USE: "coins:use",

  ADMIN_ACCESS: "admin:access",
  ADMIN_REVIEW: "admin:review",
  ADMIN_CONTENT: "admin:content",
  ADMIN_USERS: "admin:users",
  ADMIN_OPS: "admin:ops",
  ADMIN_SYSTEM: "admin:system",
  ADMIN_RBAC_MANAGE: "admin:rbac:manage",
  ADMIN_RBAC_ROOT: "admin:rbac:root",
} as const;

export type PermissionCode = (typeof RBAC_PERMS)[keyof typeof RBAC_PERMS];

export const ROLE_LABELS: Record<string, string> = {
  rootadmin: "超级管理员",
  superadmin: "高级管理员",
  admin: "管理员",
  reviewer: "审核员",
  member: "群岛成员",
  pending_gate: "待准入成员",
};

export interface SessionAuthzLike {
  is_admin?: boolean;
  gate_passed?: boolean;
  roles?: string[];
  permissions?: string[];
}

export function hasRole(session: SessionAuthzLike | null | undefined, role: string): boolean {
  if (!session) return false;
  if (Array.isArray(session.roles) && session.roles.length > 0) {
    return session.roles.includes(role);
  }
  if (role === RBAC_ROLES.MEMBER) {
    return session.gate_passed === true || session.is_admin === true;
  }
  return false;
}

export function hasPermission(
  session: SessionAuthzLike | null | undefined,
  perm: string,
): boolean {
  if (!session) return false;
  if (Array.isArray(session.permissions) && session.permissions.length > 0) {
    return session.permissions.includes(perm);
  }
  // 兼容过渡：仅在旧快照缺少 permissions 时按 is_admin / gate_passed 兜底
  if (perm.startsWith("admin:")) {
    return session.is_admin === true && perm !== RBAC_PERMS.ADMIN_RBAC_ROOT;
  }
  if (
    perm === RBAC_PERMS.AUTH_SESSION_MANAGE ||
    perm === RBAC_PERMS.PROFILE_READ_SELF ||
    perm === RBAC_PERMS.GATE_QUIZ_TAKE ||
    perm === RBAC_PERMS.TICKETS_USE
  ) {
    return true;
  }
  return session.gate_passed === true || session.is_admin === true;
}

export function isGatePassedSession(session: SessionAuthzLike | null | undefined): boolean {
  if (!session) return false;
  if (session.is_admin === true) return true;
  if (session.gate_passed === true) return true;
  return hasRole(session, RBAC_ROLES.MEMBER);
}

export function needsGate(session: SessionAuthzLike | null | undefined): boolean {
  if (!session) return false;
  return !isGatePassedSession(session);
}

export function roleDisplayName(code: string): string {
  return ROLE_LABELS[code] ?? code;
}
