import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 后台左侧导航：分组侧栏（参照 mtf.wiki/docs）、当前页高亮、活动分组自动展开、菜单筛选
// 用法：node test/admin-nav-ui.mjs（需本地 8787 的 wrangler dev）
import { mintAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const retry = (fn, n = 12) => {
  for (let i = 0; i < n; i++) { try { return fn(); } catch (e) { if (i === n - 1) throw e; sleepSync(500); } }
};
const { cookie: asid } = retry(() => mintAdmin('navuitest', 'nav-uitest-123'));

/* ---------- 浏览器 ---------- */
const { chrome } = await launch("admin-nav-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Network.setCookie', { name: 'asid', value: asid.slice('asid='.length), url: BASE, httpOnly: true });

/* ---------- 1. 概览：分组侧栏结构 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#overview' });
ok('后台加载完成', await waitFor("!!document.querySelector('#app h1')"));
ok('存在左侧栏', await evaluate("!!document.querySelector('aside.admin-side .navq-wrap + nav#tabs')"));
// 导航条目数随功能增减，别写死一个数字（每次加页面都要改这里，改了还容易漏）。
// 断言「至少覆盖这些一级入口」比「正好 N 个」稳，也仍然能挡住整组链接渲染失败。
const NAV_EXPECT = ['概览', '审核中心', '用户主页', '主页', '广场', '紧急求助', '纪念墙', '用户', '工单', '影子封禁', '信誉分', '题库', '邀请码', '设置', '日志', '运维', '终端', '账号'];
const navLinks = await evaluate("[...document.querySelectorAll('#tabs a.nlink')].map(a=>a.textContent.replace(/\\s*\\d+$/,'').trim())");
const NAV_N = NAV_EXPECT.length;
ok('导航覆盖全部一级入口', NAV_EXPECT.every(t => navLinks.includes(t)), '实际: ' + navLinks.join(','));
const groups = await evaluate("[...document.querySelectorAll('#tabs .ngrp > summary span')].map(e=>e.textContent)");
ok('分组标题：审核/内容/用户与秩序/运营/系统', JSON.stringify(groups) === JSON.stringify(['审核', '内容', '用户与秩序', '运营', '系统']), JSON.stringify(groups));
ok('概览链接高亮', await evaluate("document.querySelector('#tabs a[data-k=overview]').classList.contains('on')"));
ok('概览不是分组里的项', await evaluate("!document.querySelector('#tabs .ngrp a[data-k=overview]')"));
await shot('admin-nav-overview.png');

/* ---------- 2. 进入子页面：活动分组自动展开 + 高亮 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#crisis' });
ok('紧急求助页加载', await waitFor("(document.querySelector('#app')?.textContent||'').includes('紧急求助')"));
ok('紧急求助链接高亮', await evaluate("document.querySelector('#tabs a[data-k=crisis]').classList.contains('on')"));
ok('所属「内容」分组自动展开', await evaluate("document.querySelector('#tabs details[data-g=\"内容\"]').open === true"));
ok('「系统」分组默认收起', await evaluate("document.querySelector('#tabs details[data-g=\"系统\"]').open === false"));
await shot('admin-nav-group-open.png');
// 分组开合是 200ms 手风琴动画（mtf.wiki/docs 同款 ::details-content 过渡）
const anim = await evaluate(`(async () => {
  const d = document.querySelector('#tabs details[data-g="系统"]');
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
  d.open = false; await wait(450);
  return { full, midClose, closed, midOpen };
})()`);
ok('收起分组有中间高度（200ms 过渡，非瞬变）', anim.closed < anim.midClose && anim.midClose < anim.full, JSON.stringify(anim));
ok('展开分组有中间高度（200ms 过渡，非瞬变）', anim.midOpen > anim.closed && anim.midOpen < anim.full, JSON.stringify(anim));
ok('「紧急求助」在侧栏里可点', await evaluate("[...document.querySelectorAll('#tabs a')].some(a=>a.textContent==='紧急求助' && a.getAttribute('href')==='#crisis')"));

/* ---------- 3. 菜单筛选 ---------- */
await evaluate("(() => { const i = document.getElementById('navq'); i.value = '工'; i.dispatchEvent(new Event('input')); })()");
const visAfter = await evaluate("[...document.querySelectorAll('#tabs a.nlink')].filter(a=>a.offsetParent).map(a=>a.textContent).join(',')");
ok('筛选「工」只剩工单', visAfter === '工单', '实际: ' + visAfter);
ok('无命中分组被隐藏', await evaluate("document.querySelector('#tabs details[data-g=\"内容\"]').style.display === 'none'"));
await evaluate("(() => { const i = document.getElementById('navq'); i.value = ''; i.dispatchEvent(new Event('input')); })()");
ok('清空筛选后恢复全部链接', await evaluate("[...document.querySelectorAll('#tabs a.nlink')].filter(a=>a.offsetParent).length") === NAV_N, '期望 ' + NAV_N);
await shot('admin-nav-filter.png');

/* ---------- 4. 点侧栏链接能跳转 ---------- */
await evaluate("document.querySelector('#tabs a[data-k=quiz]').click()");
ok('点「题库」跳到 #quiz', await waitFor("location.hash === '#quiz' && (document.querySelector('#app')?.textContent||'').includes('题库')"));
ok('题库链接高亮', await evaluate("document.querySelector('#tabs a[data-k=quiz]').classList.contains('on')"));

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));

await closeAll();
process.exit(badN ? 1 : 0);
