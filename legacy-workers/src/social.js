// 社交账号登录：GitHub / Google / X，直连 OAuth 2.0。
// 和跨岛登录并列：认证在第三方，本地只做第三方身份 → users 的映射和 sid 会话。
// 凭据走 env：GITHUB_ / GOOGLE_ / X_ 各自的 CLIENT_ID + CLIENT_SECRET；
// 可选 SOCIAL_BASE_URL 指定回调域名，缺省用请求 origin。
import { now, uid, userUid, sha256, err, json, normalizeEmail, isDisposable, audit, HANDLE_RE, HANDLE_TIP } from './lib.js';
import { redeemInvite, recordInviteUse } from './invites.js';
import { getSiteConfig } from './site.js';
import { coinSignupBonus } from './coins.js';

const STATE_TTL = 300;
// 第三方授权完成后，等用户在「继续注册」页填邮箱 / 跳过的窗口
const SIGNUP_TTL = 1800;
const SESSION_DAYS = 30;
const COOKIE = 'sid';

const b64url = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });

async function pkce(verifier) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}

const PROVIDERS = {
  github: {
    label: 'GitHub',
    clientId: 'GITHUB_CLIENT_ID',
    clientSecret: 'GITHUB_CLIENT_SECRET',
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
    pkce: false,
    authorizeEnv: 'GITHUB_AUTHORIZE_URL',
    tokenEnv: 'GITHUB_TOKEN_URL',
    profileEnv: 'GITHUB_USERINFO_URL',
  },
  google: {
    label: 'Google',
    clientId: 'GOOGLE_CLIENT_ID',
    clientSecret: 'GOOGLE_CLIENT_SECRET',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    pkce: true,
    authParams: { prompt: 'select_account' },
    // 本地开发用：workerd 不认代理，改走 tools/dev-egress-relay.py；线上不设这几个变量
    authorizeEnv: 'GOOGLE_AUTHORIZE_URL',
    tokenEnv: 'GOOGLE_TOKEN_URL',
    profileEnv: 'GOOGLE_USERINFO_URL',
  },
  x: {
    label: 'X',
    clientId: 'X_CLIENT_ID',
    clientSecret: 'X_CLIENT_SECRET',
    authorize: 'https://twitter.com/i/oauth2/authorize',
    token: 'https://api.twitter.com/2/oauth2/token',
    profile: 'https://api.twitter.com/2/users/me',
    profileEnv: 'X_USERINFO_URL',
    authorizeEnv: 'X_AUTHORIZE_URL',
    tokenEnv: 'X_TOKEN_URL',
    // 默认只要读资料。X 要在开发者后台开通邮箱权限后才会下发 users.email，
    // 开了以后把 X_SCOPE 设成「users.read users.email」，就能拿到已验证邮箱。
    scope: 'users.read',
    scopeEnv: 'X_SCOPE',
    pkce: true,
    // X 的 confidential client 用 Basic 认证，body 里不再重复 client_id
    tokenBasic: true,
  },
};

// scope 允许用 env 覆盖（X 的邮箱权限是应用级开关，各地配置可能不同）
const scopeOf = (env, p) => (p.scopeEnv && env[p.scopeEnv]) || p.scope;

