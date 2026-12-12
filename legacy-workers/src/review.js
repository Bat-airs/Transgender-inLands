// 审核中心的批量操作。
//
// 为什么要有这个文件：逐条点审核在积压几十条时会把人耗死，结果就是「审核不动」——
// 而审核不动等于所有人的资料都卡在待审、看不到彼此的站内私信。
//
// 三条纪律：
// 1. 批量 ≠ 放宽。每条更新都带状态守卫（`AND status='pending'` 之类），
//    选了已经处理过的条目不会把它改成别的状态，只在返回里报为 missed。
// 2. 上限 200 条。一次几千条只会让请求超时，然后管理员不知道做没做。
// 3. 每条都写 audit。批量操作最怕事后查不到是谁干的。

import { now, json, err, audit } from './lib.js';

export const REVIEW_KINDS = ['profile', 'quiz', 'triage'];
export const REVIEW_MAX_BATCH = 200;

// 资料：通过 / 退回 / 封禁（和 admin.js 里逐条那套保持一致）
const PROFILE_SQL = {
  approve: 'reviewed=1',
  reject: "reviewed=0, status='hidden'",
  ban: "status='banned'",
};

function pickIds(raw) {
  return [...new Set((Array.isArray(raw) ? raw : []).map(x => String(x == null ? '' : x).trim()).filter(Boolean))];
}

// D1 batch 的每条结果都带 meta.changes；取不到就当 0（保守，宁可报 missed）
const changesOf = r => (r && r.meta && typeof r.meta.changes === 'number') ? r.meta.changes : 0;

// 审核中心的待办计数。一个请求拿全，用来画导航角标和各 tab 上的数字，
// 免得每开一个页面就打四五个接口。
export async function reviewSummary(env) {
  const one = async (sql, ...args) => {
    try { return (await env.DB.prepare(sql).bind(...args).first('n')) || 0; } catch { return 0; }
  };
  const profile = await one("SELECT COUNT(*) n FROM users WHERE status='active' AND reviewed=0 AND consent_at IS NOT NULL");
  const quiz = await one("SELECT COUNT(*) n FROM quiz_questions WHERE status='pending'");
  const triage = await one("SELECT COUNT(*) n FROM triage_queue WHERE state='pending'");
  const reports = await one("SELECT COUNT(*) n FROM reports WHERE status='open'");
  // 用户主页没有「待审」概念：保存即发布，后台是事后巡查。
  // 所以这里给的是「正在线上、需要巡查」的数量，不算进待办。
  const homes = await one("SELECT COUNT(*) n FROM user_home WHERE status='approved'");
  const shadow = await one("SELECT COUNT(*) n FROM shadow_bans WHERE lifted_at IS NULL AND expires_at > ?", now());
  return json({ profile, quiz, triage, reports, homes, shadow, total: profile + quiz + triage + reports });
}

export async function reviewBatch(env, who, req) {
  const b = await req.json().catch(() => ({}));
  const kind = String(b.kind || '');
  const action = String(b.action || '');
  const ids = pickIds(b.ids);

  if (!REVIEW_KINDS.includes(kind)) return err('kind 只能是 ' + REVIEW_KINDS.join(' / '));
  if (!ids.length) return err('没有选中任何一条');
  if (ids.length > REVIEW_MAX_BATCH) return err(`一次最多处理 ${REVIEW_MAX_BATCH} 条`);

  const t = now();

  if (kind === 'profile') {
    const sql = PROFILE_SQL[action];
    if (!sql) return err('资料审核只支持 approve / reject / ban');
    // 通过/退回只对「已交资料、在用」的人生效；封禁不限状态
    const guard = action === 'ban' ? '' : " AND status = 'active'";
    const res = await env.DB.batch(ids.map(id =>
      env.DB.prepare(`UPDATE users SET ${sql} WHERE id = ?${guard}`).bind(id)));
    if (action === 'ban') {
      await env.DB.batch(ids.map(id => env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id)));
    }
    const done = [];
    const missed = [];
    res.forEach((r, i) => (changesOf(r) ? done : missed).push(ids[i]));
    for (const id of done) await audit(env, who, 'admin_' + action, id);
    return json({ ok: true, kind, action, done: done.length, missed });
  }

  if (kind === 'quiz') {
    const st = { approve: 'active', reject: 'rejected' }[action];
    if (!st) return err('题目审核只支持 approve / reject');
    const res = await env.DB.batch(ids.map(id =>
      env.DB.prepare("UPDATE quiz_questions SET status = ?, updated_by = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
        .bind(st, who, t, id)));
    const done = [];
    const missed = [];
    res.forEach((r, i) => (changesOf(r) ? done : missed).push(ids[i]));
    for (const id of done) await audit(env, who, 'quiz_' + action, id);
    return json({ ok: true, kind, action, done: done.length, missed });
  }

  // triage：只有「看过了」和「撤下」两个结局，和逐条版一致
  const st = { review: 'reviewed', dismiss: 'dismissed' }[action];
  if (!st) return err('分诊只支持 review / dismiss');
  const res = await env.DB.batch(ids.map(id =>
    env.DB.prepare("UPDATE triage_queue SET state = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND state = 'pending'")
      .bind(st, who, t, id)));
  const done = [];
  const missed = [];
  res.forEach((r, i) => (changesOf(r) ? done : missed).push(ids[i]));
  for (const id of done) await audit(env, who, 'triage_' + st, id);
  return json({ ok: true, kind, action, done: done.length, missed });
}
