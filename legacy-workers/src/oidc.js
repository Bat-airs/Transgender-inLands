// MTF Auth（OIDC）：登录与注册认证完全委托给 auth.mtf.mom，
// 本站只发起授权跳转（支持 login_hint / kc_idp_hint）并处理回调，本地只做 sub → users 映射和 sid 会话。
// 端点路径非标（/realms/<realm>/api/accounts/*），一律走 .well-known/openid-configuration discovery，别硬编码。
// ID Token 验签原生适配 auth.mtf.mom 的 RS256 与 ES384（ECDSA P-384 + SHA-384）算法。
import { now, uid, userUid, sha256, err, normalizeEmail, audit, HANDLE_RE } from './lib.js';
import { getSiteConfig } from './site.js';
import { coinSignupBonus } from './coins.js';

const DEFAULT_ISSUER = 'https://auth.mtf.mom/realms/prod';
const ALLOWED_IDP_HINTS = new Set(['github', 'google']);
const STATE_TTL = 300;
const CLOCK_SKEW = 60;
const SESSION_DAYS = 30;
const COOKIE = 'sid';

// 支持的 ID Token 签名算法（与 discovery 的 id_token_signing_alg_values_supported 对齐）
const ID_TOKEN_ALGS = {
  RS256: {
    kty: 'RSA',
    importAlg: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    verifyAlg: { name: 'RSASSA-PKCS1-v1_5' },
  },
  ES384: {
    kty: 'EC',
    crv: 'P-384',
    sigLen: 96, // RFC 7518 §3.4：P-384 IEEE P1363 raw (r || s) 固定 48 + 48 = 96 字节
    importAlg: { name: 'ECDSA', namedCurve: 'P-384' },
    verifyAlg: { name: 'ECDSA', hash: 'SHA-384' },
  },
};

export const issuerOf = env => String(env.MTF_AUTH_ISSUER || DEFAULT_ISSUER).replace(/\/+$/, '');
export const allowedIdpHints = () => [...ALLOWED_IDP_HINTS];
const redirectUriOf = (req, env) => env.MTF_AUTH_REDIRECT_URI || `${new URL(req.url).origin}/api/auth/mtf/callback`;

const discoCache = new Map();
const jwksCache = new Map();

async function discovery(env) {
  const issuer = issuerOf(env);
  const hit = discoCache.get(issuer);
  if (hit && now() - hit.at < 300) return hit.d;
  const r = await fetch(`${issuer}/.well-known/openid-configuration`);
  if (!r.ok) throw new Error(`mtf auth discovery ${r.status}`);
  const d = await r.json();
  discoCache.set(issuer, { at: now(), d });
  return d;
}

async function fetchJwks(jwksUri, forceRefresh = false) {
  const hit = jwksCache.get(jwksUri);
  if (!forceRefresh && hit && now() - hit.at < 300) return hit.keys;
  const r = await fetch(jwksUri);
  if (!r.ok) throw new Error(`mtf auth jwks ${r.status}`);
  const j = await r.json();
  const keys = Array.isArray(j && j.keys) ? j.keys : [];
  jwksCache.set(jwksUri, { at: now(), keys });
  return keys;
}

const b64url = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });

function b64urlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9\-_]+$/.test(str)) throw new Error('invalid base64url');
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJwtJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlDecode(part)));
}

function matchJwk(k, alg, kid) {
  const spec = ID_TOKEN_ALGS[alg];
  if (!spec || !k || k.kty !== spec.kty) return false;
  // 排除加密密钥（如 use: "enc" 的 RSA-OAEP），只接受签名密钥
  if (k.use && k.use !== 'sig') return false;
  if (k.alg && k.alg !== alg) return false;
  if (spec.crv && k.crv !== spec.crv) return false;
  if (kid && k.kid && k.kid !== kid) return false;
  if (kid && !k.kid) return false;
  return true;
}

