import { redirect } from "react-router";
import { Auth, type AuthConfig } from "@auth/core";
import { decodeJwt } from "jose";
import { getMtfOidcConfig } from "./mtf-auth.server";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import {
  issueProjectApiAccessToken,
  userScopesForRole,
} from "./project-api-token.server";
import {
  type AppealStatus,
  parseAppealStatus,
  BackendAuthError,

  provisionAuthUserSession,
  readBackendUserInfo,
  revokeBackendSession,

} from "./auth-backend.server";

export interface AppSessionUser {
  name: string | null;
  email: string | null;
  user_id: string;
  displayName: string | null;
  avatar: string | null;
}

export interface AppSession {
  appeal_status?: AppealStatus;
  user: AppSessionUser;
  expires: string;
  session_id: string;
  profile_version: number;
  is_admin?: boolean;
  gate_passed?: boolean;
  /** 该账号开启了 App 两步验证，但当前会话还没通过 TOTP 校验。 */
  totp_required?: boolean;
  roles?: string[];
  permissions?: string[];
  accessToken: string;
}

/**
 * 解析 OIDC / Keycloak 客户端角色：检查 resource_access[clientId].roles 中是否包含目标角色。
 * 支持同时检查 UserInfo、ID Token 与 Access Token（若为 JWT）的 claims。
 */
export function hasOidcClientRole(
  sources: Array<Record<string, unknown> | null | undefined>,
  clientId: string,
  roleName: string,
): boolean {
  if (!clientId || !roleName) return false;
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    const ra = src.resource_access;
    if (!ra || typeof ra !== "object") continue;
    const clientBlock = (ra as Record<string, unknown>)[clientId];
    if (!clientBlock || typeof clientBlock !== "object") continue;
    const roles = (clientBlock as Record<string, unknown>).roles;
    if (Array.isArray(roles)) {
      if (roles.some((r) => typeof r === "string" && r.trim() === roleName)) {
        return true;
      }
    }
  }
  return false;
}

