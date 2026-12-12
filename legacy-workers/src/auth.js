import { now, uid, userUid, sha256, json, err, normalizeEmail, isDisposable, sendCode, verifyTurnstile, getCookie, audit, HANDLE_RE, HANDLE_TIP } from './lib.js';
import { checkInvite, redeemInvite, recordInviteUse } from './invites.js';
import { getSiteConfig } from './site.js';
import { gateTwofa } from './twofa.js';
import { coinSignupBonus } from './coins.js';

const SESSION_DAYS = 30;
const COOKIE = 'sid';

// 站点的三个开关：注册开没开、要不要邀请码、谁是管理员邮箱。
async function siteFlags(env, email) {
  const cfg = await getSiteConfig(env);
  const allow = String(env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return {
    open: cfg.registration_open === '1',
    inviteRequired: cfg.invite_required === '1',
    isAdmin: allow.includes(email),
  };
}

// 找一个没被占的 8 位 UID；唯一索引兜底。
async function freshUid(env) {
  for (let i = 0; i < 10; i++) {
    const u = userUid();
    if (!(await env.DB.prepare('SELECT 1 FROM users WHERE uid = ?').bind(u).first())) return u;
  }
  return userUid();
}

// 老数据兜底：下次登录时给缺 UID 的人补一个
export async function ensureUid(env, user) {
  if (user.uid) return user.uid;
  for (let i = 0; i < 5; i++) {
    try {
      await env.DB.prepare('UPDATE users SET uid = ? WHERE id = ? AND uid IS NULL').bind(userUid(), user.id).run();
    } catch { continue; } // 唯一索引撞车，再试
    const got = await env.DB.prepare('SELECT uid FROM users WHERE id = ?').bind(user.id).first('uid');
    if (got) { user.uid = got; return got; }
  }
  return '';
}

export async function requestCode(req, env) {
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!email) return err('邮箱格式不对');
  if (isDisposable(email)) return err('请换一个常用邮箱');

  const ip = req.headers.get('cf-connecting-ip') || '';
  if (!(await verifyTurnstile(env, body.turnstile, ip))) return err('人机验证没通过，刷新页面再试');

  // 发码就按 mode 挡掉走错门的，别让人白等一封没用的邮件。
  // 不带 mode 时退回老行为：未知邮箱自动注册。
  const mode = body.mode === 'login' || body.mode === 'register' ? body.mode : '';
  const known = await env.DB.prepare('SELECT 1 x FROM users WHERE email = ?').bind(email).first();
  if (mode === 'login' && !known) return json({ error: '这个邮箱还没注册过，先去注册', code: 'not_registered' }, 400);
  if (mode === 'register' && known) return json({ error: '这个邮箱已经注册过了，直接登录就行', code: 'already_registered' }, 400);

  // 关站只挡新邮箱，老用户照常登录；挡在发码这里，别等收信才拒。
  if (!known) {
    const flags = await siteFlags(env, email);
    if (!flags.open) return err('本站暂时关闭注册，请留意公告', 403);
  }

  const t = now();
  const ipHash = await sha256(ip + env.OTP_SALT);
  const q = (col, val, since) =>
    env.DB.prepare(`SELECT COUNT(*) n FROM otp_codes WHERE ${col} = ? AND created_at > ?`).bind(val, since).first('n');

  // 本地 DEV_MODE 不拦发码频率：请求都共用空 IP 桶，10 次/小时就撞死；
  // 本地验证码直接回显，限流只会挡住调试。线上照常严格限流。
  if (env.DEV_MODE !== '1') {
    const last = await env.DB.prepare('SELECT created_at FROM otp_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1').bind(email).first('created_at');
    if (last && t - last < 60) return err('发得太快了，等一分钟再试', 429);
    if ((await q('email', email, t - 3600)) >= 5 || (await q('email', email, t - 86400)) >= 10) return err('这个邮箱今天请求次数太多了', 429);
    if ((await q('ip_hash', ipHash, t - 3600)) >= 10 || (await q('ip_hash', ipHash, t - 86400)) >= 50) return err('请求太频繁，稍后再试', 429);
  }

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');
  await env.DB.prepare('INSERT INTO otp_codes (id, email, ip_hash, code_hash, expires_at, created_at) VALUES (?,?,?,?,?,?)')
    .bind(uid(), email, ipHash, await sha256(code + env.OTP_SALT), t + 600, t).run();
  const how = await sendCode(env, email, code);
  // 本地另存一份明文给 /dev/codes 看；线上不走这个分支
  if (how === 'dev') {
    await env.DB.prepare('INSERT INTO dev_mail (id, email, code, created_at) VALUES (?,?,?,?)')
      .bind(uid(), email, code, t).run().catch(() => {});
  }
  // 不管邮箱存不存在、发没发出去，统一返回，别泄露是否注册。
  // 只有本地 DEV_MODE 才把验证码带回来。
  return json(how === 'dev' ? { ok: true, devCode: code } : { ok: true });
}

