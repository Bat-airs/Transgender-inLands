import crypto from "node:crypto";
import { decode as decodeAuthJwt } from "@auth/core/jwt";
import { SignJWT } from "jose";

// 与 backend/internal/id 及 app/lib/contracts/identifiers.ts 保持一致：
// <prefix>_<16–32 位 Base62>，不是 32 位小写 hex。
const USER_ID_RE = /^user_[0-9a-zA-Z]{16,32}$/;
const SESS_ID_RE = /^sess_[0-9a-zA-Z]{16,32}$/;

const COOKIE_NAMES = [
  "__Secure-authjs.session-token",
  "authjs.session-token",
];

function parseCookies(cookieHeader) {
  const out = new Map();
  if (!cookieHeader || typeof cookieHeader !== "string") return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name && val) out.set(name, val);
  }
  return out;
}

function getApiSigningKey() {
  const secret = process.env.AUTH_SECRET?.trim() || "";
  if (!secret) return null;
  const raw = crypto.hkdfSync(
    "sha256",
    Buffer.from(secret, "utf8"),
    Buffer.from("transgender-inlands:project-api-access:v1", "utf8"),
    Buffer.from("HS256 signed API access token", "utf8"),
    32,
  );
  return new Uint8Array(raw);
}

async function mintShortAdminToken(userId, sessionId) {
  const key = getApiSigningKey();
  if (!key) return null;
  const issuer = (
    process.env.MTF_AUTH_ISSUER?.trim() || "https://auth.mtf.mom/realms/prod"
  ).replace(/\/+$/, "");
  const audience = (
    process.env.APP_URL?.trim() || "http://127.0.0.1:8787"
  ).replace(/\/+$/, "");
  const jti = `jti_${crypto.randomBytes(16).toString("hex")}`;

  return new SignJWT({
    session_id: sessionId,
    scope: "admin:read",
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(userId)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(key);
}

/**
 * 规范化并校验路径是否命中受保护的管理后台主组件资源（同时覆盖开发态源码与生产态 chunk）。
 */
export function isProtectedAdminDevPath(rawUrl) {
  const pathOnly = String(rawUrl || "").split("?")[0] || "";
  let decoded = pathOnly;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    return true;
  }
  const normalized = decoded.replace(/\\/g, "/");
  return (
    normalized.startsWith("/app/components/admin/") ||
    normalized.includes("/app/components/admin/")
  );
}

export function isProtectedAdminProdAssetPath(pathname) {
  const normalized = String(pathname || "").replace(/\\/g, "/");
  return /^\/assets\/ProtectedAdminWorkspace[-./]/.test(normalized);
}

/**
 * 统一服务端管理员鉴权守卫（用于 Vite 开发中间件与生产 Node 静态托管拦截）：
 * 1. 解密并验签 Auth.js JWE 会话 Cookie，确认 is_admin === true；
 * 2. 实时向 Go 后端验证该用户当前在数据库中的 is_admin 状态与会话未吊销；
 * 3. 任一步骤不通过即返回 false（调用方应直接返回 404）。
 */
export async function verifyAdminFromNodeRequest(req) {
  const secret = process.env.AUTH_SECRET?.trim() || "";
  if (!secret) return false;

  const cookies = parseCookies(req.headers?.cookie);
  let payload = null;
  for (const cookieName of COOKIE_NAMES) {
    const rawToken = cookies.get(cookieName);
    if (!rawToken) continue;
    try {
      const decoded = await decodeAuthJwt({
        token: rawToken,
        secret,
        salt: cookieName,
      });
      if (decoded && typeof decoded === "object") {
        payload = decoded;
        break;
      }
    } catch {
      // 忽略无效或过期 Cookie，继续尝试
    }
  }

  // 注意：这里不能依赖 Cookie 里的 is_admin 快照——它只在签发/刷新会话时写入，
  // 后台改角色后浏览器里的旧 Cookie 会一直是旧值，导致已授权的管理员被 404。
  // 权威判定交给下面的 Go 后端实时校验（会同时校验会话未吊销与当前 is_admin）。
  if (!payload) return false;
  const userId = typeof payload.sub === "string" ? payload.sub : "";
  const sessionId = typeof payload.session_id === "string" ? payload.session_id : "";
  if (!USER_ID_RE.test(userId) || !SESS_ID_RE.test(sessionId)) return false;

  const token = await mintShortAdminToken(userId, sessionId);
  if (!token) return false;

  const backendBase = (
    process.env.BACKEND_API_BASE?.trim() || "http://127.0.0.1:4000/backend-api"
  ).replace(/\/+$/, "");

  try {
    const resp = await fetch(`${backendBase}/admin/overview`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
