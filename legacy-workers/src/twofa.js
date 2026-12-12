// 二次验证（TOTP）：登录后的账号可以自行绑定，绑定后登录要再输一次验证器里的 6 位码。
import { now, json, err, audit } from './lib.js';
import { generateSecret, totpUri, verifyTotp, TOTP_PERIOD } from './totp.js';

const ISSUER = env => String(env.SITE_NAME || 'MTF群岛');
const MAX_FAILS = 10;
const FAIL_WINDOW = 600;

export async function getTwofa(env, me) {
  const row = await env.DB.prepare('SELECT confirmed, created_at FROM user_totp WHERE user_id = ?').bind(me.id).first();
  return json({
    enabled: !!(row && row.confirmed),
    pending: !!(row && !row.confirmed),
    since: row && row.confirmed ? row.created_at : null,
  });
}

// 先生成密钥记成未确认，确认码对了才算绑定成功
export async function setupTwofa(env, me) {
  const row = await env.DB.prepare('SELECT confirmed FROM user_totp WHERE user_id = ?').bind(me.id).first();
  if (row && row.confirmed) return err('已经绑定过二次验证了，要换先关闭', 400);
  const secret = generateSecret();
  const t = now();
  await env.DB.prepare(
    `INSERT INTO user_totp (user_id, secret, confirmed, fails, last_fail_at, last_used_at, created_at)
     VALUES (?, ?, 0, 0, 0, 0, ?)
     ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, confirmed = 0, fails = 0, last_fail_at = 0, last_used_at = 0`
  ).bind(me.id, secret, t).run();
  return json({ ok: true, secret, uri: totpUri(secret, me.email, ISSUER(env)), digits: 6, period: TOTP_PERIOD });
}

export async function enableTwofa(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const row = await env.DB.prepare('SELECT * FROM user_totp WHERE user_id = ?').bind(me.id).first();
  if (!row) return err('先点「绑定验证器」生成密钥', 400);
  if (row.confirmed) return err('已经绑定过了', 400);
  const step = await verifyTotp(row.secret, b.code);
  if (!step) return err('验证码不对，确认手机时间准确后再试', 400);
  await env.DB.prepare('UPDATE user_totp SET confirmed = 1, last_used_at = ?, fails = 0 WHERE user_id = ?').bind(step, me.id).run();
  await audit(env, me.email, 'twofa_enable', me.id);
  return json({ ok: true });
}

export async function disableTwofa(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const row = await env.DB.prepare('SELECT * FROM user_totp WHERE user_id = ? AND confirmed = 1').bind(me.id).first();
  if (!row) return err('还没绑定二次验证', 400);
  const step = await verifyTotp(row.secret, b.code);
  if (!step) return err('验证码不对', 400);
  await env.DB.prepare('DELETE FROM user_totp WHERE user_id = ?').bind(me.id).run();
  await audit(env, me.email, 'twofa_disable', me.id);
  return json({ ok: true });
}

// 登录第二步：绑过 2FA 的账号必须再给一个验证器码。
// 返回 null 表示不需要或已通过，否则返回直接回给前端的 Response。
export async function gateTwofa(env, user, code) {
  const row = await env.DB.prepare('SELECT * FROM user_totp WHERE user_id = ? AND confirmed = 1').bind(user.id).first();
  if (!row) return null;
  const t = now();
  const c = String(code || '').trim();
  if (!c) return json({ error: '这个账号开了二次验证，请输入验证器里的 6 位码', needTotp: true }, 401);
  if (row.fails >= MAX_FAILS && t - (row.last_fail_at || 0) < FAIL_WINDOW) {
    return err('二次验证试太多次了，10 分钟后再试', 429);
  }
  const step = await verifyTotp(row.secret, c);
  if (!step || (row.last_used_at && step <= row.last_used_at)) {
    await env.DB.prepare('UPDATE user_totp SET fails = fails + 1, last_fail_at = ? WHERE user_id = ?').bind(t, user.id).run();
    return json({ error: '二次验证码不对', needTotp: true }, 401);
  }
  await env.DB.prepare('UPDATE user_totp SET last_used_at = ?, fails = 0 WHERE user_id = ?').bind(step, user.id).run();
  return null;
}
