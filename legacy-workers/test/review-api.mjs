// 审核中心的后端接口测试：/review/summary 与 /review/batch。
// 用法：node test/review-api.mjs   （需本地 8787，DEV_MODE=1）
//
// 重点不是「能通过」，而是「批量不等于放宽」：
// - 重复发同一批，第二次必须全部 missed，不能把已处理的状态改回去；
// - 状态守卫要真的挡住（已上架的题不能被 approve 再动一次）；
// - 参数非法一律 400，不要静默成功。
import { mintAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};

const adminCookie = mintAdmin('reviewapi', 'review-api-123').cookie;
const call = async (method, path, body) => {
  const r = await fetch(BASE + '/admin/api' + path, {
    method,
    headers: { 'content-type': 'application/json', cookie: adminCookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
};

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

/* ---------- summary ---------- */
console.log('== 汇总');
const s = await call('GET', '/review/summary');
ok('summary 200', s.status === 200, JSON.stringify(s.data));
for (const k of ['profile', 'quiz', 'triage', 'reports', 'homes', 'shadow', 'total']) {
  ok(`summary 含 ${k}`, typeof s.data?.[k] === 'number', typeof s.data?.[k]);
}
ok('total = 四类待办之和', s.data.total === s.data.profile + s.data.quiz + s.data.triage + s.data.reports,
  `total=${s.data.total}`);

/* ---------- 建两题做批量对象 ---------- */
console.log('== 批量：题目');
const mk = async tag => (await call('POST', '/quiz/create', {
  cat: 'med', type: 'single', q: `【接口自检】${tag}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
  opts: ['甲', '乙', '丙', '丁'], a: 1, why: '接口自检用，待会儿删。', score: 1, weight: 1, gate_kind: 'optional',
})).data?.id;
const id1 = await mk('A'), id2 = await mk('B');
ok('两道题都建好了', !!id1 && !!id2, `${id1} ${id2}`);

const b1 = await call('POST', '/review/batch', { kind: 'quiz', action: 'approve', ids: [id1, id2] });
ok('批量通过返回 done=2', b1.status === 200 && b1.data.done === 2 && b1.data.missed.length === 0, JSON.stringify(b1.data));

const b2 = await call('POST', '/review/batch', { kind: 'quiz', action: 'approve', ids: [id1, id2] });
ok('重发同一批全部 missed（状态守卫生效）', b2.status === 200 && b2.data.done === 0 && b2.data.missed.length === 2, JSON.stringify(b2.data));

const bank = await call('GET', '/quiz?status=active');
const bothActive = [id1, id2].every(id => (bank.data.questions || []).some(q => q.id === id));
ok('两题确实变成在用', bothActive);

const b3 = await call('POST', '/review/batch', { kind: 'quiz', action: 'reject', ids: [id1, id2] });
ok('非 pending 的题不能被驳回（done=0）', b3.status === 200 && b3.data.done === 0, JSON.stringify(b3.data));

/* ---------- 参数校验 ---------- */
console.log('== 参数校验');
const errs = [
  [{ kind: 'bogus', action: 'approve', ids: ['x'] }, '未知 kind'],
  [{ kind: 'quiz', action: 'nope', ids: ['x'] }, '未知 action'],
  [{ kind: 'quiz', action: 'approve', ids: [] }, '空 ids'],
  [{ kind: 'profile', action: 'delete', ids: ['x'] }, '资料不支持的 action'],
  [{ kind: 'triage', action: 'purge', ids: ['x'] }, '分诊不支持的 action'],
];
for (const [body, label] of errs) {
  const r = await call('POST', '/review/batch', body);
  ok(`拒绝：${label}`, r.status === 400 && !!r.data?.error, `${r.status} ${JSON.stringify(r.data)}`);
}

const tooMany = await call('POST', '/review/batch', { kind: 'quiz', action: 'approve', ids: Array.from({ length: 201 }, (_, i) => 'x' + i) });
ok('拒绝：超过 200 条', tooMany.status === 400 && /200/.test(tooMany.data?.error || ''), JSON.stringify(tooMany.data));

/* ---------- 幂等去重 ---------- */
const dupIds = await call('POST', '/review/batch', { kind: 'quiz', action: 'reject', ids: [id1, id1, id1] });
ok('同一个 id 重复传会被去重（不是 3 条）', dupIds.status === 200 && dupIds.data.done <= 1, JSON.stringify(dupIds.data));

/* ---------- 资料：不碰真实用户，只验参数面 ---------- */
console.log('== 资料与分诊');
const profBad = await call('POST', '/review/batch', { kind: 'profile', action: 'approve', ids: ['nonexistent-user-id'] });
ok('不存在的用户不会报错，只会记 missed', profBad.status === 200 && profBad.data.done === 0 && profBad.data.missed.length === 1, JSON.stringify(profBad.data));

const tri = await call('GET', '/triage?state=pending');
const triIds = (tri.data.items || []).slice(0, 2).map(x => x.id);
if (triIds.length) {
  const tb = await call('POST', '/review/batch', { kind: 'triage', action: 'review', ids: triIds });
  ok(`分诊批量 review（${triIds.length} 条）`, tb.status === 200 && tb.data.done === triIds.length, JSON.stringify(tb.data));
  const tb2 = await call('POST', '/review/batch', { kind: 'triage', action: 'review', ids: triIds });
  ok('分诊重发全部 missed', tb2.status === 200 && tb2.data.done === 0, JSON.stringify(tb2.data));
} else {
  console.log('  skip 分诊批量（队列为空）');
}

/* ---------- 清理 ---------- */
for (const id of [id1, id2]) {
  if (!id) continue;
  await call('POST', '/quiz/status', { id, status: 'off' });
  await call('POST', '/quiz/delete', { id });
}
const gone = await call('GET', '/quiz?status=off');
ok('自检题已清掉', ![id1, id2].some(id => (gone.data.questions || []).some(q => q.id === id)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
