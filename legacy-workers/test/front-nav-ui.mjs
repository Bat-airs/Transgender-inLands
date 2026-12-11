// 前台导航改版（左侧分组栏，参考 mtf.wiki/docs 的分组侧栏）真浏览器冒烟
// 用法：node test/front-nav-ui.mjs（需本地 8787 的 wrangler dev）
import fs from 'node:fs';
import { launch, newPage, closeAll } from './_browser.mjs';
import path from 'node:path';
import { mint, befriend } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

/* ---------- 造一条未读私信，验证「私信」角标 ---------- */
const me = mint('test1@example.com');
const peer = mint('test2@example.com');
befriend(me.uid, peer.uid);
const post = async (p, body, cookie) => (await fetch(BASE + p, {
  method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
})).json().catch(() => ({}));
const thread = await post('/api/im/threads', { user_id: me.uid }, peer.cookie);
const tid = thread.thread_id || thread.thread?.id || thread.id;
if (tid) await post('/api/im/threads/' + tid + '/messages', { body: '导航角标检查' }, peer.cookie);
else console.error('没建出私信线程：', JSON.stringify(thread).slice(0, 200));

/* ---------- 起 Chrome ---------- */
const { chrome, errors } = await launch("front-nav-ui");
const __p = await newPage();
const { sendS, ev } = __p;
const go = async h => { await sendS('Page.navigate', { url: BASE + '/' + h }); await sleep(2200); };
const waitFor = async (expr, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(200); } return false; };
const click = sel => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`);
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

/* ---------- 1. 游客：导航在左侧，只有「资料」一组外链 ---------- */
await go('#/');
ok('导航在内容区左侧（不在顶栏）', await ev("!!document.querySelector('.shell > nav#nav.side') && !document.querySelector('header.top nav')"));
ok('游客有 群岛 / 文化作品 / 资料外链 / 登录 / 注册', await ev("(document.querySelector('#nav').innerText.split('\\n').filter(Boolean).join('|'))") === '群岛|文化作品|资料|MtF Wiki|HRT 科普|登录|注册',
  await ev("document.querySelector('#nav').innerText"));
ok('游客的可折叠分组只有「资料」', await ev("[...document.querySelectorAll('#nav details.sn-grp')].map(d=>d.dataset.g).join('|')") === '资料',
  await ev("[...document.querySelectorAll('#nav details.sn-grp')].map(d=>d.dataset.g).join('|')"));
ok('资料组是外链、新窗口打开', await ev(`[...document.querySelectorAll('#nav details[data-g="资料"] a')].every(a=>/^https:\\/\\//.test(a.href) && a.target==='_blank' && a.rel.includes('noopener'))`));
await shot('frontnav-guest.png');

/* ---------- 2. 登录后：四个分组、角标、当前页高亮 ---------- */
const sid = me.cookie.split('=')[1];
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });
// 当前地址和要跳的地址完全相同（只有 hash）时 Page.navigate 不会重载页面，必须显式刷新一次让 /api/me 带上 cookie
await sendS('Page.reload', { ignoreCache: true });
await sleep(2400);
ok('分组依次是 浏览 / 社交 / 我的 / 资料', await ev("[...document.querySelectorAll('#nav details.sn-grp')].map(d=>d.dataset.g).join('|')") === '浏览|社交|我的|资料',
  await ev("[...document.querySelectorAll('#nav details.sn-grp')].map(d=>d.dataset.g).join('|')"));
ok('未读私信角标出现（≥1）', await waitFor("document.querySelector('#nav a[href=\"#/im\"] .badge') && Number(document.querySelector('#nav a[href=\"#/im\"] .badge').textContent) >= 1"),
  await ev("document.querySelector('#nav a[href=\"#/im\"]')?.outerHTML || ''"));
ok('底部有鱼板币和退出', await ev("!!document.querySelector('#nav .sn-foot a.coin-nav') && !!document.querySelector('#nav .sn-foot #logout')"));
ok('首页时「群岛」高亮', await ev("document.querySelector('#nav a.sn-home').classList.contains('on')"));

