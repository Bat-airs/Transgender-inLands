// 手机端整站体检：逐页在竖屏尺寸下检查横向溢出 / 可点区域 / 导航抽屉
// 用法：node test/mobile-audit.mjs   （需本地 8787 的 wrangler dev）
import fs from 'node:fs';
import { launch, newPage, closeAll } from './_browser.mjs';
import path from 'node:path';
import { mint, befriend, setCoins } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

async function call(p, { method = 'GET', body, cookie } = {}) {
  const r = await fetch(BASE + p, {
    method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, d };
}

const cookie = mint('test1@example.com').cookie;
const me = (await call('/api/me', { cookie })).d;
console.log('账号 =', me.nickname, me.id);

const { chrome } = await launch("mobile-audit");
const __p = await newPage();
const { sendS } = __p;
const sid = cookie.split('=')[1];
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true });
const ev = async expr => (await sendS('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

// 页面清单：hash 与可读名
const routes = [
  ['#/', '群岛首页'],
  ['#/feed', '广场'],
  ['#/anime', '文化作品'],
  ['#/im', '聊天'],
  ['#/friends', '好友'],
  ['#/requests', '申请'],
  ['#/me/edit', '我的资料'],
  ['#/tickets', '工单'],
  ['#/coins', '鱼板币'],
];
const sizes = [
  { name: 'iPhone SE 375×667', w: 375, h: 667 },
  { name: 'iPhone 14 390×844', w: 390, h: 844 },
  { name: '安卓 412×915', w: 412, h: 915 },
  { name: '平板竖屏 768×1024', w: 768, h: 1024 },
];

await sendS('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await sendS('Page.navigate', { url: BASE + '/#/' });
await sleep(3000);

/* ---------- 1) 每页在每种尺寸下都不横向溢出 ---------- */
for (const s of sizes) {
  await sendS('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: 2, mobile: true });
  for (const [hash, label] of routes) {
    await ev(`location.hash=${JSON.stringify(hash)}`);
    await sleep(1500);
    const r = await ev(`(()=>{
      const de=document.documentElement;
      const over=[...document.querySelectorAll('body *')].filter(el=>{
        const b=el.getBoundingClientRect();
        if(b.width===0||b.height===0) return false;
        if(el.closest('.nav-fab,.nav-scrim,nav.side[aria-hidden],dialog[open]#dlg')) return false;
        return b.right > innerWidth + 1.5;
      }).slice(0,4).map(el=>el.tagName.toLowerCase()+'.'+(el.className&&typeof el.className==='string'?el.className.split(' ')[0]:'')+'@'+Math.round(el.getBoundingClientRect().right));
      return { scrollW: de.scrollWidth, inner: innerWidth, over };
    })()`);
    const clean = r.scrollW <= r.inner + 1;
    ok(`${s.name} ${label}：无横向溢出`, clean, `scrollW=${r.scrollW}/${r.inner} 越界=${JSON.stringify(r.over)}`);
  }
}

/* ---------- 2) 浮动导航胶囊 ---------- */
await sendS('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await ev("location.hash='#/'");
await sleep(2000);

/* ---------- 1.5) 群岛两列卡片 ---------- */
const cols = await ev(`(()=>{
  const g=document.querySelector('.people'); if(!g) return {none:true};
  const cs=getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean);
  const cards=[...g.querySelectorAll('.person')];
  if(cards.length<2) return {none:true};
  const a=cards[0].getBoundingClientRect(), b=cards[1].getBoundingClientRect();
  return { n:cs.length, sameRow:Math.abs(a.top-b.top)<4, w:Math.round(a.width) };
})()`);
ok('手机端群岛是两列', !cols.none && cols.n === 2 && cols.sameRow, JSON.stringify(cols));
ok('两列每列宽度合理（>150px）', !cols.none && cols.w > 150, JSON.stringify(cols));
const perScreen = await ev(`(()=>{
  const cards=[...document.querySelectorAll('.people .person')];
  if(cards.length<2) return 0;
  const h=cards[0].getBoundingClientRect().height || 1;
  return Math.floor(innerHeight / h);
})()`);
ok('一屏至少能看到 4 张卡', perScreen >= 4, 'perScreen=' + perScreen);
ok('卡片操作收进「⋯」按钮', await ev("!!document.querySelector('.person .more')"));
ok('卡片里不再直接堆五个文字按钮', await ev("getComputedStyle(document.querySelector('.person .foot .right')).display === 'none'"));
await ev("document.querySelector('.person .more').click()");
await sleep(400);
ok('点「⋯」弹出操作菜单', await ev("document.getElementById('ctx-menu')?.classList.contains('open') === true"));
ok('菜单里有「查看主页」', await ev("/查看主页/.test(document.getElementById('ctx-menu').textContent)"));
ok('菜单里有「拉黑」「举报」', await ev("/拉黑/.test(document.getElementById('ctx-menu').textContent) && /举报/.test(document.getElementById('ctx-menu').textContent)"));
await ev("document.getElementById('ctx-menu').classList.remove('open')");
await sleep(200);
// 滚到卡片区再截，否则拍到的是首页说明
await ev("document.querySelector('.people')?.scrollIntoView({block:'start'})");
await sleep(500);
await shot('mob-people-2col.png');

await sendS('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await ev("location.hash='#/'");
await sleep(1600);
// 逐页留图，方便肉眼看版式
for (const [hash, label] of routes) {
  await ev(`location.hash=${JSON.stringify(hash)}`);
  await sleep(1700);
  await shot('mob-page-' + (hash.replace(/[#/]/g, '') || 'root') + '.png');
}
await ev("location.hash='#/'");
await sleep(1600);
ok('手机端出现导航胶囊', await ev("getComputedStyle(document.getElementById('nav-fab')).display !== 'none'"));
ok('手机端导航默认收起', await ev("!document.getElementById('nav').classList.contains('open')"));
const fabBox = await ev(`(()=>{const r=document.getElementById('nav-fab').getBoundingClientRect();
  return {left:r.left,top:r.top,w:r.width,h:r.height,bottom:r.bottom,vh:innerHeight}})()`);
ok('胶囊在左下角且够大好点', fabBox.left < 40 && fabBox.h > 40 && fabBox.bottom > fabBox.vh - 80, JSON.stringify(fabBox));
await shot('mob-fab.png');

await ev("document.getElementById('nav-fab').click()");
await sleep(450);
ok('点胶囊打开抽屉', await ev("document.getElementById('nav').classList.contains('open')"));
ok('抽屉打开时遮罩生效', await ev("document.getElementById('nav-scrim').classList.contains('show')"));
const drawer = await ev(`(()=>{const r=document.getElementById('nav').getBoundingClientRect();
  return {left:r.left,w:r.width,vw:innerWidth}})()`);
ok('抽屉贴左且不超过屏宽 85%', Math.abs(drawer.left) < 2 && drawer.w <= drawer.vw * 0.85 + 1, JSON.stringify(drawer));
ok('抽屉里有 MtF Wiki 外链', await ev(`[...document.querySelectorAll('#nav a')].some(a=>/mtf\\.wiki/.test(a.href))`));
ok('抽屉里有 HRT 科普外链', await ev(`[...document.querySelectorAll('#nav a')].some(a=>/hrtyaku\\.com/.test(a.href))`));
await shot('mob-drawer.png');
await ev("document.getElementById('nav-scrim').click()");
await sleep(400);
ok('点遮罩关闭抽屉', await ev("!document.getElementById('nav').classList.contains('open')"));

// 点导航链接后应自动收起
await ev("document.getElementById('nav-fab').click()");
await sleep(350);
await ev(`[...document.querySelectorAll('#nav a')].find(a=>a.getAttribute('href')==='#/feed')?.click()`);
await sleep(1200);
ok('点导航链接后抽屉自动收起', await ev("!document.getElementById('nav').classList.contains('open')"));
ok('并真的换了页', await ev("location.hash === '#/feed'"));

/* ---------- 3) 触控目标尺寸（≥40px 才好在手机上点） ---------- */
const tiny = await ev(`(()=>{
  const sel='#nav a, #nav-fab, .chat-rail-btn, .chip, .linkbtn, .post-del, .alb-x';
  const bad=[];
  for(const el of document.querySelectorAll(sel)){
    const b=el.getBoundingClientRect();
    if(b.width===0||b.height===0) continue;
    if(b.height<28) bad.push((el.className||el.tagName)+'='+Math.round(b.height));
  }
  return [...new Set(bad)].slice(0,8);
})()`);
ok('主要可点元素高度够（≥28px）', tiny.length === 0, JSON.stringify(tiny));

/* ---------- 4) 竖屏聊天 ---------- */
await ev("location.hash='#/im'");
await sleep(2200);
const chatMobile = await ev(`(()=>{
  const w=document.querySelector('.chat-wrap');
  if(!w) return {none:true};
  const r=w.getBoundingClientRect();
  return {left:Math.round(r.left),right:Math.round(r.right),vw:innerWidth,h:Math.round(r.height),vh:innerHeight};
})()`);
ok('聊天容器吃满屏宽', !chatMobile.none && chatMobile.left >= 0 && chatMobile.right <= chatMobile.vw + 1, JSON.stringify(chatMobile));
ok('聊天容器高度不超过视口', !chatMobile.none && chatMobile.h <= chatMobile.vh, JSON.stringify(chatMobile));
// 没开会话时：只有列表，没有对话窗
ok('未开会话时只显示会话列表', await ev(`(()=>{
  const l=document.querySelector('.chat-list'), p=document.querySelector('.chat-pane');
  return getComputedStyle(l).display!=='none' && getComputedStyle(p).display==='none';
})()`));
// 底部横条应当在列表下面，不在左边
const rail = await ev(`(()=>{const n=document.querySelector('.chat-rail');const r=n.getBoundingClientRect();
  const l=document.querySelector('.chat-list').getBoundingClientRect();
  return {railTop:Math.round(r.top),listBottom:Math.round(l.bottom),railW:Math.round(r.width),vw:innerWidth,
    cls:n.className, cssW:getComputedStyle(n).width, disp:getComputedStyle(n).display}})()`);
ok('导航横条移到底部、占满整宽', rail.railTop >= rail.listBottom - 2 && rail.railW >= rail.vw * 0.9, JSON.stringify(rail));
// 点一个会话 → 只显示对话窗
const convId = await ev(`(()=>{const el=document.querySelector('.chat-item'); return el?el.dataset.id:''})()`);
if (convId) {
  await ev(`location.hash='#/im/${convId}'`);
  await sleep(2000);
  ok('打开会话后只显示对话窗', await ev(`(()=>{
    const l=document.querySelector('.chat-list'), p=document.querySelector('.chat-pane');
    return getComputedStyle(l).display==='none' && getComputedStyle(p).display!=='none';
  })()`));
  ok('对话窗里有返回按钮', await ev("(()=>{const b=document.getElementById('chat-back');return !!b && getComputedStyle(b).display!=='none'})()"));
  ok('输入框没被页脚样式连坐隐藏', await ev(`(()=>{
    const t=document.getElementById('chat-text');
    if(!t) return false;
    const r=t.getBoundingClientRect();
    return getComputedStyle(t.closest('.chat-composer')).display!=='none' && r.height>20 && r.bottom<=innerHeight+1;
  })()`));
  await shot('mob-chat-open.png');
  await ev("document.getElementById('chat-back').click()");
  await sleep(1500);
  ok('点返回回到会话列表', await ev("location.hash === '#/im'"));
} else {
  ok('聊天页有会话可点开', false, '列表是空的');
}
await shot('mob-chat.png');

/* ---------- 5) 横屏也过得去 ---------- */
await sendS('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
await sleep(1500);
const land = await ev(`({scrollW:document.documentElement.scrollWidth, inner:innerWidth})`);
ok('横屏手机无横向溢出', land.scrollW <= land.inner + 1, JSON.stringify(land));
await shot('mob-landscape.png');

await sendS('Emulation.clearDeviceMetricsOverride');
console.log(`\n结果：${pass} 通过，${fail} 失败`);
await closeAll();
setTimeout(() => process.exit(fail ? 1 : 0), 500);
