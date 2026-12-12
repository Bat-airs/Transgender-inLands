import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 个人主页前端：真 Chrome 走一遍 编辑 → 送审 → 审核通过 → 公开页渲染
// 用法：node test/user-home-ui.mjs   需要本地 8787 的 wrangler dev
import { mintAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

// 造一个带邀请码的新账号
async function post(p, body) {
  return fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP }, body: JSON.stringify(body) });
}
const inv = await (await fetch(BASE + '/admin/api/invites/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ max_uses: 1, days: 1, note: 'ub-ui' }) })).json();
const email = `uhomeui-${Date.now()}@example.com`;
const rc = await (await post('/api/auth/request-code', { email })).json();
const vres = await post('/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.devCode, invite: inv.code });
const sc = vres.headers.get('set-cookie') || '';
const sid = sc.split(';')[0].split('=')[1];
const me = await (await fetch(BASE + '/api/me', { headers: { cookie: sc.split(';')[0] } })).json();
ok('注册成功且拿到 id', /^[a-f0-9]{32}$/.test(me.id || ''), String(vres.status));

const { chrome } = await launch("user-home-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const go = async url => { await sendS('Page.navigate', { url }); await sleep(800); };

await sendS('Page.enable'); await sendS('Runtime.enable'); await sendS('Network.enable');
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });
// 第 3 段要打开后台审核页：后台是独立账号，种一份 asid（浏览器请求带不了 x-dev-admin）
const admin = mintAdmin('uhomeuitest', 'uhome-ui-pass-123');
await sendS('Network.setCookie', { name: 'asid', value: admin.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });

/* 1. 编辑页（源码模式） */
await go(BASE + '/#/me/home');
const hasEditor = await waitFor("!!document.querySelector('#hmd') && !!document.querySelector('#hprev') && !!document.querySelector('#gjs')");
ok('我的主页编辑页出现', hasEditor);
ok('GrapesJS 编辑器加载', await waitFor("!!document.querySelector('.gjs-block') && !!document.querySelector('.gjs-frame')", 15000));
await evaluate("document.querySelector('#tab-source').click()");
ok('切到 Markdown 源码模式', await waitFor("!document.querySelector('#source-pane').hidden && document.querySelector('#tab-source').classList.contains('on')"));
const MD = '# 前端测试主页\n\n这是 **Markdown**，还有一个按钮脚本。\n\n```html 200\n<button id="b" onclick="this.textContent=\'点过了\'">点我</button>\n```\n';
await evaluate(`(()=>{const t=document.querySelector('#hmd');t.value=${JSON.stringify(MD)};t.dispatchEvent(new Event('input'));return true})()`);
ok('实时预览渲染 Markdown', await waitFor("document.querySelector('#hprev').textContent.includes('前端测试主页')"));
await evaluate("document.querySelector('#gj-save').click()");
ok('保存后显示已发布', await waitFor("document.body.textContent.includes('已发布')"));
const mine = await (await fetch(BASE + '/api/me/home', { headers: { cookie: `sid=${sid}` } })).json();
ok('保存后直接发布', mine.home.status === 'approved' && mine.home.md.includes('前端测试主页'), JSON.stringify(mine).slice(0, 120));

/* 2. 审核通过后公开页 */
await fetch(BASE + '/admin/api/homes/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id: me.id, approve: true }) });
await go(BASE + '/#/u/' + me.id);
ok('公开页显示主页内容', await waitFor("document.querySelector('.home-md') && document.querySelector('.home-md').textContent.includes('前端测试主页')"));
ok('渲染出沙盒 iframe', await evaluate("!!document.querySelector('.home-md iframe')"));
const sandbox = await evaluate("document.querySelector('.home-md iframe').getAttribute('sandbox')");
ok('iframe 带 allow-scripts 且无 allow-same-origin', /allow-scripts/.test(sandbox || '') && !/allow-same-origin/.test(sandbox || ''), String(sandbox));
await shot('uhome-public.png');

/* 3. 后台审核页 */
await go(BASE + '/admin#homes');
const adminOk = await waitFor("document.querySelector('#app').textContent.includes('用户主页') && !document.querySelector('#app').textContent.includes('加载中')");
ok('后台用户主页页可用', adminOk, adminOk ? '' : String(await evaluate('document.body.innerText.slice(0,300)')));
const tab = await evaluate("!!document.querySelector('[href=\"#homes\"]')");
ok('后台侧栏有「用户主页」', tab);

await closeAll();
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

