// 信誉分：初版只让它做一件事——把明显的新号和明显的被集中举报号分出来，剩下的交给人工。
//
// 三条原则，改权重前先读：
// 1. 分数不公开。公开就等于给攻击者一个靶子（知道多少分能过线），也会变成公开排名。
// 2. 关键词命中不扣分，只进人工队列。医疗版里「激素」「手术中介」全是正常讨论，
//    自动扣分必然误伤，而且误伤的是最需要这个站的医疗讨论。
// 3. 阈值先定松。数据不够的时候调阈值，一定调错。第一版只在三档里让有限的没实际惩罚。

import { now, uid, json, err, audit } from './lib.js';

export const TRUST_START = 60;
export const TRUST_BANDS = [
  { band: 'limited', max: 29 },   // < 30：真正收缩可见性
  { band: 'watch', max: 49 },     // 30–49：什么都不变，只排后面
  { band: 'normal', max: Infinity }, // >= 50
];

export const bandOf = score => (TRUST_BANDS.find(b => score <= b.max) || TRUST_BANDS[TRUST_BANDS.length - 1]).band;

// 权重表。加信号之前先问：这个信号在没有数据时可信吗？
export const WEIGHTS = {
  report_upheld: -25,        // 举报核实成立（主力信号，人工裁决后才触发）
  block_3: -20,              // ≥3 个不同用户拉黑（去重后计数）
  request_rejected: -15,     // 申请被拒 ≥8 人且比例 >70%（两个条件同时满足）
  active_week: 3,            // 资料审核通过 + 持续活跃，每周 +3，累计上限 +15
};
export const ACTIVE_WEEK_CAP = 15;

// 取分数；没有行就给默认值（不写库，读接口不该有副作用）
export async function getTrust(env, userId) {
  try {
    const row = await env.DB.prepare('SELECT * FROM trust_score WHERE user_id = ?').bind(userId).first();
    if (row) return row;
  } catch {}
  return { user_id: userId, score: TRUST_START, band: bandOf(TRUST_START), updated_at: 0 };
}

export async function getTrustMap(env, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  try {
    const rows = await env.DB.prepare(
      `SELECT * FROM trust_score WHERE user_id IN (${ids.map(() => '?').join(',')})`
    ).bind(...ids).all();
    for (const r of rows.results) map.set(r.user_id, r);
  } catch {}
  return map;
}

