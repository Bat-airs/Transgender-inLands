import { hkdfSync, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import {
  isProjectIdentifier,
  type ProjectIdentifierPrefix,
} from "~/lib/contracts/identifiers";

export const ACCESS_TOKEN_MAX_AGE_SECONDS = 15 * 60;
const ACCESS_TOKEN_KEY_SALT = "transgender-inlands:project-api-access:v1";
const ACCESS_TOKEN_KEY_INFO = "HS256 signed API access token";

export const DEFAULT_USER_SCOPES = [
  "profiles:read",
  "profiles:write",
  "sessions:read",
  "sessions:write",
  "quiz:read",
  "quiz:write",
  "posts:read",
  "posts:write",
  "meet:read",
  "meet:write",
  "social:read",
  "social:write",
  "chat:read",
  "chat:write",
  "coins:read",
  "coins:write",
  "tickets:read",
  "tickets:write",
].join(" ");

export const ADMIN_SCOPES = "admin:read admin:write";

export function userScopesForRole(isAdmin: boolean): string {
  return isAdmin ? `${DEFAULT_USER_SCOPES} ${ADMIN_SCOPES}` : DEFAULT_USER_SCOPES;
}

export type BackendServiceScope =
  | "auth:callback"
  | "session:revoke"
  | "auth:oidc:logout"
  | "auth:profile:read"
  | "auth:profile:refresh"
  | "auth:email";

export function projectTokenIdentity(): { issuer: string; audience: string } {
  const issuer = (
    process.env.MTF_AUTH_ISSUER?.trim() || "https://auth.mtf.mom/realms/prod"
  ).replace(/\/+$/, "");
  const audience = (
    process.env.APP_URL?.trim() || "http://127.0.0.1:3000"
  ).replace(/\/+$/, "");
  return { issuer, audience };
}

const BASE62_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const IDENTIFIER_SUFFIX_LENGTH = 24;
// 62 * 4 = 248：拒绝采样阈值，消除 256 % 62 的取模偏差，保证 [0-9a-zA-Z] 严格均匀分布。
const MAX_UNBIASED_BYTE = 248;

export function createProjectIdentifier(prefix: ProjectIdentifierPrefix): string {
  let suffix = "";
  while (suffix.length < IDENTIFIER_SUFFIX_LENGTH) {
    const buf = randomBytes(32);
    for (let i = 0; i < buf.length && suffix.length < IDENTIFIER_SUFFIX_LENGTH; i++) {
      const b = buf[i];
      if (b < MAX_UNBIASED_BYTE) {
        suffix += BASE62_ALPHABET[b % BASE62_ALPHABET.length];
      }
    }
  }
  return `${prefix}_${suffix}`;
}

function accessTokenSigningKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("AUTH_SECRET is required to sign project API tokens.");
  }
  return new Uint8Array(
    hkdfSync("sha256", secret, ACCESS_TOKEN_KEY_SALT, ACCESS_TOKEN_KEY_INFO, 32),
  );
}

export async function issueProjectApiAccessToken(
  userId: string,
  sessionId: string,
  scope = DEFAULT_USER_SCOPES,
  maxAgeSeconds = ACCESS_TOKEN_MAX_AGE_SECONDS,
): Promise<string> {
  if (!isProjectIdentifier(userId, "user") || !isProjectIdentifier(sessionId, "sess")) {
    throw new Error("Project API access token identifiers are invalid.");
  }
  const { issuer, audience } = projectTokenIdentity();
  const issuedAt = Math.floor(Date.now() / 1000);
  return new SignJWT({ scope, session_id: sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + maxAgeSeconds)
    .setJti(createProjectIdentifier("jti"))
    .sign(accessTokenSigningKey());
}

export async function issueBackendServiceToken(
  scope: BackendServiceScope,
  claims: Record<string, unknown>,
  maxAgeSeconds = 60,
): Promise<string> {
  const { issuer, audience } = projectTokenIdentity();
  const issuedAt = Math.floor(Date.now() / 1000);
  return new SignJWT({ ...claims, scope })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(createProjectIdentifier("svc"))
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + maxAgeSeconds)
    .setJti(createProjectIdentifier("jti"))
    .sign(accessTokenSigningKey());
}

export type ProjectApiTokenVerification =
  | { ok: true; principal: { userId: string; sessionId: string } }
  | { ok: false; reason: "missing_token" | "invalid_token" | "insufficient_scope" };

export async function verifyProjectApiAccessTokenDetailed(
  authorization: string | null,
  requiredScope: string,
): Promise<ProjectApiTokenVerification> {
  if (!authorization?.trim()) return { ok: false, reason: "missing_token" };
  const match = authorization.match(/^Bearer\s+(\S+)$/i);
  if (!match) return { ok: false, reason: "invalid_token" };

  let payload;
  try {
    const { issuer, audience } = projectTokenIdentity();
    const verified = await jwtVerify(match[1], accessTokenSigningKey(), {
      algorithms: ["HS256"],
      issuer,
      audience,
    });
    if (verified.protectedHeader.typ !== "JWT") {
      return { ok: false, reason: "invalid_token" };
    }
    payload = verified.payload;
  } catch {
    return { ok: false, reason: "invalid_token" };
  }

  if (
    !isProjectIdentifier(payload.sub, "user") ||
    !isProjectIdentifier(payload.session_id, "sess") ||
    !isProjectIdentifier(payload.jti, "jti") ||
    typeof payload.scope !== "string"
  ) {
    return { ok: false, reason: "invalid_token" };
  }

  const scopes = payload.scope.split(/\s+/);
  return scopes.includes(requiredScope)
    ? { ok: true, principal: { userId: payload.sub, sessionId: payload.session_id } }
    : { ok: false, reason: "insufficient_scope" };
}
