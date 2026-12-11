import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 全页覆盖层（ ```html full ）：真 Chrome 验证铺满视口、不吃鼠标、键盘能转发进 iframe
// 用法：node test/home-full.mjs   需要本地 8787 的 wrangler dev

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

async function post(p, body, headers = {}) {
  return fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...headers }, body: JSON.stringify(body) });
}
const inv = await (await post('/admin/api/invites/create', { max_uses: 1, days: 1, note: 'full-ui' })).json();
const email = `fullui-${Date.now()}@example.com`;
const rc = await (await post('/api/auth/request-code', { email })).json();
const vres = await post('/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.devCode, invite: inv.code });
const sc = vres.headers.get('set-cookie') || '';
const sid = sc.split(';')[0].split('=')[1];
const me = await (await fetch(BASE + '/api/me', { headers: { cookie: sc.split(';')[0] } })).json();
ok('注册成功且拿到 id', /^[a-f0-9]{32}$/.test(me.id || ''), String(vres.status));

const MD = '# 全页覆盖层测试\n\n下面这块是 `html full`，应该铺满整个视口。\n\n```html full\n'
  + '<div id="tag" style="position:fixed;top:40px;left:40px;color:#16a34a;font:600 20px sans-serif">FULL</div>\n'
  + '<script>window.addEventListener("message",function(e){if(e.data&&e.data.__mdKey){parent.postMessage({got:e.data.__mdKey},"*")}});'
  + 'parent.postMessage({ready:1},"*");<\/script>\n```\n';
await fetch(BASE + '/api/me/home', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: `sid=${sid}` }, body: JSON.stringify({ md: MD }) });
await fetch(BASE + '/admin/api/homes/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id: me.id, approve: true }) });

const { chrome } = await launch("home-full");
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Page.navigate', { url: BASE + '/#/u/' + me.id });
await sleep(900);

ok('渲染出全页覆盖 iframe', await waitFor("!!document.querySelector('.home-md iframe[data-full]')"));
const box = await evaluate(`(()=>{const f=document.querySelector('iframe[data-full]');if(!f)return null;
  const r=f.getBoundingClientRect(),s=getComputedStyle(f);
  return {x:r.x,y:r.y,w:r.width,h:r.height,vw:innerWidth,vh:innerHeight,pos:s.position,pe:s.pointerEvents,z:s.zIndex,op:s.opacity,sb:f.getAttribute('sandbox')};})()`);
ok('铺满视口（fixed + 100%×100%）', !!box && box.pos === 'fixed' && Math.abs(box.w - box.vw) <= 2 && Math.abs(box.h - box.vh) <= 2, JSON.stringify(box));
ok('不吃鼠标（pointer-events:none）', !!box && box.pe === 'none', box && box.pe);
ok('仍是沙盒 iframe（有 allow-scripts、无 allow-same-origin）',
  !!box && /allow-scripts/.test(box.sb || '') && !/allow-same-origin/.test(box.sb || ''), box && box.sb);

// 键盘转发：外层按方向键，iframe 收到后回一条消息
await evaluate("window.__got=null;window.addEventListener('message',e=>{if(e.data&&e.data.got)window.__got=e.data.got});1");
await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));1");
await sleep(300);
ok('方向键从页面转发进 iframe', (await evaluate('window.__got')) === 'ArrowLeft', String(await evaluate('window.__got')));

ok('正文仍然可见（覆盖层是透明的）', await evaluate("document.querySelector('.home-md').textContent.includes('全页覆盖层测试')"));
await shot('home-full.png');

await closeAll();
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

