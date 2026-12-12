// 影子封禁（shadow ban）：她的内容别人看不见，但她照常能读。
//
// 设计要点，改动前先读这段：
// 1. 只挡输出，不砍输入。她发的帖子/瓶子/申请对别人不可见，但她读帖子、读医疗信息、
//    看公告完全正常。砍输入会让整个站看起来「没人、没人理我」，对本来就孤立的人
//    伤害比处罚本身更重，而被砍的骗子毫发无伤。
// 2. 豁免路径写在下面的豁免清单里，不靠在查询里随手加条件。后人删不掉，删了这条
//    注释也在。sos 板块、crisis_alerts 告警、工单、管理员通知四条必须走正常逻辑。
// 3. 默认 7 天（site_config.shadow_days），管理员可以逐个改期限或立即解除。
//    无期限的影子封禁等于永久沉默惩罚，人会自己走掉，且走的时候不知道为什么。

import { now, uid, json, err, audit } from './lib.js';

export const SHADOW_DEFAULT_DAYS = 7;

// 这些路径在影子封禁下必须正常工作。任何一处想按影子过滤，先来这里确认不在清单里。
export const SHADOW_EXEMPT = {
  crisisBoard: 'sos',              // 紧急求助版：照常可见、照常告警
  crisisAlerts: true,              // crisis_alerts 写入与告警邮件
  tickets: true,                   // 工单：她的申诉必须能发出来
  adminNotify: true,               // 管理员通知
};

export const isShadowExemptBoard = board => board === SHADOW_EXEMPT.crisisBoard;

// 取「当前生效」的影子封禁。过期即视为已解除（顺手落 lifted_at，省一次定时任务）。
export async function activeShadow(env, userId) {
  if (!userId) return null;
  const row = await env.DB.prepare(
    'SELECT * FROM shadow_bans WHERE user_id = ? AND lifted_at IS NULL'
  ).bind(userId).first();
  if (!row) return null;
  if (row.expires_at <= now()) {
    await env.DB.prepare('UPDATE shadow_bans SET lifted_at = ?, lifted_by = ? WHERE user_id = ? AND lifted_at IS NULL')
      .bind(now(), 'expire', userId).run().catch(() => {});
    return null;
  }
  return row;
}

// 批量取，给信息流用（避免每条帖子查一次库）。返回 Set<user_id>。
export async function shadowSet(env, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Set();
  try {
    const rows = await env.DB.prepare(
      `SELECT user_id FROM shadow_bans
        WHERE lifted_at IS NULL AND expires_at > ? AND user_id IN (${ids.map(() => '?').join(',')})`
    ).bind(now(), ...ids).all();
    return new Set(rows.results.map(r => r.user_id));
  } catch {
    return new Set();
  }
}

export const isShadowed = async (env, userId) => !!(await activeShadow(env, userId));

// ---------------- 管理员操作 ----------------

export async function shadowStatus(env, url) {
  const one = String(url.searchParams.get('user_id') || '');
  if (one) {
    const row = await env.DB.prepare(`SELECT s.*, u.nickname, u.city, u.email, u.status ustatus
      FROM shadow_bans s LEFT JOIN users u ON u.id = s.user_id WHERE s.user_id = ?`).bind(one).first();
    return json({ ban: row || null, exempt: SHADOW_EXEMPT, defaultDays: await shadowDefaultDays(env) });
  }
  const rows = await env.DB.prepare(`SELECT s.*, u.nickname, u.city, u.email
    FROM shadow_bans s LEFT JOIN users u ON u.id = s.user_id
    WHERE s.lifted_at IS NULL ORDER BY s.created_at DESC LIMIT 200`).all();
  const t = now();
  return json({
    list: rows.results.map(r => ({ ...r, active: r.expires_at > t, days_left: Math.max(0, Math.ceil((r.expires_at - t) / 86400)) })),
    exempt: SHADOW_EXEMPT,
    defaultDays: await shadowDefaultDays(env),
  });
}

export async function shadowDefaultDays(env) {
  try {
    const v = await env.DB.prepare("SELECT v FROM site_config WHERE k = 'shadow_days'").first('v');
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : SHADOW_DEFAULT_DAYS;
  } catch { return SHADOW_DEFAULT_DAYS; }
}

// 上影子封禁。days 不传就用站点默认（7 天）。上限 365 天，防手滑写个 99999。
export async function shadowApply(env, who, req) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.user_id || '');
  if (!id) return err('缺 user_id');
  const u = await env.DB.prepare('SELECT id, nickname, status FROM users WHERE id = ?').bind(id).first();
  if (!u) return err('找不到这个人', 404);

  const def = await shadowDefaultDays(env);
  let days = b.days === undefined || b.days === null || b.days === '' ? def : Number(b.days);
  if (!Number.isFinite(days) || days <= 0) return err('期限要是正数天（默认 ' + def + ' 天）');
  days = Math.min(365, Math.floor(days));
  const reason = String(b.reason || '').trim().slice(0, 300);
  const t = now();
  await env.DB.prepare(`INSERT INTO shadow_bans (user_id, reason, by_admin, created_at, expires_at, lifted_at, lifted_by)
      VALUES (?,?,?,?,?,NULL,NULL)
      ON CONFLICT(user_id) DO UPDATE SET reason=excluded.reason, by_admin=excluded.by_admin,
        created_at=excluded.created_at, expires_at=excluded.expires_at, lifted_at=NULL, lifted_by=NULL`)
    .bind(id, reason, who, t, t + days * 86400).run();
  // 上影子时把她的瓶子一起收起来，免得「我以为我消失了，瓶子还在池子里」
  await env.DB.prepare("UPDATE meet_bottles SET status='hidden' WHERE user_id = ? AND status = 'active'").bind(id).run().catch(() => {});
  await audit(env, who, 'shadow_apply', `${id} ${days}d ${reason}`.trim());
  return json({ ok: true, user_id: id, days, expires_at: t + days * 86400, reason });
}

export async function shadowLift(env, who, req) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.user_id || '');
  if (!id) return err('缺 user_id');
  const row = await env.DB.prepare('SELECT user_id FROM shadow_bans WHERE user_id = ? AND lifted_at IS NULL').bind(id).first();
  if (!row) return err('这个人没有生效中的影子封禁', 404);
  await env.DB.prepare('UPDATE shadow_bans SET lifted_at = ?, lifted_by = ? WHERE user_id = ? AND lifted_at IS NULL')
    .bind(now(), who, id).run();
  await audit(env, who, 'shadow_lift', id);
  return json({ ok: true, user_id: id });
}

// 到期自动解除，由 scheduled 顺手跑；不做也能用（读取时判定过期），
// 但落一次 lifted_at 后台列表才干净。
export async function shadowSweep(env) {
  const t = now();
  const r = await env.DB.prepare('UPDATE shadow_bans SET lifted_at = ?, lifted_by = ? WHERE lifted_at IS NULL AND expires_at <= ?')
    .bind(t, 'expire', t).run();
  return r.meta ? r.meta.changes : 0;
}
