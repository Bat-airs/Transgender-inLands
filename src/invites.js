// 邀请码：注册必须凭码；每码可设次数与有效期，后台随时能停。
import { now, json, err, audit } from './lib.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉 I O 0 1，避免看错

export function genCode(len = 8) {
  const b = crypto.getRandomValues(new Uint8Array(len));
  return [...b].map(x => ALPHABET[x % ALPHABET.length]).join('');
}

export function normalizeCode(s) {
  return String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function check(inv, t) {
  if (!inv) return '邀请码无效';
  if (inv.disabled) return '邀请码已停用';
  if (inv.expires_at && inv.expires_at < t) return '邀请码已过期';
  if (inv.uses >= inv.max_uses) return '邀请码已用完';
  return null;
}

// 只校验不消耗：输错验证码不会白烧名额。
export async function checkInvite(env, rawCode) {
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false, error: '新用户注册需要邀请码' };
  const inv = await env.DB.prepare('SELECT * FROM invites WHERE code = ?').bind(code).first();
  const bad = check(inv, now());
  return bad ? { ok: false, error: bad } : { ok: true, code };
}

// 真消耗名额，靠条件 UPDATE 防并发超发。
export async function redeemInvite(env, rawCode) {
  const pre = await checkInvite(env, rawCode);
  if (!pre.ok) return pre;
  const t = now();
  const r = await env.DB.prepare(
    'UPDATE invites SET uses = uses + 1 WHERE code = ? AND disabled = 0 AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)'
  ).bind(pre.code, t).run();
  if (!r.meta || r.meta.changes !== 1) return { ok: false, error: '邀请码已用完' };
  return { ok: true, code: pre.code };
}

export async function recordInviteUse(env, code, userId, email) {
  await env.DB.prepare('INSERT OR IGNORE INTO invite_uses (code, user_id, email, created_at) VALUES (?,?,?,?)')
    .bind(code, userId, email, now()).run().catch(() => {});
}

/* ---------------- 后台 ---------------- */

export async function inviteUses(env, url) {
  const code = normalizeCode(url.searchParams.get('code'));
  if (!code) return err('缺邀请码');
  const rows = await env.DB.prepare(
    `SELECT u.code, u.user_id, u.email, u.created_at, us.nickname, us.status
     FROM invite_uses u LEFT JOIN users us ON us.id = u.user_id
     WHERE u.code = ? ORDER BY u.created_at DESC LIMIT 200`
  ).bind(code).all();
  return json({ code, uses: rows.results });
}

export async function listInvites(env) {
  const invites = (await env.DB.prepare(
    `SELECT i.*, (SELECT COUNT(*) FROM invite_uses u WHERE u.code = i.code) used_by
     FROM invites i ORDER BY i.created_at DESC LIMIT 300`
  ).all()).results;
  const t = now();
  return json({
    invites: invites.map(i => ({
      ...i,
      state: i.disabled ? 'disabled' : (i.expires_at && i.expires_at < t) ? 'expired' : i.uses >= i.max_uses ? 'used' : 'ok',
    })),
    now: t,
  });
}

export async function createInvite(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const maxUses = Math.max(1, Math.min(100, Number(b.max_uses) || 1));
  const days = b.days === '' || b.days == null ? 0 : Math.max(0, Math.min(365, Number(b.days) || 0));
  const code = normalizeCode(b.code) || genCode();
  if (!/^[A-Z0-9]{4,24}$/.test(code)) return err('邀请码只能 4–24 位字母数字');
  const exists = await env.DB.prepare('SELECT code FROM invites WHERE code = ?').bind(code).first();
  if (exists) return err('这个邀请码已经存在了', 409);

  await env.DB.prepare(
    'INSERT INTO invites (code, note, max_uses, uses, expires_at, disabled, created_by, created_at) VALUES (?,?,?,0,?,0,?,?)'
  ).bind(code, String(b.note || '').trim().slice(0, 100), maxUses, days ? now() + days * 86400 : null, who, now()).run();
  await audit(env, who, 'invite_create', code);
  return json({ ok: true, code });
}

export async function disableInvite(req, env, who = '') {
  const b = await req.json().catch(() => ({}));
  const code = normalizeCode(b.code);
  if (!code) return err('缺邀请码');
  await env.DB.prepare('UPDATE invites SET disabled = 1 WHERE code = ?').bind(code).run();
  await audit(env, who, 'invite_disable', code);
  return json({ ok: true });
}
