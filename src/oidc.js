// 跨岛账号（Keycloak）：认证在 auth.mtf.mom，本地只做 sub → users 映射和 sid 会话。
// 端点路径非标（/realms/<realm>/api/accounts/*），一律走 discovery，别硬编码。
import { now, uid, userUid, sha256, err, normalizeEmail, getCookie, audit, HANDLE_RE, HANDLE_TIP } from './lib.js';
import { checkInvite, redeemInvite, recordInviteUse } from './invites.js';
import { getSiteConfig } from './site.js';
import { coinSignupBonus } from './coins.js';

const STATE_TTL = 300;
const SESSION_DAYS = 30;
const COOKIE = 'sid';

const issuerOf = env => String(env.KEYCLOAK_ISSUER || '').replace(/\/+$/, '');
const redirectUriOf = (req, env) => env.KEYCLOAK_REDIRECT_URI || `${new URL(req.url).origin}/api/auth/keycloak/callback`;

const discoCache = new Map();
async function discovery(env) {
  const issuer = issuerOf(env);
  const hit = discoCache.get(issuer);
  if (hit && now() - hit.at < 300) return hit.d;
  const r = await fetch(`${issuer}/.well-known/openid-configuration`);
  if (!r.ok) throw new Error(`keycloak discovery ${r.status}`);
  const d = await r.json();
  discoCache.set(issuer, { at: now(), d });
  return d;
}

const b64url = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });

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

// GET /api/auth/keycloak/start[?invite=CODE]：跳去跨岛登录页
export async function keycloakStart(req, env) {
  if (!issuerOf(env) || !env.KEYCLOAK_CLIENT_ID) return err('跨岛账号还没配置', 503);
  const url = new URL(req.url);
  const d = await discovery(env);
  const state = uid();
  const verifier = uid() + uid();
  const t = now();
  await env.DB.prepare('DELETE FROM oidc_states WHERE created_at < ?').bind(t - STATE_TTL).run();
  await env.DB.prepare('INSERT INTO oidc_states (state, verifier, invite, handle, created_at) VALUES (?,?,?,?,?)')
    .bind(state, verifier, (url.searchParams.get('invite') || '').trim().slice(0, 64),
      (url.searchParams.get('handle') || '').trim().slice(0, 20), t).run();

  const a = new URL(d.authorization_endpoint);
  a.searchParams.set('client_id', env.KEYCLOAK_CLIENT_ID);
  a.searchParams.set('redirect_uri', redirectUriOf(req, env));
  a.searchParams.set('response_type', 'code');
  a.searchParams.set('scope', 'openid email profile');
  a.searchParams.set('state', state);
  a.searchParams.set('code_challenge', await pkce(verifier));
  a.searchParams.set('code_challenge_method', 'S256');
  return redirect(a.toString());
}

// GET /api/auth/keycloak/callback?code=&state=：换 token、映射用户、发本站会话
export async function keycloakCallback(req, env) {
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

  // 1) 授权码换 token：有 secret 走 Basic，公开客户端靠 PKCE
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUriOf(req, env),
    client_id: env.KEYCLOAK_CLIENT_ID,
    code_verifier: row.verifier,
  });
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (env.KEYCLOAK_CLIENT_SECRET) headers.authorization = 'Basic ' + btoa(`${env.KEYCLOAK_CLIENT_ID}:${env.KEYCLOAK_CLIENT_SECRET}`);
  const tr = await fetch(disc.token_endpoint, { method: 'POST', headers, body: form });
  if (!tr.ok) { console.error('[kc] token', tr.status, await tr.text().catch(() => '')); return redirect('/?login_error=token'); }
  const tok = await tr.json();
  if (!tok.access_token) return redirect('/?login_error=token');

  // 2) 取用户信息：sub 是唯一稳定标识，email 用来绑老账号
  const ur = await fetch(disc.userinfo_endpoint, { headers: { authorization: `Bearer ${tok.access_token}` } });
  if (!ur.ok) return redirect('/?login_error=userinfo');
  const info = await ur.json();
  const sub = String(info.sub || '');
  if (!sub) return redirect('/?login_error=userinfo');

  const t = now();
  let user = await env.DB.prepare('SELECT * FROM users WHERE keycloak_sub = ?').bind(sub).first();
  let fresh = false;

  if (!user) {
    const email = normalizeEmail(info.email || '');
    if (email) {
      user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
      if (user) await env.DB.prepare('UPDATE users SET keycloak_sub = ? WHERE id = ? AND keycloak_sub IS NULL').bind(sub, user.id).run();
    }
    if (!user) {
      // 新用户沿用本站的注册开关、邀请码和管理员邮箱规则
      if (!email) return redirect('/?login_error=email');
      const cfg = await getSiteConfig(env);
      if (cfg.registration_open !== '1') return redirect('/?login_error=closed');
      const admins = String(env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      // 用户名注册必填，登录页一起问，放 state 里带回来
      const handle = String(row.handle || '').trim();
      if (!HANDLE_RE.test(handle)) return redirect('/?login_error=handle');
      if (await env.DB.prepare('SELECT 1 x FROM users WHERE handle = ?').bind(handle).first()) {
        return redirect('/?login_error=handle_taken');
      }
      let inviteCode = null;
      if (cfg.invite_required === '1' && !admins.includes(email)) {
        const chk = await checkInvite(env, row.invite);
        if (!chk.ok) return redirect('/?login_error=invite');
        const inv = await redeemInvite(env, row.invite);
        if (!inv.ok) return redirect('/?login_error=invite');
        inviteCode = inv.code;
      }
      const id = uid();
      const u = await freshUid(env);
      await env.DB.prepare('INSERT INTO users (id, uid, email, handle, email_verified_at, keycloak_sub, created_at) VALUES (?,?,?,?,?,?,?)')
        .bind(id, u, email, handle, info.email_verified === false ? t : t, sub, t).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
      await coinSignupBonus(env, id);
      if (inviteCode) await recordInviteUse(env, inviteCode, id, email);
      await audit(env, id, 'register', 'keycloak');
      fresh = true;
    }
  }

  if (user.status === 'banned') return redirect('/?login_error=banned');
  if (user.status === 'deleted') return redirect('/?login_error=deleted');

  // 3) 本站会话：和邮箱登录共用 sessions 表和 sid cookie
  const token = uid() + uid();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?,?,?,?,?)')
    .bind(await sha256(token), user.id, t + SESSION_DAYS * 86400, t, t).run();
  const cookie = `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
  return redirect(fresh ? '/?welcome=1' : '/', { 'set-cookie': cookie });
}
