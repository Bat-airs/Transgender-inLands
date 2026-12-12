// 把 tools/quiz-yaoniang-sky.json 批量导进本地题库，然后逐条审核通过（进「在用」）。
// 用法：node tools/import-yaoniang-sky.mjs   （先在仓库根目录 npm run dev，8787 起好）
import fs from 'node:fs';
import { mintAdmin, dropAdmin } from '../test/im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_USER = 'quiz-import-tmp';
const data = fs.readFileSync(new URL('./quiz-yaoniang-sky.json', import.meta.url), 'utf8');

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

  const list = await call('GET', '/admin/api/quiz?status=active&cat=anime');
  const rows = (list.data && list.data.questions) || [];
  const mine = rows.filter(r => String(r.src_name || '').includes('药娘的天空'));
  console.log(`在用·二次元 共 ${rows.length} 道，其中本书 ${mine.length} 道`);
  for (const r of mine) console.log('  -', r.id, r.q);
} finally {
  dropAdmin(ADMIN_USER);
}
