import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  errors as joseErrors,
  jwtVerify,
  type JWTVerifyGetKey,
  type CryptoKey,
  type KeyObject,
} from "jose";
import { getMtfOidcConfig } from "./auth.server";

export const BACKCHANNEL_LOGOUT_EVENT_URI =
  "http://schemas.openid.net/event/backchannel-logout";

export const ALLOWED_LOGOUT_TOKEN_ALGS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
] as const;

const ALLOWED_ALG_SET = new Set<string>(ALLOWED_LOGOUT_TOKEN_ALGS);
const ALLOWED_TYP_SET = new Set<string>([
  "logout+jwt",
  "application/logout+jwt",
  "jwt",
]);

const MAX_LOGOUT_TOKEN_LENGTH = 16 * 1024;
const CLOCK_TOLERANCE_SECONDS = 60;
const MAX_IAT_AGE_WITHOUT_EXP_SECONDS = 10 * 60;
const DISCOVERY_CACHE_TTL_MS = 5 * 60 * 1000;

export interface VerifiedLogoutToken {
  issuer: string;
  subject: string | null;
  sid: string | null;
  jti: string;
  iat: number;
  exp: number | null;
}

export class LogoutTokenError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 503 = 400,
  ) {
    super(message);
    this.name = "LogoutTokenError";
  }
}

export type LogoutTokenVerifyKey = CryptoKey | KeyObject | Uint8Array | JWTVerifyGetKey;

export interface VerifyLogoutTokenOptions {
  issuer?: string;
  clientId?: string;
  jwksUri?: string;
  key?: LogoutTokenVerifyKey;
  now?: Date;
}

interface DiscoveryCacheEntry {
  jwksUri: string;
  issuer: string;
  expiresAt: number;
}

const discoveryCache = new Map<string, DiscoveryCacheEntry>();
const jwksResolverCache = new Map<string, JWTVerifyGetKey>();