function pickStr(...values: unknown[]): string | null {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

function resolveProfile(
  userInfo: Record<string, unknown>,
  idClaims: Record<string, unknown>,
) {
  const sub = pickStr(userInfo.sub, idClaims.sub) ?? "";
  const displayName = pickStr(
    userInfo.nickname,
    userInfo.name,
    userInfo.preferred_username,
    idClaims.nickname,
    idClaims.name,
    idClaims.preferred_username,
  );
  const name = pickStr(
    userInfo.preferred_username,
    userInfo.name,
    userInfo.nickname,
    idClaims.preferred_username,
    idClaims.name,
  );
  const email = pickStr(userInfo.email, idClaims.email)?.toLowerCase() ?? null;
  const rawAvatar = pickStr(
    userInfo.picture,
    userInfo.avatar,
    idClaims.picture,
    idClaims.avatar,
  );
  let avatar: string | null = null;
  if (rawAvatar) {
    try {
      const u = new URL(rawAvatar);
      if (u.protocol === "https:") avatar = u.href;
    } catch {
      avatar = null;
    }
  }
  return {
    id: sub,
    name: name ?? displayName,
    displayName: displayName ?? name,
    email,
    image: avatar,
  };
}

export function buildAuthConfig(options?: {
  deviceLabel?: string | null;
}): AuthConfig {
  const oidc = getMtfOidcConfig();
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("AUTH_SECRET is required for Auth.js.");
  }

  return {
    secret,
    trustHost: true,
    basePath: "/api/auth",
    pages: {
      signIn: "/login",
      error: "/login",
    },
    session: {
      strategy: "jwt",
      maxAge: 30 * 24 * 60 * 60,
    },
    providers: [
      {
        id: "mtf",
        name: "MTF Auth",
        type: "oidc",
        issuer: oidc.issuer,
        wellKnown: oidc.wellKnown,
        // 强制拉取 UserInfo，并由 Auth.js 按 JWKS 验签 ID Token（支持 RS256 / ES384）
        idToken: false,
        checks: ["pkce", "state", "nonce"],
        clientId: oidc.clientId,
        clientSecret: oidc.clientSecret,
        client: { token_endpoint_auth_method: oidc.dev ? "none" : "client_secret_basic" },
        authorization: {
          params: {
            scope: "openid profile email",
          },
        },
        profile(profile, tokens) {
          const userInfo = profile as Record<string, unknown>;
          let idTokenClaims: Record<string, unknown> = {};
          let accessTokenClaims: Record<string, unknown> = {};
          if (typeof tokens.id_token === "string") {
            try {
              idTokenClaims = decodeJwt(tokens.id_token) as Record<string, unknown>;
            } catch {
              idTokenClaims = {};
            }
          }
          if (typeof tokens.access_token === "string") {
            try {
              accessTokenClaims = decodeJwt(tokens.access_token) as Record<string, unknown>;
            } catch {
              accessTokenClaims = {};
            }
          }
          const resolved = resolveProfile(userInfo, idTokenClaims);
          const isAdmin = hasOidcClientRole(
            [userInfo, idTokenClaims, accessTokenClaims],
            oidc.clientId,
            oidc.adminRole,
          );
          return { ...resolved, isAdmin };
        },
      },
    ],
    callbacks: {
      async jwt({ token, user, account }) {
        if (account) {
          if (account.provider !== "mtf" || !user?.id) return null;
          let oidcClaims: Record<string, unknown> = {};
          let accessClaims: Record<string, unknown> = {};
          if (typeof account.id_token === "string") {
            try {
              oidcClaims = decodeJwt(account.id_token) as Record<string, unknown>;
            } catch {
              oidcClaims = {};
            }
          }
          if (typeof account.access_token === "string") {
            try {
              accessClaims = decodeJwt(account.access_token) as Record<string, unknown>;
            } catch {
              accessClaims = {};
            }
          }
          const oidcIssuer =
            typeof oidcClaims.iss === "string"
              ? oidcClaims.iss.replace(/\/+$/, "")
              : oidc.issuer;
          const oidcSubject =
            typeof oidcClaims.sub === "string"
              ? oidcClaims.sub
              : String(account.providerAccountId || user.id);
          const oidcSid =
            typeof oidcClaims.sid === "string" && oidcClaims.sid.trim()
              ? oidcClaims.sid.trim().slice(0, 512)
              : null;

          const uAny = user as unknown as Record<string, unknown>;
          const oauthProfile = {
            name: pickStr(uAny.name),
            displayName: pickStr(uAny.displayName, uAny.name),
            email: pickStr(uAny.email)?.toLowerCase() ?? null,
            avatar: pickStr(uAny.image),
          };
          const claimIsAdmin =
            Boolean(uAny.isAdmin) ||
            hasOidcClientRole([oidcClaims, accessClaims], oidc.clientId, oidc.adminRole);

          const backendSession = await provisionAuthUserSession(
            { issuer: oidcIssuer, subject: oidcSubject, sid: oidcSid },
            oauthProfile,
            options?.deviceLabel ?? null,
            typeof account.access_token === "string"
              ? {
                  access_token: account.access_token,
                  refresh_token:
                    typeof account.refresh_token === "string"
                      ? account.refresh_token
                      : null,
                  expires_at:
                    typeof account.expires_at === "number" &&
                    Number.isSafeInteger(account.expires_at)
                      ? account.expires_at
                      : 0,
                }
              : undefined,
            claimIsAdmin,
          );

          if (backendSession.appealStatus) {
            return {
              sub: backendSession.userId,
              session_id: backendSession.sessionId,
              session_valid: true,
              appeal_status: backendSession.appealStatus,
            };
          }
          token.sub = backendSession.userId;
          token.session_id = backendSession.sessionId;
          token.session_valid = true;
          token.is_admin = backendSession.isAdmin;
          token.gate_passed = backendSession.gatePassed;
          token.totp_required = backendSession.totpRequired;
          token.roles = backendSession.roles;
          token.permissions = backendSession.permissions;
          token.profile_version = backendSession.profileVersion;
          token.name = backendSession.profile.name ?? oauthProfile.name;
          token.displayName =
            backendSession.profile.displayName ??
            oauthProfile.displayName ??
            token.name;
          token.email = backendSession.profile.email ?? oauthProfile.email;
          token.picture = backendSession.profile.avatar ?? oauthProfile.avatar;
          return token;
        }

        const sub = token.sub;
        const sessionId = (token as Record<string, unknown>).session_id;
        if (
          !isProjectIdentifier(sub, "user") ||
          !isProjectIdentifier(sessionId, "sess")
        ) {
          return null;
        }

        try {
          const status = await readBackendUserInfo(sub, sessionId);
          token.appeal_status = status.appeal_status;
          (token as Record<string, unknown>).is_admin = status.is_admin;
          (token as Record<string, unknown>).gate_passed = status.gate_passed;
          (token as Record<string, unknown>).totp_required = !status.totp_verified;
          (token as Record<string, unknown>).roles = status.roles;
          (token as Record<string, unknown>).permissions = status.permissions;
          if (status.profile) {
            token.name = status.profile.name;
            (token as Record<string, unknown>).displayName =
              status.profile.displayName;
            token.email = status.profile.email;
            token.picture = status.profile.avatar;
            (token as Record<string, unknown>).profile_version =
              status.profile_version;
          }
        } catch (err) {
          if (err instanceof BackendAuthError && err.status === 401) return null;
          throw err;
        }

        (token as Record<string, unknown>).session_valid = true;
        return token;
      },

      async session({ session, token }) {
        const t = token as Record<string, unknown>;
        if (
          t.session_valid === true &&
          isProjectIdentifier(t.sub, "user") &&
          isProjectIdentifier(t.session_id, "sess")
        ) {
          const appealStatus = parseAppealStatus(t.appeal_status);
          if (appealStatus) {
            return {
              user: { user_id: t.sub, name: null, email: null, displayName: null, avatar: null },
              expires: session.expires,
              session_id: t.session_id,
              appeal_status: appealStatus,
              profile_version: 0,
              accessToken: await issueProjectApiAccessToken(t.sub, t.session_id, "appeals:write"),
            };
          }
          const isAdmin = t.is_admin === true;
          const gatePassed = t.gate_passed === true || isAdmin;
          const roles = Array.isArray(t.roles)
            ? t.roles.filter((r): r is string => typeof r === "string")
            : [];
          const permissions = Array.isArray(t.permissions)
            ? t.permissions.filter((p): p is string => typeof p === "string")
            : [];
          const accessToken = await issueProjectApiAccessToken(
            t.sub,
            t.session_id,
            userScopesForRole(isAdmin),
          );
          const avatar =
            t.picture === null
              ? null
              : typeof t.picture === "string"
                ? t.picture
                : null;
          const displayName =
            t.displayName === null
              ? null
              : typeof t.displayName === "string"
                ? t.displayName
                : typeof t.name === "string"
                  ? t.name
                  : null;
          const name =
            t.name === null
              ? null
              : typeof t.name === "string"
                ? t.name
                : displayName;
          const email =
            t.email === null
              ? null
              : typeof t.email === "string"
                ? t.email
                : null;

          // 与用户指定格式完全对齐：
          // { user: { name, email, user_id, displayName, avatar }, expires, session_id, profile_version, accessToken }
          return {
            user: {
              name,
              email,
              user_id: t.sub,
              displayName,
              avatar,
            },
            expires: session.expires,
            session_id: t.session_id,
            profile_version:
              typeof t.profile_version === "number" &&
              Number.isSafeInteger(t.profile_version) &&
              t.profile_version >= 0
                ? t.profile_version
                : 1,
            ...(isAdmin ? { is_admin: true } : {}),
            gate_passed: gatePassed,
            ...(t.totp_required === true ? { totp_required: true } : {}),
            roles,
            permissions,
            accessToken,
          } as unknown as typeof session;
        }
        return { expires: session.expires } as unknown as typeof session;
      },
    },
    events: {
      async signOut(message) {
        if (!("token" in message) || !message.token) return;
        const t = message.token as Record<string, unknown>;
        if (
          isProjectIdentifier(t.sub, "user") &&
          isProjectIdentifier(t.session_id, "sess")
        ) {
          try {
            await revokeBackendSession(t.sub, t.session_id);
          } catch (err) {
            console.error(
              "[auth] revokeBackendSession failed:",
              err instanceof Error ? err.message : "unknown",
            );
          }
        }
      },
    },
  };
}