function sanitizePublicJwk(k, spec) {
  if (spec.kty === 'RSA') {
    if (!k.n || !k.e) throw new Error('incomplete RSA JWK');
    return { kty: 'RSA', n: k.n, e: k.e, ext: true };
  }
  if (spec.kty === 'EC') {
    if (!k.crv || !k.x || !k.y) throw new Error('incomplete EC JWK');
    return { kty: 'EC', crv: k.crv, x: k.x, y: k.y, ext: true };
  }
  throw new Error('unsupported kty');
}

export async function verifyIdToken(idToken, { disc, clientId, expectedNonce }) {
  if (typeof idToken !== 'string') throw new Error('missing id_token');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('malformed id_token');
  const [hPart, pPart, sPart] = parts;

  const header = decodeJwtJson(hPart);
  const payload = decodeJwtJson(pPart);
  const alg = String(header.alg || '');
  const spec = ID_TOKEN_ALGS[alg];
  if (!spec) throw new Error(`unsupported id_token alg: ${alg}`);

  // 若 discovery 明确声明了支持的算法列表，也必须在其范围内
  if (Array.isArray(disc.id_token_signing_alg_values_supported) && disc.id_token_signing_alg_values_supported.length) {
    if (!disc.id_token_signing_alg_values_supported.includes(alg)) {
      throw new Error(`id_token alg ${alg} not in discovery`);
    }
  }

  const sigBytes = b64urlDecode(sPart);
  if (spec.sigLen && sigBytes.length !== spec.sigLen) {
    throw new Error(`invalid ${alg} signature length`);
  }
  const signingInput = new TextEncoder().encode(`${hPart}.${pPart}`);
  const kid = header.kid ? String(header.kid) : '';

  if (!disc.jwks_uri) throw new Error('discovery missing jwks_uri');
  let keys = await fetchJwks(disc.jwks_uri, false);
  let candidates = keys.filter(k => matchJwk(k, alg, kid));
  // 密钥轮换兜底：缓存里没找到对应 kid 时强制刷新一次 JWKS
  if (!candidates.length) {
    keys = await fetchJwks(disc.jwks_uri, true);
    candidates = keys.filter(k => matchJwk(k, alg, kid));
  }
  if (!candidates.length) throw new Error(`no matching jwk for alg=${alg} kid=${kid}`);

  let verified = false;
  for (const jwk of candidates) {
    try {
      const cryptoKey = await crypto.subtle.importKey(
        'jwk',
        sanitizePublicJwk(jwk, spec),
        spec.importAlg,
        false,
        ['verify']
      );
      if (await crypto.subtle.verify(spec.verifyAlg, cryptoKey, sigBytes, signingInput)) {
        verified = true;
        break;
      }
    } catch {
      // 单个候选密钥导入/验签失败时继续尝试其余候选密钥
    }
  }
  if (!verified) throw new Error('id_token signature verification failed');

  // 严格校验 OIDC Core ID Token Claims
  const expectedIssuer = String(disc.issuer || '').replace(/\/+$/, '');
  const tokenIssuer = String(payload.iss || '').replace(/\/+$/, '');
  if (!expectedIssuer || tokenIssuer !== expectedIssuer) throw new Error('invalid id_token iss');

  const aud = payload.aud;
  const audList = Array.isArray(aud) ? aud.map(String) : (aud ? [String(aud)] : []);
  if (!audList.includes(clientId)) throw new Error('invalid id_token aud');
  if (audList.length > 1 && String(payload.azp || '') !== clientId) throw new Error('invalid id_token azp');

  const t = now();
  if (typeof payload.exp !== 'number' || payload.exp <= t - CLOCK_SKEW) throw new Error('id_token expired');
  if (typeof payload.nbf === 'number' && payload.nbf > t + CLOCK_SKEW) throw new Error('id_token not yet valid');
  if (expectedNonce && String(payload.nonce || '') !== expectedNonce) throw new Error('invalid id_token nonce');
  if (!payload.sub) throw new Error('id_token missing sub');

  return payload;
}

async function pkce(verifier) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}