/* 点「广场」：跳转 + 高亮切到广场 */
await click('#nav .sn-links a[href="#/feed"]');
ok('点广场跳到 #/feed', await waitFor("location.hash === '#/feed'"));
ok('广场链接高亮、群岛取消高亮', await waitFor("document.querySelector('#nav a[href=\"#/feed\"]').classList.contains('on') && !document.querySelector('#nav a.sn-home').classList.contains('on')"));
await shot('frontnav-feed.png');

/* ---------- 3. 当前页所在分组自动展开 + 折叠状态持久化 ---------- */
await click('#nav details[data-g="浏览"] > summary');
ok('点「浏览」标题能折叠', await waitFor("!document.querySelector('#nav details[data-g=\"浏览\"]').open"));
await go('#/im');
ok('进私信页「社交」分组自动展开', await waitFor("document.querySelector('#nav details[data-g=\"社交\"]').open"));
ok('私信链接高亮', await waitFor("document.querySelector('#nav a[href=\"#/im\"]').classList.contains('on')"));
ok('折叠过的「浏览」刷新后仍是折叠', await waitFor("!document.querySelector('#nav details[data-g=\"浏览\"]').open"));
await shot('frontnav-im.png');

/* ---------- 3.5 分组开合是 200ms 手风琴动画（mtf.wiki/docs 同款 ::details-content 过渡） ---------- */
const anim = await ev(`(async () => {
  const d = document.querySelector('#nav details[data-g="社交"]');
  const h = () => Math.round(d.getBoundingClientRect().height * 100) / 100;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  d.open = true; await wait(450);
  const full = h();
  d.open = false; await wait(70);
  const midClose = h();
  await wait(450);
  const closed = h();
  d.open = true; await wait(70);
  const midOpen = h();
  await wait(450);
  return { full, midClose, closed, midOpen };
})()`);
ok('收起分组有中间高度（200ms 过渡，非瞬变）', anim.closed < anim.midClose && anim.midClose < anim.full, JSON.stringify(anim));
ok('展开分组有中间高度（200ms 过渡，非瞬变）', anim.midOpen > anim.closed && anim.midOpen < anim.full, JSON.stringify(anim));

/* ---------- 4. 任意页面都能点进「我的资料」 ---------- */
await click('#nav .sn-links a[href="#/me/edit"]');
ok('点我的资料跳到 #/me/edit 且高亮', await waitFor("location.hash === '#/me/edit' && document.querySelector('#nav a[href=\"#/me/edit\"]').classList.contains('on')"));

/* ---------- 5. 全屏编辑器里隐藏侧栏 ---------- */
ok('全屏编辑器隐藏侧栏', await ev("(()=>{document.body.classList.add('gjs-full-page');const d=getComputedStyle(document.querySelector('#nav')).display;document.body.classList.remove('gjs-full-page');return d;})()") === 'none');

/* ---------- 6. 窄屏：侧栏变浮出抽屉 + 左下角胶囊 ---------- */
await sendS('Emulation.setDeviceMetricsOverride', { width: 600, height: 900, deviceScaleFactor: 1, mobile: false });
await go('#/');
ok('窄屏侧栏变 fixed 抽屉（不再占位）', await ev("getComputedStyle(document.querySelector('#nav')).position") === 'fixed',
  await ev("getComputedStyle(document.querySelector('#nav')).position"));
ok('抽屉默认收起（移出视口）', await ev("!document.querySelector('#nav').classList.contains('open')"));
ok('窄屏出现导航胶囊', await ev("getComputedStyle(document.getElementById('nav-fab')).display") !== 'none');
await click('#nav-fab');
await sleep(400);
ok('点胶囊打开抽屉', await ev("document.querySelector('#nav').classList.contains('open')"));
ok('窄屏下导航仍可点（工单）', await ev("!!document.querySelector('#nav a[href=\"#/tickets\"]')"));
await click('#nav-scrim');
await sleep(400);
ok('点遮罩收起抽屉', await ev("!document.querySelector('#nav').classList.contains('open')"));
await shot('frontnav-mobile.png');
await sendS('Emulation.clearDeviceMetricsOverride');

ok('页面没有 JS 报错', errors.length === 0, errors.slice(0, 5).join(' | '));

await closeAll();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