// 核心写入口：所有扣分/加分都走这里，永远记一条 trust_events，便于事后审计。
// 分数夹在 0–100。
export async function trustApply(env, userId, delta, reason, ref = '') {
  if (!userId || !delta) return null;
  const cur = await getTrust(env, userId);
  const score = Math.max(0, Math.min(100, cur.score + delta));
  const band = bandOf(score);
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO trust_score (user_id, score, band, updated_at) VALUES (?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET score=excluded.score, band=excluded.band, updated_at=excluded.updated_at`)
      .bind(userId, score, band, t),
    env.DB.prepare('INSERT INTO trust_events (id, user_id, delta, reason, ref, score, created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(uid(), userId, delta, reason, ref, score, t),
  ]);
  return { user_id: userId, score, band };
}

/* ---------------- 信号：人工核实举报成立 ---------------- */
// 由后台「举报成立」时调用。重复举报只算一次（reports 已有唯一约束，这里是第二道闸）。
export async function onReportUpheld(env, targetId, reportId) {
  const dup = await env.DB.prepare(
    "SELECT id FROM trust_events WHERE user_id = ? AND reason = 'report_upheld' AND ref = ? LIMIT 1"
  ).bind(targetId, reportId).first('id');
  if (dup) return null;
  return trustApply(env, targetId, WEIGHTS.report_upheld, 'report_upheld', reportId);
}

/* ---------------- 信号：≥3 个不同用户拉黑 ---------------- */
// blocks 主键是 (user_id, blocked_id)，天然去重，所以直接 count。
export async function onBlockChange(env, targetId) {
  const n = (await env.DB.prepare('SELECT COUNT(*) n FROM blocks WHERE blocked_id = ?').bind(targetId).first('n')) || 0;
  if (n < 3) return null;
  // 同一个人只因为「达到 3 人门槛」扣一次，之后再多人拉黑不重复扣
  const dup = await env.DB.prepare(
    "SELECT id FROM trust_events WHERE user_id = ? AND reason = 'block_3' LIMIT 1"
  ).bind(targetId).first('id');
  if (dup) return null;
  return trustApply(env, targetId, WEIGHTS.block_3, 'block_3', String(n));
}

/* ---------------- 信号：申请被拒 ≥8 人且比例 >70% ---------------- */
// 两个条件必须同时满足，否则一个刚注册、只被拒过一次的人就被扣分了。
export async function onRequestRejected(env, targetId) {
  const row = await env.DB.prepare(`SELECT COUNT(*) n,
      SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) rej
    FROM contact_requests WHERE target_id = ?`).bind(targetId).first();
  const n = Number(row && row.n) || 0;
  const rej = Number(row && row.rej) || 0;
  if (n < 8 || rej / n <= 0.7) return null;
  const dup = await env.DB.prepare(
    "SELECT id FROM trust_events WHERE user_id = ? AND reason = 'request_rejected' LIMIT 1"
  ).bind(targetId).first('id');
  if (dup) return null;
  return trustApply(env, targetId, WEIGHTS.request_rejected, 'request_rejected', `${rej}/${n}`);
}

/* ---------------- 信号：持续活跃（加分，封顶） ---------------- */
// 每周最多加一次；累计到 ACTIVE_WEEK_CAP 就停。只做加分项，不做惩罚。
export async function onActiveWeek(env, userId) {
  const gained = (await env.DB.prepare(
    "SELECT COALESCE(SUM(delta),0) s FROM trust_events WHERE user_id = ? AND reason = 'active_week'"
  ).bind(userId).first('s')) || 0;
  if (gained >= ACTIVE_WEEK_CAP) return null;
  const last = await env.DB.prepare(
    "SELECT created_at FROM trust_events WHERE user_id = ? AND reason = 'active_week' ORDER BY created_at DESC LIMIT 1"
  ).bind(userId).first('created_at');
  if (last && now() - last < 7 * 86400) return null;
  return trustApply(env, userId, Math.min(WEIGHTS.active_week, ACTIVE_WEEK_CAP - gained), 'active_week');
}

/* ---------------- 人工调整 ---------------- */
export async function trustAdjust(env, who, req) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.user_id || '');
  const delta = Number(b.delta);
  if (!id) return err('缺 user_id');
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100) return err('delta 要是 -100..100 的非零整数');
  const r = await trustApply(env, id, delta, 'admin', String(b.note || '').slice(0, 200));
  if (!r) return err('调整失败', 500);
  await audit(env, who, 'trust_adjust', `${id} ${delta > 0 ? '+' : ''}${delta} ${String(b.note || '')}`.trim());
  return json({ ok: true, ...r });
}

// 用户自己看自己的：只给分数和档位，不暴露权重公式以外的内部阈值细节
export async function myTrust(env, me) {
  const cur = await getTrust(env, me.id);
  const events = await env.DB.prepare(
    'SELECT delta, reason, created_at FROM trust_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
  ).bind(me.id).all();
  return json({
    score: cur.score,
    band: cur.band,
    // 观察档没有实际惩罚，所以文案里不写「处罚」两个字
    text: cur.band === 'limited' ? '部分内容目前仅自己可见，原因可在工单里问'
      : cur.band === 'watch' ? '一切正常'
      : '一切正常',
    events: events.results.map(e => ({ delta: e.delta, reason: e.reason, at: e.created_at })),
  });
}

/* ---------------- 后台 ---------------- */
// 管理员看一个人或一批人的分数 + 变动流水。
// 权重表也一起回给前端，方便管理员理解「为什么掉分」——后台不需要保密。
export async function trustDetail(env, url) {
  const one = String(url.searchParams.get('user_id') || '');
  if (one) {
    const cur = await getTrust(env, one);
    const events = await env.DB.prepare(`SELECT delta, reason, ref, score, created_at
        FROM trust_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`).bind(one).all();
    const u = await env.DB.prepare('SELECT id, nickname, city, email, status FROM users WHERE id = ?').bind(one).first();
    return json({ user: u || null, score: cur.score, band: cur.band, events: events.results, weights: WEIGHTS, bands: TRUST_BANDS.map(b => ({ band: b.band, max: b.max })) });
  }
  // 列表：只列有行的人和最低的那批——没行的都是默认 60，列出来没意义
  const rows = await env.DB.prepare(`SELECT t.*, u.nickname, u.city, u.status ustatus
      FROM trust_score t LEFT JOIN users u ON u.id = t.user_id
      ORDER BY t.score ASC, t.updated_at DESC LIMIT 200`).all();
  const counts = await env.DB.prepare("SELECT band, COUNT(*) n FROM trust_score GROUP BY band").all();
  return json({
    list: rows.results,
    counts: Object.fromEntries(counts.results.map(r => [r.band, r.n])),
    weights: WEIGHTS,
    bands: TRUST_BANDS.map(b => ({ band: b.band, max: b.max })),
    start: TRUST_START,
  });
}