async function freshUid(env) {
  for (let i = 0; i < 10; i++) {
    const u = userUid();
    if (!(await env.DB.prepare('SELECT 1 FROM users WHERE uid = ?').bind(u).first())) return u;
  }
  return userUid();
}

// GET /api/auth/mtf/start[?login_hint=...][&kc_idp_hint=github|google]：跳去 MTF Auth 认证页
export async function mtfStart(req, env) {
  const clientId = String(env.MTF_AUTH_CLIENT_ID || '').trim();
  if (!issuerOf(env) || !clientId) return err('认证服务尚未配置 MTF_AUTH_CLIENT_ID', 503);
  const url = new URL(req.url);
  const loginHint = (url.searchParams.get('login_hint') || '').trim().slice(0, 254);
  const idpHintRaw = (url.searchParams.get('kc_idp_hint') || '').trim().toLowerCase();
  if (idpHintRaw && !ALLOWED_IDP_HINTS.has(idpHintRaw)) {
    return err('不支持的登录方式，仅支持 github 或 google', 400);
  }

  let d;
  try { d = await discovery(env); } catch { return redirect('/?login_error=discovery'); }
  const state = uid();
  const verifier = uid() + uid();
  const nonce = uid();
  const t = now();
  await env.DB.prepare('DELETE FROM oidc_states WHERE created_at < ?').bind(t - STATE_TTL).run();
  await env.DB.prepare('INSERT INTO oidc_states (state, verifier, nonce, invite, handle, created_at) VALUES (?,?,?,?,?,?)')
    .bind(state, verifier, nonce, '', '', t).run();

  const a = new URL(d.authorization_endpoint);
  a.searchParams.set('client_id', clientId);
  a.searchParams.set('redirect_uri', redirectUriOf(req, env));
  a.searchParams.set('response_type', 'code');
  a.searchParams.set('scope', 'openid email profile');
  a.searchParams.set('state', state);
  a.searchParams.set('nonce', nonce);
  a.searchParams.set('code_challenge', await pkce(verifier));
  a.searchParams.set('code_challenge_method', 'S256');
  if (loginHint) a.searchParams.set('login_hint', loginHint);
  if (idpHintRaw) a.searchParams.set('kc_idp_hint', idpHintRaw);
  return redirect(a.toString());
}

