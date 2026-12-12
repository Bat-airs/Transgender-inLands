import './dev-admin.mjs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
// 注册用户名 UI：登录页「用户名」和邀请码一起问；注册后资料页用户名锁定不可改。
// 用法：node test/register-handle-ui.mjs（需本地 8787 的 wrangler dev）
import fs from 'node:fs';
import path from 'node:path';
import { rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const invRes = await fetch(BASE + '/admin/api/invites/create', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ max_uses: 1, days: 1, note: '注册用户名 UI 测试' }),
});
const invite = (await invRes.json()).code;
if (!invite) { console.error('邀请码没生成'); process.exit(2); }

const { chrome } = await launch("register-handle-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const go = async url => { await sendS('Page.navigate', { url }); await sleep(600); };
await sendS('Page.enable'); await sendS('Runtime.enable'); await sendS('Network.enable');
// 测试专用假 IP，避开本机「同一 IP 一小时 10 次发码」的限流
await sendS('Network.setExtraHTTPHeaders', { headers: { 'cf-connecting-ip': '192.0.2.' + (Math.floor(Math.random() * 200) + 1) } });

const email = `rhui-${Date.now()}@example.com`;
const handle = 'rhui' + String(Date.now()).slice(-8);

console.log('== 注册页：用户名和邀请码一起问');
await go(BASE + '/#/register');
ok('注册页表单出现', await waitFor("!!document.querySelector('#f1')"));
await evaluate(`(() => { document.querySelector('#consent').checked = true; document.querySelector('#email').value = ${JSON.stringify(email)}; document.querySelector('#f1').requestSubmit(); return true; })()`);
ok('进入验证码步骤', await waitFor("!!document.querySelector('#f2') && !document.querySelector('#f2').hidden"));
const hasHandle = await evaluate("!!document.querySelector('#f2 #handle')");
const hasInvite = await evaluate("!!document.querySelector('#f2 #invite')");
ok('验证码页有「用户名」输入框', hasHandle);
ok('验证码页有「邀请码」输入框（和用户名一起）', hasInvite);
const handleLabel = await evaluate("(document.querySelector('#f2 #handle').closest('form').textContent.includes('用户名'))");
ok('页面上写明用户名', handleLabel);
ok('页面上写明设定后不可更改', await evaluate("document.querySelector('#f2').textContent.includes('不可更改')"));
await evaluate(`(() => {
  document.querySelector('#f2 #handle').value = ${JSON.stringify(handle)};
  document.querySelector('#f2 #invite').value = ${JSON.stringify(invite)};
  return true;
})()`);
await waitFor("document.querySelector('#f2 #code').value.length === 6");
await evaluate("(() => { document.querySelector('#f2').requestSubmit(); return true; })()");
ok('注册后进入准入/资料流程', await waitFor("location.hash.includes('#/gate') || location.hash.includes('#/me/edit')", 10000), await evaluate('location.hash'));

// 拿到浏览器里的会话，走 API 把准入题过了，再回资料页看锁定状态
const cookies = await sendS('Network.getCookies', { urls: [BASE] });
const sid = (cookies.cookies.find(c => c.name === 'sid') || {}).value || '';
ok('浏览器里有本站会话 cookie', !!sid);
const byId = new Map(rows("SELECT id, opts, answer FROM quiz_questions WHERE status='active'")
  .map(r => [r.id, { opts: JSON.parse(r.opts || '[]'), a: (JSON.parse(r.answer || '[]') || [])[0] }]));
const gate = async (p, body) => {
  const r = await fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie: 'sid=' + sid, 'cf-connecting-ip': '203.0.113.99' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};
const paper = await gate('/api/quiz/gate');
const right = {};
for (const q of paper.questions) { const src = byId.get(q.id); if (!src) continue; right[q.id] = src.opts[src.a]; }
const good = await gate('/api/quiz/gate', { answers: right, paper: paper.paper });
ok('准入题通过', good.passed === true, JSON.stringify(good));

console.log('== 资料页：用户名已锁定');
await go(BASE + '/?reload=' + Date.now() + '#/me/edit');
ok('资料页出现', await waitFor("!!document.querySelector('#pf')"));
ok('用户名输入框存在', await evaluate("!!document.querySelector('#f-handle')"));
ok('用户名输入框只读', await evaluate("(document.querySelector('#f-handle') || {}).readOnly === true"));
ok('用户名值正确', (await evaluate("document.querySelector('#f-handle').value")) === handle, await evaluate("document.querySelector('#f-handle').value"));
ok('显示「已锁定」标记', await evaluate("document.querySelector('.pill.locked') && document.querySelector('.pill.locked').textContent.includes('已锁定')"));
ok('卡片文案写明不可更改', await evaluate("document.querySelector('#pf').textContent.includes('不能再改')"));
await sendS('Page.captureScreenshot', { format: 'png' }).then(r => fs.writeFileSync(path.join('test', 'register-handle-locked.png'), Buffer.from(r.data, 'base64')));

console.log(`\n== ${okN} passed, ${badN} failed`);
await closeAll();
process.exit(badN ? 1 : 0);
