import { createHash } from "node:crypto";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import {
  issueBackendServiceToken,
  type BackendServiceScope,
} from "./project-api-token.server";

export interface UserSummary {
  name: string | null;
  displayName: string | null;
  email: string | null;
  avatar: string | null;
}

export interface BackendAuthSession {
  userId: string;
  sessionId: string;
  expiresAt: number;
  isNewUser: boolean;
  isAdmin: boolean;
  gatePassed: boolean;
  roles: string[];
  permissions: string[];
  profileVersion: number;
  profile: UserSummary;
}

export interface OidcCredentials {
  access_token: string;
  refresh_token: string | null;
  expires_at: number;
}

export interface UserInfoStatus {
  user_id: string;
  session_id: string;
  profile_version: number;
  is_admin: boolean;
  gate_passed: boolean;
  roles: string[];
  permissions: string[];
  profile: UserSummary | null;
  retry_after_ms: number;
}

export class BackendAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfterMs = 0,
  ) {
    super(code);
  }
}

const optionalString = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;

const stringArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((item): item is string => typeof item === "string" && item.trim() !== "") : [];

export function backendApiBase(): URL {
  const configured =
    process.env.BACKEND_API_BASE?.trim() || "http://127.0.0.1:4000/backend-api";
  const base = new URL(configured);
  if (base.pathname.replace(/\/$/, "") !== "/backend-api") {
    throw new Error("BACKEND_API_BASE must end with /backend-api.");
  }
  base.pathname = "/backend-api/";
  return base;
}