// GET /api/auth/mtf/callback?code=&state=：换 token、验签 ID Token（RS256/ES384）、映射用户、发本站会话
// 邀请码已暂时关闭并委托给 MTF Auth 服务，本站回调不再校验或消耗邀请码。
export async function mtfCallback(req, env) {
  const url = new URL(req.url);
  if (url.searchParams.get('error')) return redirect('/?login_error=' + encodeURIComponent(url.searchParams.get('error')));
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return err('缺少 code/state', 400);

  const row = await env.DB.prepare('SELECT * FROM oidc_states WHERE state = ?').bind(state).first();
  if (!row || now() - row.created_at > STATE_TTL) return redirect('/?login_error=expired');
  await env.DB.prepare('DELETE FROM oidc_states WHERE state = ?').bind(state).run();

  let disc;
  try { disc = await discovery(env); } catch { return redirect('/?login_error=discovery'); }

  // 1) 授权码换 token：有 client_secret 走 RFC 6749 client_secret_basic，无 secret 走公开客户端 PKCE
  const clientId = String(env.MTF_AUTH_CLIENT_ID || '').trim();
  const clientSecret = String(env.MTF_AUTH_CLIENT_SECRET || '').trim();
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUriOf(req, env),
    code_verifier: row.verifier,
  });
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (clientSecret) {
    headers.authorization = 'Basic ' + btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`);
  } else {
    form.set('client_id', clientId);
  }
  const tr = await fetch(disc.token_endpoint, { method: 'POST', headers, body: form });
  if (!tr.ok) { console.error('[mtf-auth] token', tr.status, await tr.text().catch(() => '')); return redirect('/?login_error=token'); }
  const tok = await tr.json();
  if (!tok.access_token || !tok.id_token) {
    console.error('[mtf-auth] token response missing access_token or id_token');
    return redirect('/?login_error=token');
  }

  // 2) 严格校验 ID Token（支持 RS256 与 ES384 签名算法 + iss/aud/exp/nonce 校验）
  let claims;
  try {
    claims = await verifyIdToken(tok.id_token, {
      disc,
      clientId,
      expectedNonce: String(row.nonce || ''),
    });
  } catch (e) {
    console.error('[mtf-auth] id_token', e && e.message ? e.message : e);
    return redirect('/?login_error=id_token');
  }

  // 3) 读取 userinfo 并与已验签的 ID Token 合并（强制核对 sub 一致）
  let info = { ...claims };
  if (disc.userinfo_endpoint) {
    const ur = await fetch(disc.userinfo_endpoint, { headers: { authorization: `Bearer ${tok.access_token}` } });
    if (ur.ok) {
      const uinfo = await ur.json();
      if (uinfo && uinfo.sub && String(uinfo.sub) !== String(claims.sub)) {
        console.error('[mtf-auth] userinfo sub mismatch');
        return redirect('/?login_error=userinfo');
      }
      info = { ...claims, ...uinfo };
    }
  }
  const sub = String(info.sub || '');
  if (!sub) return redirect('/?login_error=userinfo');

  const t = now();
  // 数据库列名为历史字段 keycloak_sub，实际存放 MTF Auth 的 sub
  let user = await env.DB.prepare('SELECT * FROM users WHERE keycloak_sub = ?').bind(sub).first();
  let fresh = false;

  if (!user) {
    const email = normalizeEmail(info.email || '');
    const emailVerified = !!email && info.email_verified !== false;
    if (emailVerified) {
      const existing = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
      if (existing && (!existing.keycloak_sub || existing.keycloak_sub === sub)) {
        await env.DB.prepare('UPDATE users SET keycloak_sub = ? WHERE id = ? AND keycloak_sub IS NULL').bind(sub, existing.id).run();
        user = { ...existing, keycloak_sub: sub };
      }
    }
    if (!user) {
      const cfg = await getSiteConfig(env);
      if (cfg.registration_open !== '1') return redirect('/?login_error=closed');

      // 优先采用 MTF Auth 返回的合法且未被占用的 preferred_username；否则留空，进站后在资料页可自行设置
      const candHandle = String(info.preferred_username || '').trim();
      let handle = '';
      if (HANDLE_RE.test(candHandle)) {
        const taken = await env.DB.prepare('SELECT 1 x FROM users WHERE handle = ?').bind(candHandle).first();
        if (!taken) handle = candHandle;
      }

      const id = uid();
      const u = await freshUid(env);
      const safeSub = sub.replace(/[^a-zA-Z0-9]/g, '').slice(0, 40) || id;
      let realEmail = email || `mtf-${safeSub}@users.invalid`;
      // 如果该邮箱已被其他不同 sub 占用，用占位邮箱避免唯一索引冲突
      if (email && await env.DB.prepare('SELECT 1 x FROM users WHERE email = ?').bind(email).first()) {
        realEmail = `mtf-${safeSub}@users.invalid`;
      }
      await env.DB.prepare('INSERT INTO users (id, uid, email, handle, email_verified_at, keycloak_sub, created_at) VALUES (?,?,?,?,?,?,?)')
        .bind(id, u, realEmail, handle, emailVerified ? t : 0, sub, t).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
      await coinSignupBonus(env, id);
      await audit(env, id, 'register', 'mtf');
      fresh = true;
    }
  }

  if (user.status === 'banned') return redirect('/?login_error=banned');
  if (user.status === 'deleted') return redirect('/?login_error=deleted');

  // 4) 本站会话：落 sessions 表和 sid cookie
  const token = uid() + uid();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?,?,?,?,?)')
    .bind(await sha256(token), user.id, t + SESSION_DAYS * 86400, t, t).run();
  const cookie = `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
  return redirect(fresh ? '/?welcome=1' : '/', { 'set-cookie': cookie });
}
