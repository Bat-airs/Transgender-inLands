import './dev-admin.mjs';
// GrapesJS 可视化主页：保存、消毒、审核可见性、大小限制
// 用法：node test/home-builder.mjs（需本地 8787 的 wrangler dev）
import { QUIZ } from '../src/quiz.js';
import { gateAnswers } from './im-session.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const byId = new Map(QUIZ.map(q => [q.id, q]));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}
async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}
const admin = (m, p, b) => call(m, '/admin/api' + p, b);
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'home-builder' });
const email = `hbu-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code });
ok('测试账号登录', vc.status === 200 && vc.cookie.startsWith('sid='));
const cookie = vc.cookie;
const me = (await call('GET', '/api/me', undefined, cookie)).d;
const id = me.id;
const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
const right = {};
const dbAns = gateAnswers(paper.d.questions || []);
for (const q of paper.d.questions) {
  const src = byId.get(q.id);
  right[q.id] = src ? src.opts[src.a] : (q.opts || [])[dbAns[q.id] ?? 0];
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, cookie);
const token = good.d.token;
await call('PUT', '/api/me/profile', { nickname: '可视化甲', city: '四川', contact_type: 'qq', contact_value: '1', consent: true, gate: token }, cookie);

console.log('== 保存与消毒');
const html = '<h1>我的可视化主页</h1>\n<script>alert("x")</script><p onmouseover="alert(1)">段落</p><a href="javascript:alert(1)">坏链接</a><img src="/api/u/' + id + '/home/img/x">';
const css = 'h1{color:#c2506f;font-size:28px}';
const project = { pages: [{ name: 'page', components: [{ type: 'text', content: 'x' }], styles: [] }], assets: [] };
let r = await call('PUT', '/api/me/home', {
  md: '**Markdown 后备内容**',
  builder: { html, css, project },
}, cookie);
ok('保存可视化主页（直接发布）', r.status === 200 && r.d.status === 'approved', JSON.stringify(r.d));

let mine = (await call('GET', '/api/me/home', undefined, cookie)).d.home;
ok('html 存下来并剥掉脚本', mine.html.includes('我的可视化主页') && !/<script/i.test(mine.html) && !/onmouseover/i.test(mine.html) && !/javascript:/i.test(mine.html), mine.html.slice(0, 200));
ok('css / project 存下来', mine.css.includes('c2506f') && mine.project.includes('components'), JSON.stringify({ css: mine.css.slice(0, 40), project: mine.project.slice(0, 40) }));
ok('Markdown 也保留', mine.md.includes('Markdown 后备内容'));

console.log('== 直接发布可见性');
const anon = await call('GET', `/api/u/${id}/home`);
ok('保存后匿名直接能看到页面', anon.status === 200 && anon.d.home && anon.d.home.html.includes('我的可视化主页'), JSON.stringify(anon.d.home));
const ownerView = (await call('GET', `/api/u/${id}/home`, undefined, cookie)).d.home;
ok('本人能看到自己的页面', !!ownerView && ownerView.html.includes('我的可视化主页'));

await admin('POST', '/user', { id, action: 'approve' });
const pub = await call('GET', `/api/u/${id}/home`);
ok('公开页返回 html/css', pub.d.home && pub.d.home.html.includes('我的可视化主页') && pub.d.home.css.includes('c2506f'));
ok('公开接口不返回工程 JSON', pub.d.home.project === undefined, Object.keys(pub.d.home || {}).join(','));
ok('公开接口不返回 reason/内部字段', pub.d.home.reason === undefined);

console.log('== 再保存直接生效 / 管理员可下架');
r = await call('PUT', '/api/me/home', { md: '', builder: { html: '<p>新版</p>', css: '', project: { pages: [] } } }, cookie);
ok('再保存也是直接发布', r.status === 200 && r.d.status === 'approved');
const after = (await call('GET', `/api/u/${id}/home`)).d.home;
ok('新版本立即公开可见', !!after && after.html.includes('新版'));

await admin('POST', '/homes/review', { user_id: id, approve: false, reason: '巡查下架' });
const down = await call('GET', `/api/u/${id}/home`);
ok('管理员下架后公开看不到', down.status === 200 && down.d.home === null, JSON.stringify(down.d.home));
const ownDown = (await call('GET', `/api/u/${id}/home`, undefined, cookie)).d.home;
ok('本人仍能看到被下架版本', !!ownDown && ownDown.status === 'rejected');
await admin('POST', '/homes/review', { user_id: id, approve: true });
const back = (await call('GET', `/api/u/${id}/home`)).d.home;
ok('恢复后重新公开', !!back && back.html.includes('新版'));

console.log('== 大小与清空');
let big = 'x'.repeat(80001);
r = await call('PUT', '/api/me/home', { md: '', builder: { html: big, css: '', project: {} } }, cookie);
ok('HTML 超长被拒', r.status === 400 && /太大/.test(r.d.error), JSON.stringify(r.d));
r = await call('PUT', '/api/me/home', { md: '', builder: { html: '<p>x</p>', css: 'a'.repeat(40001), project: {} } }, cookie);
ok('CSS 超长被拒', r.status === 400 && /太大/.test(r.d.error));
r = await call('PUT', '/api/me/home', { md: '', builder: { html: '<p>x</p>', css: '', project: { x: 'y'.repeat(300001) } } }, cookie);
ok('工程数据超长被拒', r.status === 400 && /太大/.test(r.d.error));

r = await call('PUT', '/api/me/home', { md: '只有 Markdown' }, cookie);
ok('不带 builder 保存会清空可视化页', r.status === 200);
mine = (await call('GET', '/api/me/home', undefined, cookie)).d.home;
ok('html/css/project 都清空，md 保留', mine.html === '' && mine.css === '' && mine.project === '' && mine.md === '只有 Markdown',
  JSON.stringify({ h: mine.html, c: mine.css, p: mine.project, m: mine.md }));

await call('DELETE', '/api/me', undefined, cookie);
await admin('POST', '/user', { id, action: 'delete' }).catch(() => {});
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