export async function verifyCode(req, env) {
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const code = String(body.code || '').trim();
  if (!email || !/^\d{6}$/.test(code)) return err('邮箱或验证码格式不对');

  const t = now();
  const row = await env.DB.prepare('SELECT * FROM otp_codes WHERE email = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(email).first();
  if (!row || row.expires_at < t || row.attempts >= 5) return err('验证码已失效，请重新获取');
  if (row.code_hash !== (await sha256(code + env.OTP_SALT))) {
    await env.DB.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
    return err(`验证码不对，还能试 ${4 - row.attempts} 次`);
  }

  let user = await env.DB.prepare('SELECT id, status FROM users WHERE email = ?').bind(email).first();
  // 码对了也按 mode 分开走；这两条在消费验证码之前，码不会白烧。
  const mode = body.mode === 'login' || body.mode === 'register' ? body.mode : '';
  if (mode === 'login' && !user) return json({ error: '这个邮箱还没注册过，先去注册', code: 'not_registered' }, 400);
  if (mode === 'register' && user) return json({ error: '这个邮箱已经注册过了，直接登录就行', code: 'already_registered' }, 400);
  const flags = user ? null : await siteFlags(env, email);
  // 新用户先校验邀请码，只校验不消耗。
  // 邀请码只在强制开启且不是管理员邮箱时才要。
  const needInvite = !!flags && flags.inviteRequired && !flags.isAdmin;
  let regHandle = '';
  if (!user) {
    if (!flags.open) return err('本站暂时关闭注册，请留意公告', 403);
    if (needInvite) {
      const pre = await checkInvite(env, body.invite);
      if (!pre.ok) return json({ error: pre.error, needInvite: true }, 400);
    }
    // 用户名注册必填，格式校验 + 全站唯一，区分大小写
    regHandle = String(body.handle || '').trim();
    if (!HANDLE_RE.test(regHandle)) return err(HANDLE_TIP, 400);
    if (await env.DB.prepare('SELECT 1 x FROM users WHERE handle = ?').bind(regHandle).first()) {
      return err('这个用户名已经有人用了，换一个', 400);
    }
  }

  // 2FA 在消费邮箱码之前校验，缺码错码都不烧码，能拿同一个码补输。
  if (user) {
    if (user.status === 'banned') return err('账号已被封禁', 403);
    if (user.status === 'deleted') return err('该账号已删除', 403);
    const twofa = await gateTwofa(env, user, body.totp);
    if (twofa) return twofa;
  }

  await env.DB.prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?').bind(t, row.id).run();

  if (!user) {
    let code = null;
    if (needInvite) {
      const inv = await redeemInvite(env, body.invite);
      if (!inv.ok) return json({ error: inv.error, needInvite: true }, 400);
      code = inv.code;
    }
    user = { id: uid(), status: 'hidden' };
    user.uid = await freshUid(env);
    try {
      await env.DB.prepare('INSERT INTO users (id, uid, email, handle, email_verified_at, created_at) VALUES (?,?,?,?,?,?)').bind(user.id, user.uid, email, regHandle, t, t).run();
    } catch {
      // 并发抢注：唯一索引兜底，邮箱或用户名刚被占了
      return err('这个用户名或邮箱刚被别人占了，换一个再试', 400);
    }
    await coinSignupBonus(env, user.id);
    if (code) await recordInviteUse(env, code, user.id, email);
    await audit(env, user.id, 'register', null);
  }

  const token = uid() + uid();
  const trust = body.trust !== false;
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?,?,?,?,?)')
    .bind(await sha256(token), user.id, t + (trust ? SESSION_DAYS * 86400 : 86400), t, t).run();
  const maxAge = trust ? `; Max-Age=${SESSION_DAYS * 86400}` : '';
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax${maxAge}` });
}

export async function currentUser(req, env) {
  const token = getCookie(req, COOKIE);
  if (!token) return null;
  const h = await sha256(token);
  const t = now();
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE token_hash = ?').bind(h).first();
  if (!s || s.expires_at < t) return null;
  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ? AND status IN ('active','hidden')").bind(s.user_id).first();
  if (!user) return null;
  if (!user.uid) await ensureUid(env, user);
  // 滑动过期：每天最多续一次
  if (t - (s.last_seen_at || 0) > 86400) {
    const ext = s.expires_at - s.created_at > 86400 ? t + SESSION_DAYS * 86400 : s.expires_at;
    await env.DB.batch([
      env.DB.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?').bind(t, ext, h),
      env.DB.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').bind(t, user.id),
    ]);
  }
  user._session = h;
  return user;
}

export async function logout(req, env) {
  const token = getCookie(req, COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
}