export async function handleAuthRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // Auth.js 会把登录请求的查询参数合入授权 URL。客户端和回调参数只能由服务端生成。
  if (url.pathname === "/api/auth/signin/mtf" && url.search) {
    url.search = "";
    request = new Request(url, request);
  }
  const deviceLabel = request.headers.get("user-agent")?.slice(0, 160) ?? null;
  return Auth(request, buildAuthConfig({ deviceLabel }));
}

export async function readAppSession(
  request: Request,
): Promise<AppSession | null> {
  const origin =
    process.env.APP_URL?.trim().replace(/\/+$/, "") || new URL(request.url).origin;
  const cookieHeader = request.headers.get("cookie") ?? "";
  if (!cookieHeader) return null;

  const sessionReq = new Request(`${origin}/api/auth/session`, {
    method: "GET",
    headers: {
      cookie: cookieHeader,
      accept: "application/json",
    },
  });
  const res = await Auth(sessionReq, buildAuthConfig());
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (
    !data ||
    typeof data.accessToken !== "string" ||
    !isProjectIdentifier(data.session_id, "sess") ||
    !data.user ||
    typeof data.user !== "object"
  ) {
    return null;
  }
  const u = data.user as Record<string, unknown>;
  if (!isProjectIdentifier(u.user_id, "user")) return null;

  return {
    user: {
      name: typeof u.name === "string" ? u.name : null,
      email: typeof u.email === "string" ? u.email : null,
      user_id: u.user_id,
      displayName: typeof u.displayName === "string" ? u.displayName : null,
      avatar: typeof u.avatar === "string" ? u.avatar : null,
    },
    appeal_status: parseAppealStatus(data.appeal_status),
    expires: String(data.expires ?? ""),
    session_id: data.session_id,
    profile_version:
      typeof data.profile_version === "number" ? data.profile_version : 1,
    ...(data.is_admin === true ? { is_admin: true } : {}),
    gate_passed: data.gate_passed === true || data.is_admin === true,
    ...(data.totp_required === true ? { totp_required: true } : {}),
    roles: Array.isArray(data.roles)
      ? data.roles.filter((r): r is string => typeof r === "string")
      : [],
    permissions: Array.isArray(data.permissions)
      ? data.permissions.filter((p): p is string => typeof p === "string")
      : [],
    accessToken: data.accessToken,
  };
}

export async function getServerSession(request: Request): Promise<AppSession | null> {
  const session = await readAppSession(request);
  if (session?.appeal_status) throw redirect("/suspended");
  return session;
}
