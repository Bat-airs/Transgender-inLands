// 把 tools/quiz-culture.json（跨性别文化题：旗、纪念日、术语、圈子梗）导进本地题库，再逐条审核通过。
// 用法：node tools/import-quiz-culture.mjs   （先在仓库根目录 npm run dev，8787 起好）
import fs from 'node:fs';
import { mintAdmin, dropAdmin } from '../test/im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_USER = 'quiz-culture-tmp';
const data = fs.readFileSync(new URL('./quiz-culture.json', import.meta.url), 'utf8');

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
  const imp = await call('POST', '/admin/api/quiz/import', { format: 'json', text: data });
  if (imp.status !== 200) { console.error('导入失败', imp.status, JSON.stringify(imp.data)); process.exit(1); }
  const ids = imp.data.ids || [];
  console.log(`导入 ${imp.data.imported} 道，跳过 ${imp.data.errors?.length || 0} 道`);
  for (const e of imp.data.errors || []) console.log('  skip row', e.row, e.error);

  let approved = 0;
  for (const id of ids) {
    const rv = await call('POST', '/admin/api/quiz/review', { id, approve: true });
    if (rv.status === 200) approved++; else console.log('  review fail', id, rv.status, JSON.stringify(rv.data));
  }
  console.log(`审核通过 ${approved} / ${ids.length}`);

  const list = await call('GET', '/admin/api/quiz?status=active&cat=culture');
  const rows = (list.data && list.data.questions) || [];
  console.log(`在用·跨性别文化 ${rows.length} 道`);
  for (const r of rows) console.log('  -', r.id, r.type || 'single', r.q);
} finally {
  dropAdmin(ADMIN_USER);
}