async function postBackend(
  path: string,
  scope: BackendServiceScope,
  claims: Record<string, unknown>,
  options: { body?: Record<string, unknown>; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<unknown> {
  const endpoint = new URL(path, backendApiBase());
  const body = JSON.stringify(options.body ?? {});
  const token = await issueBackendServiceToken(scope, {
    ...claims,
    body_sha256: createHash("sha256").update(body).digest("hex"),
  });

  const timeout = AbortSignal.timeout(options.timeoutMs ?? 8000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body,
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as
      | { error?: { code?: unknown }; retry_after_ms?: unknown }
      | null;
    const code =
      typeof errPayload?.error?.code === "string"
        ? errPayload.error.code
        : "backend_unavailable";
    const retry =
      typeof errPayload?.retry_after_ms === "number" &&
      Number.isFinite(errPayload.retry_after_ms)
        ? Math.max(0, errPayload.retry_after_ms)
        : 0;
    throw new BackendAuthError(response.status, code, retry);
  }

  return response.json();
}

export async function provisionAuthUserSession(
  oidcIdentity: { issuer: string; subject: string; sid: string | null },
  profile: UserSummary,
  deviceLabel: string | null,
  credentials?: OidcCredentials,
  isAdmin?: boolean,
): Promise<BackendAuthSession> {
  const raw = (await postBackend(
    "auth/callback",
    "auth:callback",
    {
      provider: "mtf",
      oidc_issuer: oidcIdentity.issuer,
      oidc_subject: oidcIdentity.subject,
      oidc_sid: oidcIdentity.sid,
      profile,
      device_label: deviceLabel,
      ...(typeof isAdmin === "boolean" ? { is_admin: isAdmin } : {}),
    },
    credentials ? { body: { oidc_credentials: credentials } } : {},
  )) as Record<string, unknown>;

  return parseAuthSession(raw);
}

function parseAuthSession(raw: Record<string, unknown>): BackendAuthSession {
  const u = (raw?.user ?? {}) as Record<string, unknown>;
  if (
    !isProjectIdentifier(u.user_id, "user") ||
    !isProjectIdentifier(raw?.session_id, "sess") ||
    typeof raw?.expires_at !== "number"
  ) {
    throw new Error("Backend auth callback returned invalid identifiers.");
  }

  return {
    userId: u.user_id,
    sessionId: raw.session_id,
    expiresAt: raw.expires_at,
    isNewUser: Boolean(raw.is_new_user),
    isAdmin: Boolean(raw.is_admin),
    gatePassed: Boolean(raw.gate_passed),
    roles: stringArray(raw.roles),
    permissions: stringArray(raw.permissions),
    profileVersion:
      typeof raw.profile_version === "number" && raw.profile_version >= 0
        ? raw.profile_version
        : 1,
    profile: {
      name: optionalString(u.name),
      displayName: optionalString(u.displayName ?? u.name),
      email: optionalString(u.email),
      avatar: optionalString(u.avatar),
    },
  };
}

/**
 * 邮箱验证码登录：校验码并换取应用会话（不依赖外部 OIDC）。
 * 失败时抛出 BackendAuthError，code 为 code_invalid / code_rate_limited 等。
 */
export async function consumeEmailCode(
  email: string,
  code: string,
  deviceLabel: string | null,
): Promise<BackendAuthSession> {
  const raw = (await postBackend(
    "auth/email/consume",
    "auth:email",
    { email, code, device_label: deviceLabel },
    {
      body: { email, code, device_label: deviceLabel },
      timeoutMs: 10_000,
    },
  )) as Record<string, unknown>;
  return parseAuthSession(raw);
}

async function profileRequest(
  userId: string,
  sessionId: string,
  refresh: boolean,
  signal?: AbortSignal,
): Promise<UserInfoStatus> {
  if (!isProjectIdentifier(userId, "user") || !isProjectIdentifier(sessionId, "sess")) {
    throw new BackendAuthError(401, "invalid_token");
  }
  const raw = (await postBackend(
    refresh ? "auth/userinfo/refresh" : "auth/profile/read",
    refresh ? "auth:profile:refresh" : "auth:profile:read",
    { user_id: userId, session_id: sessionId },
    { timeoutMs: refresh ? 18_000 : 5_000, signal },
  )) as Record<string, unknown>;

  const p = raw?.profile && typeof raw.profile === "object"
    ? (raw.profile as Record<string, unknown>)
    : null;
  return {
    user_id: String(raw?.user_id ?? userId),
    session_id: String(raw?.session_id ?? sessionId),
    profile_version:
      typeof raw?.profile_version === "number" ? raw.profile_version : 1,
    is_admin: Boolean(raw?.is_admin),
    gate_passed: Boolean(raw?.gate_passed),
    roles: stringArray(raw?.roles),
    permissions: stringArray(raw?.permissions),
    profile: p
      ? {
          name: optionalString(p.name),
          displayName: optionalString(p.displayName ?? p.name),
          email: optionalString(p.email),
          avatar: optionalString(p.avatar),
        }
      : null,
    retry_after_ms:
      typeof raw?.retry_after_ms === "number" ? raw.retry_after_ms : 0,
  };
}

export const readBackendUserInfo = (userId: string, sessionId: string) =>
  profileRequest(userId, sessionId, false);

export const refreshBackendUserInfo = (
  userId: string,
  sessionId: string,
  signal?: AbortSignal,
) => profileRequest(userId, sessionId, true, signal);

export async function revokeBackendSession(
  userId: string,
  sessionId: string,
): Promise<void> {
  if (!isProjectIdentifier(userId, "user") || !isProjectIdentifier(sessionId, "sess")) {
    return;
  }
  await postBackend("auth/sessions/revoke", "session:revoke", {
    user_id: userId,
    session_id: sessionId,
  });
}

export async function notifyBackendBackchannelLogout(input: {
  issuer: string;
  subject: string | null;
  sid: string | null;
  jti: string;
  exp: number | null;
}): Promise<{ revokedCount: number }> {
  const claims: Record<string, unknown> = {
    oidc_issuer: input.issuer,
    logout_jti: input.jti,
  };
  if (input.subject) claims.oidc_subject = input.subject;
  if (input.sid) claims.oidc_sid = input.sid;
  if (input.exp !== null) claims.logout_exp = input.exp;

  const raw = (await postBackend(
    "auth/oauth2/end_session",
    "auth:oidc:logout",
    claims,
    { timeoutMs: 8_000 },
  )) as Record<string, unknown>;

  return {
    revokedCount:
      typeof raw?.revoked_count === "number" && Number.isFinite(raw.revoked_count)
        ? raw.revoked_count
        : 0,
  };
}
