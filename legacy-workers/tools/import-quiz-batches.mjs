// 批量导入 tools/quiz-batch-*.json → 逐条审核通过（进「在用」），最后按分类/方向打印数量。
// 用法：node tools/import-quiz-batches.mjs   （先在本机跑 npm run dev，8787 起好）
import fs from 'node:fs';
import path from 'node:path';
import { mintAdmin, dropAdmin } from '../test/im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_USER = 'quiz-batch-tmp';
const files = ['quiz-batch-medguide.json', 'quiz-batch-medcare.json', 'quiz-batch-slang.json', 'quiz-batch-anime.json'];

let cookie = '';
async function call(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = null;
  try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
}

const { cookie: asid } = mintAdmin(ADMIN_USER, 'tmp-' + Date.now());
cookie = asid;
try {
  const allIds = [];
  for (const f of files) {
    const p = path.join('tools', f);
    const text = fs.readFileSync(p, 'utf8');
    const arr = JSON.parse(text);
    const imp = await call('POST', '/admin/api/quiz/import', { format: 'json', text });
    if (imp.status !== 200) { console.error(`${f}: 导入失败`, imp.status, JSON.stringify(imp.data)); process.exit(1); }
    const ids = imp.data.ids || [];
    allIds.push(...ids);
    console.log(`${f}: 声明 ${arr.length} 道，导入 ${imp.data.imported} 道，跳过 ${(imp.data.errors || []).length} 道`);
    for (const e of imp.data.errors || []) console.log('   skip row', e.row, e.error);
  }

  let approved = 0;
  for (const id of allIds) {
    const rv = await call('POST', '/admin/api/quiz/review', { id, approve: true });
    if (rv.status === 200) approved++; else console.log('  review fail', id, rv.status, JSON.stringify(rv.data));
  }
  console.log(`审核通过 ${approved} / ${allIds.length}`);

  const list = await call('GET', '/admin/api/quiz?status=active');
  const rows = (list.data && list.data.questions) || [];
  const all = await call('GET', '/admin/api/quiz');
  const allRows = (all.data && all.data.questions) || [];
  const cats = {};
  for (const r of allRows) cats[r.cat] = (cats[r.cat] || 0) + 1;
  console.log('在用总数', rows.length, '| 全部题目', allRows.length);
  console.log('分类：(全部)', JSON.stringify(cats));
  const themes = { 医疗向: ['med', 'aa', 'test', 'risk', 'care'], 圈内黑话: ['slang', 'idea'], 用药指南: ['med', 'aa', 'test', 'risk'], 二次元: ['anime'] };
  for (const [label, cs] of Object.entries(themes)) {
    const n = rows.filter(r => cs.includes(r.cat)).length;
    console.log(`方向 ${label}: 在用 ${n} 道（含本次新增 ${Math.min(20, n)}）`);
  }
} finally {
  dropAdmin(ADMIN_USER);
}