function normalizeIssuer(issuer: string): string {
  return issuer.trim().replace(/\/+$/, "");
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isAllowedRemoteUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return true;
    if (
      u.protocol === "http:" &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function resolveRemoteJwks(
  expectedIssuer: string,
  explicitJwksUri?: string,
): Promise<JWTVerifyGetKey> {
  let jwksUri = explicitJwksUri?.trim() || process.env.MTF_AUTH_JWKS_URI?.trim() || "";

  if (!jwksUri) {
    const now = Date.now();
    const cached = discoveryCache.get(expectedIssuer);
    if (cached && cached.expiresAt > now) {
      jwksUri = cached.jwksUri;
    } else {
      const wellKnownUrl = `${expectedIssuer}/.well-known/openid-configuration`;
      if (!isAllowedRemoteUrl(wellKnownUrl)) {
        throw new LogoutTokenError(
          "jwks_unavailable",
          "Configured OIDC issuer URL is invalid.",
          503,
        );
      }
      let res: Response;
      try {
        res = await fetch(wellKnownUrl, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        throw new LogoutTokenError(
          "jwks_unavailable",
          "Failed to fetch OIDC discovery metadata.",
          503,
        );
      }
      if (!res.ok) {
        throw new LogoutTokenError(
          "jwks_unavailable",
          `OIDC discovery returned HTTP ${res.status}.`,
          503,
        );
      }
      const doc = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const discIssuer = typeof doc?.issuer === "string" ? normalizeIssuer(doc.issuer) : "";
      const discJwks = typeof doc?.jwks_uri === "string" ? doc.jwks_uri.trim() : "";
      if (!discJwks || !isAllowedRemoteUrl(discJwks)) {
        throw new LogoutTokenError(
          "jwks_unavailable",
          "OIDC discovery metadata does not contain a valid jwks_uri.",
          503,
        );
      }
      if (discIssuer && discIssuer !== expectedIssuer) {
        throw new LogoutTokenError(
          "jwks_unavailable",
          "OIDC discovery issuer mismatch.",
          503,
        );
      }
      jwksUri = discJwks;
      discoveryCache.set(expectedIssuer, {
        jwksUri,
        issuer: discIssuer || expectedIssuer,
        expiresAt: now + DISCOVERY_CACHE_TTL_MS,
      });
    }
  }

  if (!isAllowedRemoteUrl(jwksUri)) {
    throw new LogoutTokenError(
      "jwks_unavailable",
      "Resolved JWKS URI is invalid.",
      503,
    );
  }

  let resolver = jwksResolverCache.get(jwksUri);
  if (!resolver) {
    resolver = createRemoteJWKSet(new URL(jwksUri), {
      timeoutDuration: 8000,
      cooldownDuration: 30_000,
    });
    jwksResolverCache.set(jwksUri, resolver);
  }
  return resolver;
}

/**
 * 依据 OpenID Connect Back-Channel Logout 1.0 (Section 2.4 & 2.6) 校验 IDP 发送的 logout_token。
 */
export async function verifyOidcLogoutToken(
  logoutToken: string,
  options: VerifyLogoutTokenOptions = {},
): Promise<VerifiedLogoutToken> {
  const token = logoutToken.trim();
  if (!token || token.length > MAX_LOGOUT_TOKEN_LENGTH) {
    throw new LogoutTokenError("invalid_logout_token", "Missing or oversized logout_token.");
  }

  const segments = token.split(".");
  if (segments.length !== 3 || segments.some((s) => !s)) {
    throw new LogoutTokenError("invalid_logout_token", "logout_token must be a compact JWS.");
  }

  let header: ReturnType<typeof decodeProtectedHeader>;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw new LogoutTokenError("invalid_logout_token", "Malformed logout_token protected header.");
  }

  if (typeof header.alg !== "string" || !ALLOWED_ALG_SET.has(header.alg)) {
    throw new LogoutTokenError(
      "unsupported_algorithm",
      "logout_token signing algorithm is not allowed.",
    );
  }

  if (header.typ !== undefined) {
    if (
      typeof header.typ !== "string" ||
      !ALLOWED_TYP_SET.has(header.typ.trim().toLowerCase())
    ) {
      throw new LogoutTokenError("invalid_token_type", "Unsupported logout_token typ header.");
    }
  }

  const defaults = getMtfOidcConfig();
  const expectedIssuer = normalizeIssuer(options.issuer ?? defaults.issuer);
  const expectedClientId = (options.clientId ?? defaults.clientId).trim();
  if (!expectedIssuer || !expectedClientId) {
    throw new LogoutTokenError(
      "jwks_unavailable",
      "OIDC issuer or client_id is not configured.",
      503,
    );
  }

  const verifyKey =
    options.key ?? (await resolveRemoteJwks(expectedIssuer, options.jwksUri));
  const nowDate = options.now ?? new Date();
  const nowSec = Math.floor(nowDate.getTime() / 1000);

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(
      token,
      verifyKey as Parameters<typeof jwtVerify>[1],
      {
        algorithms: [...ALLOWED_LOGOUT_TOKEN_ALGS],
        audience: expectedClientId,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        currentDate: nowDate,
      },
    );
    payload = verified.payload as Record<string, unknown>;
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) {
      throw new LogoutTokenError("token_expired", "logout_token has expired.");
    }
    if (err instanceof joseErrors.JWTClaimValidationFailed) {
      if (err.claim === "aud") {
        throw new LogoutTokenError("invalid_audience", "logout_token audience mismatch.");
      }
      throw new LogoutTokenError("invalid_logout_token", `Invalid logout_token claim: ${err.claim}.`);
    }
    if (
      err instanceof joseErrors.JWKSNoMatchingKey ||
      err instanceof joseErrors.JWSSignatureVerificationFailed ||
      err instanceof joseErrors.JWSInvalid ||
      err instanceof joseErrors.JWTInvalid
    ) {
      throw new LogoutTokenError("invalid_signature", "logout_token signature verification failed.");
    }
    if (err instanceof joseErrors.JWKSTimeout) {
      throw new LogoutTokenError("jwks_unavailable", "Timed out fetching OIDC JWKS.", 503);
    }
    // 远端 JWKS 拉取网络故障返回 503，其余按无效令牌返回 400
    if (err instanceof TypeError || (err instanceof Error && /fetch|network|ENOTFOUND|ECONNREFUSED/i.test(err.message))) {
      throw new LogoutTokenError("jwks_unavailable", "Failed to fetch OIDC JWKS.", 503);
    }
    throw new LogoutTokenError("invalid_logout_token", "Failed to verify logout_token.");
  }

  // Section 2.6 Step 2: 校验 iss 与配置 OIDC Issuer 严格一致
  if (typeof payload.iss !== "string" || normalizeIssuer(payload.iss) !== expectedIssuer) {
    throw new LogoutTokenError("invalid_issuer", "logout_token issuer mismatch.");
  }

  // Section 2.6 Step 7: 必须不包含 nonce（防止用 ID Token 伪造 Logout Token）
  if ("nonce" in payload) {
    throw new LogoutTokenError("forbidden_nonce", "logout_token must not contain a nonce claim.");
  }

  // Section 2.4 & 2.6 Step 6: events 必须是包含 backchannel-logout 成员的对象
  if (!isPlainObject(payload.events)) {
    throw new LogoutTokenError("missing_events_claim", "logout_token must contain an events object.");
  }
  const bclEvent = payload.events[BACKCHANNEL_LOGOUT_EVENT_URI];
  if (!isPlainObject(bclEvent)) {
    throw new LogoutTokenError(
      "missing_events_claim",
      "logout_token events must include the backchannel-logout event member.",
    );
  }

  // Section 2.4 & 2.6 Step 4: iat 必须存在且在合理时间窗口内
  if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) {
    throw new LogoutTokenError("invalid_iat", "logout_token must contain a numeric iat claim.");
  }
  if (payload.iat > nowSec + CLOCK_TOLERANCE_SECONDS) {
    throw new LogoutTokenError("invalid_iat", "logout_token iat is in the future.");
  }
  const exp =
    typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp
      : null;
  if (exp === null && nowSec - payload.iat > MAX_IAT_AGE_WITHOUT_EXP_SECONDS) {
    throw new LogoutTokenError("token_expired", "logout_token is too old.");
  }

  // Section 2.4 & 2.6 Step 8: jti 必须存在且为非空字符串
  if (typeof payload.jti !== "string" || !payload.jti.trim() || payload.jti.trim().length > 256) {
    throw new LogoutTokenError("missing_jti", "logout_token must contain a valid jti claim.");
  }
  const jti = payload.jti.trim();

  // Section 2.4 & 2.6 Step 5: 必须至少包含 sub 或 sid 其中之一
  let subject: string | null = null;
  if (payload.sub !== undefined) {
    if (typeof payload.sub !== "string" || !payload.sub.trim() || payload.sub.trim().length > 255) {
      throw new LogoutTokenError("invalid_subject", "logout_token sub claim is invalid.");
    }
    subject = payload.sub.trim();
  }

  let sid: string | null = null;
  if (payload.sid !== undefined) {
    if (typeof payload.sid !== "string" || !payload.sid.trim() || payload.sid.trim().length > 512) {
      throw new LogoutTokenError("invalid_sid", "logout_token sid claim is invalid.");
    }
    sid = payload.sid.trim();
  }

  if (!subject && !sid) {
    throw new LogoutTokenError(
      "missing_subject_or_sid",
      "logout_token must contain at least one of sub or sid.",
    );
  }

  return {
    issuer: expectedIssuer,
    subject,
    sid,
    jti,
    iat: payload.iat,
    exp,
  };
}