// 暂时下线的平台：SOCIAL_HIDDEN=x,github（逗号分隔）。下线比「留着灰按钮」彻底——
// 前端不画按钮，后端 /start 与 /callback 也一律回「还没开通」，直接敲 URL 也进不去。
// 只写 SOCIAL_HIDDEN 不够？还要把凭据一起留着，等要开的时候删掉这一项即可。
const hiddenOf = env => String(env.SOCIAL_HIDDEN || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const isHidden = (env, name) => hiddenOf(env).includes(name);

const providerOf = (env, name) => (PROVIDERS[name] && !isHidden(env, name) && env[PROVIDERS[name].clientId] ? PROVIDERS[name] : null);

// 给 /api/config 用：哪些第三方登录已经配好
export function socialEnabled(env) {
  const out = {};
  for (const name of Object.keys(PROVIDERS)) out[name] = !!providerOf(env, name);
  return out;
}

// 给 /api/config 用：哪些是「暂时下线」，前端据此连灰按钮都不画
export function socialHidden(env) {
  return hiddenOf(env);
}

const redirectUriOf = (req, env, name) => {
  if (env.SOCIAL_BASE_URL) {
    return `${String(env.SOCIAL_BASE_URL).replace(/\/+$/, '')}/api/auth/${name}/callback`;
  }
  return `${new URL(req.url).origin}/api/auth/${name}/callback`;
};

async function freshUid(env) {
  for (let i = 0; i < 10; i++) {
    const u = userUid();
    if (!(await env.DB.prepare('SELECT 1 FROM users WHERE uid = ?').bind(u).first())) return u;
  }
  return userUid();
}

// GET /api/auth/<provider>/start[?invite=CODE]：跳到平台授权页
export async function socialStart(req, env, name) {
  const p = providerOf(env, name);
  if (!p) return err('这个登录方式还没开通', 503);
  const url = new URL(req.url);
  const state = uid();
  const verifier = p.pkce ? uid() + uid() : '';
  const t = now();
  await env.DB.prepare('DELETE FROM oauth_social_states WHERE created_at < ?').bind(t - STATE_TTL).run();
  await env.DB.prepare('INSERT INTO oauth_social_states (state, provider, verifier, invite, created_at) VALUES (?,?,?,?,?)')
    .bind(state, name, verifier, (url.searchParams.get('invite') || '').trim().slice(0, 64), t).run();

  const a = new URL((p.authorizeEnv && env[p.authorizeEnv]) || p.authorize);
  a.searchParams.set('client_id', env[p.clientId]);
  a.searchParams.set('redirect_uri', redirectUriOf(req, env, name));
  a.searchParams.set('response_type', 'code');
  a.searchParams.set('scope', scopeOf(env, p));
  a.searchParams.set('state', state);
  if (p.authParams) for (const [k, v] of Object.entries(p.authParams)) a.searchParams.set(k, v);
  if (p.pkce) {
    a.searchParams.set('code_challenge', await pkce(verifier));
    a.searchParams.set('code_challenge_method', 'S256');
  }
  return redirect(a.toString());
}

async function exchangeToken(p, env, code, verifier, redirectUri) {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  if (p.tokenBasic) {
    headers.authorization = 'Basic ' + btoa(`${env[p.clientId]}:${env[p.clientSecret] || ''}`);
  } else {
    body.set('client_id', env[p.clientId]);
    if (env[p.clientSecret]) body.set('client_secret', env[p.clientSecret]);
  }
  if (verifier) body.set('code_verifier', verifier);
  const tokenUrl = (p.tokenEnv && env[p.tokenEnv]) || p.token;
  const r = await fetch(tokenUrl, { method: 'POST', headers, body });
  if (!r.ok) throw new Error(`token ${r.status}`);
  const tok = await r.json();
  if (!tok.access_token) throw new Error('no access_token');
  return tok;
}

// 各平台统一返回：{ uid, email, emailVerified, name }。uid 必须是平台侧稳定、不可变的 id。
async function fetchProfile(name, token, env) {
  const auth = { authorization: `Bearer ${token.access_token}` };
  const p = PROVIDERS[name];
  if (name === 'github') {
    const h = { ...auth, 'user-agent': 'transgender-inlands', accept: 'application/vnd.github+json' };
    const base = env[p.profileEnv] || 'https://api.github.com';
    const r = await fetch(`${base}/user`, { headers: h });
    if (!r.ok) throw new Error('github user ' + r.status);
    const u = await r.json();
    let email = '';
    let verified = false;
    try {
      const er = await fetch(`${base}/user/emails`, { headers: h });
      if (er.ok) {
        const list = await er.json();
        const pick = list.find(e => e.primary && e.verified) || list.find(e => e.verified) || null;
        if (pick) { email = pick.email || ''; verified = true; }
      }
    } catch { /* 拿不到邮箱列表就按无邮箱处理 */ }
    return { uid: String(u.id), email, emailVerified: verified, name: u.name || u.login || '' };
  }
  if (name === 'google') {
    const r = await fetch(env[p.profileEnv] || 'https://openidconnect.googleapis.com/v1/userinfo', { headers: auth });
    if (!r.ok) throw new Error('google userinfo ' + r.status);
    const u = await r.json();
    return { uid: String(u.sub), email: u.email || '', emailVerified: u.email_verified === true, name: u.name || '' };
  }
  if (name === 'x') {
    // 带上 confirmed_email：没开 users.email 权限时该字段不出现，按无邮箱处理。
    // 开了权限且用户验证过邮箱，confirmed_email 才会是真实邮箱。
    const url = `${env[p.profileEnv] || p.profile}?user.fields=username,name,confirmed_email`;
    const r = await fetch(url, { headers: auth });
    if (!r.ok) throw new Error('x users/me ' + r.status);
    const j = await r.json();
    const u = (j && j.data) || {};
    if (!u.id) throw new Error('x no user id');
    const email = u.confirmed_email || '';
    return { uid: String(u.id), email, emailVerified: !!email, name: u.name || u.username || '' };
  }
  throw new Error('unknown provider');
}

// GET /api/auth/<provider>/callback?code=&state=：换 token、映射用户、发会话
export async function socialCallback(req, env, name) {
  const url = new URL(req.url);
  const fail = code => {
    console.error(`[social:${name}] fail=${code} uid=${url.searchParams.get('code') ? 'code-ok' : 'no-code'} state=${(url.searchParams.get('state') || '').slice(0, 8)}`);
    return redirect('/?login_error=' + encodeURIComponent(code || 'social'));
  };
  if (url.searchParams.get('error')) return fail('social_denied');
  const p = providerOf(env, name);
  if (!p) return fail('social_off');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return fail('social');

  const row = await env.DB.prepare('SELECT * FROM oauth_social_states WHERE state = ? AND provider = ?').bind(state, name).first();
  if (!row || now() - row.created_at > STATE_TTL) return fail('expired');
  await env.DB.prepare('DELETE FROM oauth_social_states WHERE state = ?').bind(state).run();

  const redirectUri = redirectUriOf(req, env, name);
  let prof;
  try {
    const token = await exchangeToken(p, env, code, row.verifier, redirectUri);
    prof = await fetchProfile(name, token, env);
  } catch (e) {
    console.error(`[social:${name}]`, e && e.message);
    return fail('social_token');
  }
  if (!prof || !prof.uid) return fail('social_profile');

  const t = now();
  let user = await env.DB.prepare(
    'SELECT u.* FROM oauth_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.provider_uid = ?'
  ).bind(name, prof.uid).first();

  if (!user) {
    const email = prof.emailVerified ? normalizeEmail(prof.email || '') : '';
    // 已验证的邮箱才允许合并到已有邮箱账号，避免拿未验证邮箱顶替别人
    if (email) {
      user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
      if (user) {
        await env.DB.prepare('INSERT OR IGNORE INTO oauth_identities (provider, provider_uid, user_id, email, created_at) VALUES (?,?,?,?,?)')
          .bind(name, prof.uid, user.id, email, t).run();
      }
    }
  }

  if (!user) {
    // 新用户不在这里直接建档：先落到「继续注册」页，问一次邮箱（可选），再走准入题
    const cfg = await getSiteConfig(env);
    if (cfg.registration_open !== '1') return fail('closed');
    const platformEmail = prof.emailVerified ? normalizeEmail(prof.email || '') : '';
    // 邀请码不在这里拦：先走「继续注册」页，最后建档时才校验消耗，
    // 错了当场提示，别静默弹回登录页。
    const ticket = uid();
    await env.DB.prepare('DELETE FROM social_signups WHERE created_at < ?').bind(t - SIGNUP_TTL).run();
    await env.DB.prepare('INSERT INTO social_signups (ticket, provider, provider_uid, name, email, invite, created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(ticket, name, String(prof.uid), String(prof.name || '').trim().slice(0, 24), platformEmail, String(row.invite || ''), t).run();
    return redirect('/?social_signup=' + ticket);
  }

  if (user.status === 'banned') return fail('banned');
  if (user.status === 'deleted') return fail('deleted');

  // 本站会话：和邮箱 / 跨岛登录共用 sessions 表 + sid cookie
  return redirect('/', { 'set-cookie': await issueSession(env, user, t) });
}

async function issueSession(env, user, t) {
  const token = uid() + uid();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?,?,?,?,?)')
    .bind(await sha256(token), user.id, t + SESSION_DAYS * 86400, t, t).run();
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

// 校验并消费邮箱验证码（和 auth.js 的邮箱登录同一套 otp_codes）
async function consumeOtp(env, email, code) {
  const t = now();
  const row = await env.DB.prepare('SELECT * FROM otp_codes WHERE email = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(email).first();
  if (!row || row.expires_at < t || row.attempts >= 5) return '验证码已失效，请重新获取';
  if (row.code_hash !== (await sha256(code + env.OTP_SALT))) {
    await env.DB.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
    return `验证码不对，还能试 ${4 - row.attempts} 次`;
  }
  await env.DB.prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?').bind(t, row.id).run();
  return '';
}

// GET /api/auth/social/signup-info?ticket=：继续注册页读平台身份和已验证邮箱
export async function socialSignupInfo(req, env) {
  const ticket = String(new URL(req.url).searchParams.get('ticket') || '');
  const row = await env.DB.prepare('SELECT * FROM social_signups WHERE ticket = ?').bind(ticket).first();
  if (!row || now() - row.created_at > SIGNUP_TTL) return err('这轮注册已经过期，请回登录页重新授权', 410);
  const p = PROVIDERS[row.provider];
  const cfg = await getSiteConfig(env);
  const admins = String(env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const needInvite = cfg.invite_required === '1' && !(row.email && admins.includes(row.email));
  return json({
    provider: row.provider,
    label: p ? p.label : row.provider,
    name: row.name,
    email: row.email,
    emailVerified: !!row.email,
    inviteRequired: needInvite,
    invite: needInvite ? (row.invite || '') : '',
  });
}

// POST /api/auth/social/signup：完成社交注册，邮箱可选，填了才验码
export async function socialSignupComplete(req, env) {
  const b = await req.json().catch(() => ({}));
  const ticket = String(b.ticket || '').trim();
  const row = await env.DB.prepare('SELECT * FROM social_signups WHERE ticket = ?').bind(ticket).first();
  if (!row || now() - row.created_at > SIGNUP_TTL) return err('这轮注册已经过期，请回登录页重新授权', 410);
  const t = now();

  // 重复提交 / 并发：身份已经绑过账号就直接登录
  let user = await env.DB.prepare(
    'SELECT u.* FROM oauth_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.provider_uid = ?'
  ).bind(row.provider, row.provider_uid).first();

  if (!user) {
    const cfg = await getSiteConfig(env);
    if (cfg.registration_open !== '1') return err('本站暂时关闭注册，请留意公告', 403);

    const typed = String(b.email || '').trim();
    let email = typed ? normalizeEmail(typed) : '';
    if (typed && !email) return err('邮箱格式不对');
    if (email && isDisposable(email)) return err('请换一个常用邮箱');

    let verified = 0;
    // 没手填、但平台已验证过邮箱：直接用平台的。
    // 点「跳过」的意思是不想再填一遍，不是让我们编个占位邮箱把真邮箱丢掉。
    if (!email && row.email) {
      email = normalizeEmail(row.email);
      verified = t;
    }
    if (email) {
      if (email === row.email) {
        verified = t; // 平台已验证过的邮箱，不用再发码
      } else {
        const code = String(b.code || '').trim();
        if (!/^\d{6}$/.test(code)) return err('先填邮箱验证码');
        const bad = await consumeOtp(env, email, code);
        if (bad) return err(bad);
        verified = t;
      }
    }

    // 邮箱码证明是本人，并到已有邮箱账号上，和平台已验证邮箱那条同一逻辑
    if (email) {
      const existing = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
      if (existing) {
        await env.DB.prepare('INSERT OR REPLACE INTO oauth_identities (provider, provider_uid, user_id, email, created_at) VALUES (?,?,?,?,?)')
          .bind(row.provider, row.provider_uid, existing.id, email, t).run();
        user = existing;
      }
    }

    if (!user) {
      // 用户名注册必填，格式校验 + 全站唯一
      const handle = String(b.handle || '').trim();
      if (!HANDLE_RE.test(handle)) return err(HANDLE_TIP, 400);
      if (await env.DB.prepare('SELECT 1 x FROM users WHERE handle = ?').bind(handle).first()) {
        return err('这个用户名已经有人用了，换一个', 400);
      }
      const admins = String(env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      let inviteCode = null;
      if (cfg.invite_required === '1' && !(email && admins.includes(email))) {
        // 注册页可能补填 / 改正邀请码，优先用这次提交的
        const inv = await redeemInvite(env, String(b.invite || row.invite || '').trim());
        if (!inv.ok) return err(inv.error, 400);
        inviteCode = inv.code;
      }
      const id = uid();
      const u = await freshUid(env);
      const realEmail = email || `${row.provider}-${String(row.provider_uid).replace(/[^a-zA-Z0-9]/g, '').slice(0, 40)}@users.invalid`;
      // 昵称留空：平台名字不算「注册完成」，新用户照常先答准入题再填资料
      try {
        await env.DB.prepare('INSERT INTO users (id, uid, email, handle, email_verified_at, created_at) VALUES (?,?,?,?,?,?)')
          .bind(id, u, realEmail, handle, verified, t).run();
      } catch (e) {
        return err('这个邮箱已经注册过，请直接用邮箱登录');
      }
      await env.DB.prepare('INSERT OR REPLACE INTO oauth_identities (provider, provider_uid, user_id, email, created_at) VALUES (?,?,?,?,?)')
        .bind(row.provider, row.provider_uid, id, email, t).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
      await coinSignupBonus(env, id);
      if (inviteCode) await recordInviteUse(env, inviteCode, id, realEmail);
      await audit(env, id, 'register', row.provider);
    }
  }

  if (user.status === 'banned') return err('这个账号已被封禁', 403);
  if (user.status === 'deleted') return err('该账号已删除', 403);
  await env.DB.prepare('DELETE FROM social_signups WHERE ticket = ?').bind(ticket).run();
  return json({ ok: true }, 200, { 'set-cookie': await issueSession(env, user, t) });
}
