// 路由 / 消息页测试：点导航「申请」不再掉进用户名 404；404 页是实底卡片且文字够清楚。
// 用法：node test/route-msg.mjs   需要本地 8787 的 wrangler dev
import { mintAdmin, dropAdmin } from './im-session.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '203.0.113.77';

/* ---------- 一次性用户（带资料，能进应用页） ---------- */
async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}
const email = `route-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@example.com`;
const nick = '路由测试' + Math.floor(Math.random() * 900 + 100);
const { cookie: adminCookie } = mintAdmin('routetest', 'routetest-pass-123');
const bank = new Map(((await call('GET', '/admin/api/quiz?status=active', undefined, adminCookie)).d.questions || []).map(q => [q.id, q.answersText || []]));
const inv = await call('POST', '/admin/api/invites/create', { max_uses: 1, days: 1, note: '路由测试' }, adminCookie);
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', {
  handle: 'r' + email.replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code,
});
ok('注册拿到会话', !!vc.cookie, JSON.stringify(vc.d).slice(0, 120));
const cookie = vc.cookie;
const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
const right = {};
for (const q of paper.d.questions) {
  const texts = bank.get(q.id) || [];
  right[q.id] = q.type === 'multi' ? texts : (texts[0] || '__unknown__');
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, cookie);
await call('PUT', '/api/me/profile', { nickname: nick, city: '上海', contact_type: 'qq', contact_value: '1', consent: true, gate: good.d.token }, cookie);

/* ---------- Chrome ---------- */
const { chrome } = await launch("route-msg");
const __p = await newPage();
const { ev } = __p;
const s = __p.s;
await s('Network.setCookie', { name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });

/* ---------- 1. 导航「申请」不再 404 ---------- */
await s('Page.navigate', { url: BASE + '/#/requests' }); await sleep(2000);
ok('「申请」页渲染出标题', (await ev("document.querySelector('#app h1')?.textContent")) === '申请');
ok('「申请」页没有掉进「没有找到这个用户名」', !(await ev("!!document.querySelector('.page-msg')")));
await shot('route-requests.png');

/* ---------- 2. 真的找不到用户名：实底卡片 ---------- */
await s('Page.navigate', { url: BASE + '/#/no_such_handle' }); await sleep(1800);
ok('404 有消息卡片', await waitFor("!!document.querySelector('.page-msg')"));
ok('卡片里是「没有找到这个用户名」', (await ev("document.querySelector('.page-msg .err')?.textContent")) === '没有找到这个用户名');
ok('卡片不是透明的（有背景色）', !/rgba?\(\d+, \d+, \d+, 0\)/.test(await ev("getComputedStyle(document.querySelector('.page-msg')).backgroundColor")));
ok('给了回群岛的按钮', (await ev("document.querySelector('.page-msg .pm-act a')?.textContent")) === '回群岛');

/* ---------- 3. 用户那套配色（mtf × 液态玻璃）下逐像素量对比度 ---------- */
async function contrastOfErr(theme, skin) {
  await ev(`document.documentElement.setAttribute('data-color-theme', ${JSON.stringify(theme)}); document.documentElement.setAttribute('data-skin', ${JSON.stringify(skin)})`);
  await sleep(700);
  const rect = JSON.parse(await ev(`(() => {
    const r = document.querySelector('.page-msg .err').getBoundingClientRect();
    return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height, color: getComputedStyle(document.querySelector('.page-msg .err')).color });
  })()`));
  const shotData = (await s('Page.captureScreenshot', { format: 'png' })).data;
  return await ev(`(async () => {
    const img = new Image(); img.src = 'data:image/png;base64,${shotData}';
    await new Promise(r => { img.onload = r; img.onerror = r; });
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
    const { x, y, w, h, color } = ${JSON.stringify(rect)};
    const data = ctx.getImageData(Math.max(0, Math.floor(x) + 1), Math.max(0, Math.floor(y) + 1), Math.max(1, Math.floor(w) - 2), Math.max(1, Math.floor(h) - 2)).data;
    const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
    const px = []; for (let i = 0; i < data.length; i += 4) px.push([data[i], data[i + 1], data[i + 2]]);
    px.sort((a, b) => lum(a) - lum(b));
    const bg = px[Math.floor(px.length * 0.5)];
    const m = color.match(/rgba?\\(([^)]+)\\)/); const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    const a = p.length > 3 ? p[3] : 1;
    const fg = [p[0] * a + bg[0] * (1 - a), p[1] * a + bg[1] * (1 - a), p[2] * a + bg[2] * (1 - a)];
    const l1 = lum(fg), l2 = lum(bg);
    return Math.round(((Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)) * 100) / 100;
  })()`);
}
for (const [theme, skin] of [['mtf', 'liquid'], ['paper', 'paper'], ['one-light', 'liquid'], ['rose-dawn', 'liquid'], ['mtf-night', 'liquid']]) {
  const cr = await contrastOfErr(theme, skin);
  ok(`${theme} × ${skin} 的 404 文字对比度 ${cr}:1 ≥ 4.5`, cr >= 4.5, String(cr));
}
await ev("document.documentElement.setAttribute('data-color-theme','mtf'); document.documentElement.setAttribute('data-skin','liquid')");
await sleep(600);
await shot('route-msg-liquid.png');

/* ---------- 收尾 ---------- */
dropAdmin('routetest');
await closeAll();
setTimeout(() => { console.log(`\n${okN} passed, ${badN} failed`); process.exit(badN ? 1 : 0); }, 300);
