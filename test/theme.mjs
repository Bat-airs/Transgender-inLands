// 主题系统测试：色板完整、切换、记住、跟随系统、跨标签页同步、后台/模拟页也生效。
// 用法：node test/theme.mjs   需要本地 8787 的 wrangler dev
import fs from 'node:fs';
import path from 'node:path';
import { launch, newPage as _newPage, sleep, ok, summary, closeAll } from './_browser.mjs';
import { mintAdmin, dropAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const IDS = ['paper', 'github-light', 'catppuccin-latte', 'solarized-light', 'gruvbox-light', 'rose-dawn',
  'one-light', 'mtf', 'github-dark', 'dracula', 'nord', 'catppuccin-mocha', 'tokyo-night', 'gruvbox-dark',
  'rose-pine', 'solarized-dark', 'one-dark', 'mtf-night', 'zinc', 'high-contrast'];

/* ---------- 资源 ---------- */
const css = await (await fetch(BASE + '/themes.css')).text();
ok('themes.css 可访问', css.includes('[data-color-theme="paper"]'));
ok('themes.css 有 20 套主题', IDS.every(id => css.includes(`[data-color-theme="${id}"]`)));
const js = await (await fetch(BASE + '/theme.js')).text();
ok('theme.js 可访问', js.includes('TR_applyTheme'));
const SKINS = ['paper', 'flat', 'glass', 'acrylic', 'liquid', 'brutal', 'neon', 'calm', 'type'];
const skinCss = await (await fetch(BASE + '/skin.css')).text();
ok('skin.css 可访问', skinCss.length > 1000);
ok('skin.css 含 9 套外观', SKINS.every(id => skinCss.includes(`[data-skin="${id}"]`)));
ok('theme.js 声明 9 套外观', SKINS.every(id => js.includes(`id: '${id}'`)));

/* ---------- Chrome（Playwright 底座） ---------- */
const { chrome, errors: pageErrors } = await launch("theme");
const newPage = async url => {
  const api = await _newPage();
  api.ev = api.evaluate;
  if (url) { await api.s('Page.navigate', { url: /^https?:/.test(url) ? url : BASE + url }); await sleep(1800); }
  return api;
};
const waitFor = async (ev, expr, ms = 8000) => { for (let t = 0; t < ms; t += 200) { if (await ev(expr).catch(() => false)) return true; await sleep(200); } return false; };
const shot = async (p, name) => {
  const { cssContentSize } = await p.s('Page.getLayoutMetrics');
  const { data } = await p.s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: +cssContentSize.width, height: Math.min(+cssContentSize.height, 3600), scale: 1 } });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

const p1 = await newPage();
await p1.s('Page.navigate', { url: BASE + '/' }); await sleep(1800);

/* ---------- 每页都接上了主题系统 ---------- */
// 复用同一个 target 反复导航：每页新建 target 会越积越多，attach 到第 3～4 个时会挂住不返回。
const pv = await newPage();
for (const [url, hasFab] of [['/', true], ['/admin/login', true], ['/sim.html', true], ['/privacy.html', true], ['/rules.html', true], ['/memorial.html', true], ['/themes.html', false]]) {
  await pv.s('Page.navigate', { url: BASE + url }); await sleep(1800);
  ok(`${url} 载入 20 套主题`, (await pv.ev('window.TR_THEMES ? window.TR_THEMES.length : 0')) === 20);
  const t = await pv.ev("document.documentElement.getAttribute('data-color-theme')");
  ok(`${url} html[data-color-theme] 有值（${t}）`, !!t && css.includes(`[data-color-theme="${t}"]`));
  ok(`${url} 浮动按钮 ${hasFab ? '在' : '按设计不出现'}`, (await pv.ev('!!document.querySelector(".theme-fab")')) === hasFab);
  const sk = await pv.ev("document.documentElement.getAttribute('data-skin')");
  ok(`${url} html[data-skin] 有值（${sk}）`, !!sk && SKINS.includes(sk));
}
await pv.close();

/* ---------- 20 套主题的色板都能算出来 ---------- */
let tokenBad = [];
for (const id of IDS) {
  await p1.ev(`document.documentElement.setAttribute('data-color-theme', ${JSON.stringify(id)})`);
  const v = await p1.ev("(()=>{const s=getComputedStyle(document.documentElement);return ['paper','card','ink','soft','line','accent','accent-text','accent-ink','ok','bad','tag-bg','notice-bg'].map(k=>s.getPropertyValue('--'+k).trim())})()");
  if (v.some(x => !/^#|^rgb/.test(x))) tokenBad.push(id + ':' + v.join(','));
}
ok('每套主题的 12 个关键变量都有值', tokenBad.length === 0, tokenBad.join(' | '));
ok('跨性别旗：主色是旗粉色，文字色单独加深', (await p1.ev("(()=>{document.documentElement.setAttribute('data-color-theme','mtf');const s=getComputedStyle(document.documentElement);return s.getPropertyValue('--accent').trim()+'/'+s.getPropertyValue('--accent-text').trim()})()")) === '#f5a9b8/#a8435e');

/* ---------- 面板切换 + 记住 ---------- */
await p1.ev("localStorage.setItem('tr-theme','paper')");
await p1.s('Page.navigate', { url: BASE + '/' }); await sleep(1600);
ok('默认是暖纸', (await p1.ev("document.documentElement.getAttribute('data-color-theme')")) === 'paper');
await p1.ev("document.querySelector('.theme-fab').click()");
ok('点「主题」弹出面板', await waitFor(p1.ev, "document.querySelector('.theme-pop')?.classList.contains('on')"));
ok('面板里 21 个选项（20 套 + 跟随系统）', (await p1.ev("document.querySelectorAll('.theme-pop .theme-item').length")) === 21);
ok('面板有 9 个外观按钮', (await p1.ev("document.querySelectorAll('.skin-seg .skin-btn').length")) === 9);
ok('默认外观是纸感', (await p1.ev("document.documentElement.getAttribute('data-skin')")) === 'paper');
ok('面板标记当前主题', (await p1.ev("document.querySelectorAll('.theme-pop .theme-item.on').length")) === 1);
await p1.ev("document.querySelector('.theme-pop .theme-item[data-id=mtf-night]').click()");
await sleep(300);
ok('点「跨性别旗 · 夜」整页立刻换色', (await p1.ev("document.documentElement.getAttribute('data-color-theme')")) === 'mtf-night');
ok('深色底真的变了', (await p1.ev('getComputedStyle(document.body).backgroundColor')) === 'rgb(14, 26, 35)');
ok('选择写进 localStorage', (await p1.ev("localStorage.getItem('tr-theme')")) === 'mtf-night');
await p1.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
ok('Esc 关掉面板', !(await p1.ev("document.querySelector('.theme-pop').classList.contains('on')")));
await p1.s('Page.navigate', { url: BASE + '/' }); await sleep(1600);
ok('刷新后还是那个主题', (await p1.ev("document.documentElement.getAttribute('data-color-theme')")) === 'mtf-night');
ok('刷新后按钮也标着它', (await p1.ev("document.querySelector('.theme-pop .theme-item.on')?.dataset.id")) === 'mtf-night');
await shot(p1, 'theme-night.png');

/* ---------- 外观切换 ---------- */
await p1.ev("window.TR_applySkin('glass')");
await sleep(250);
ok('切到毛玻璃', (await p1.ev("document.documentElement.getAttribute('data-skin')")) === 'glass');
ok('毛玻璃卡片上了背景模糊', (await p1.ev("getComputedStyle(document.querySelector('.person')).backdropFilter")).includes('blur('));
ok('外观写进 localStorage', (await p1.ev("localStorage.getItem('tr-skin')")) === 'glass');
let skinBad = [];
for (const s of SKINS) {
  await p1.ev(`window.TR_applySkin(${JSON.stringify(s)})`);
  const got = await p1.ev("document.documentElement.getAttribute('data-skin')");
  if (got !== s) skinBad.push(s + ':' + got);
}
ok('9 套外观都能应用', skinBad.length === 0, skinBad.join(' | '));
// 液态玻璃在 Chromium 下给卡片贴真折射滤镜（headless Chrome 也算 Chromium）
await p1.ev("window.TR_applySkin('liquid')");
await sleep(600);
ok('液态玻璃开了折射引擎', (await p1.ev("document.documentElement.getAttribute('data-glass-refract')")) === 'on');
ok('卡片贴上了位移折射滤镜', /url\(['"]?#lgf-/.test(await p1.ev("document.querySelector('.person').style.backdropFilter")));
ok('折射滤镜真的注入了 SVG', (await p1.ev("document.querySelectorAll('filter[id^=lgf-]').length")) > 0);
await p1.ev("window.TR_applySkin('flat')");
ok('扁平外观关掉模糊', (await p1.ev("getComputedStyle(document.querySelector('.person')).backdropFilter")) === 'none');
await p1.ev("window.TR_applySkin('brutal')");
ok('新粗野用硬投影', (await p1.ev("getComputedStyle(document.querySelector('.person')).boxShadow")).includes('rgb'));
await p1.ev("window.TR_applySkin('paper')");

/* ---------- 跟随系统 ---------- */
await p1.s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
await p1.ev("window.TR_applyTheme('auto')");
ok('跟随系统（深色环境）→ GitHub 深色', (await p1.ev("document.documentElement.getAttribute('data-color-theme')")) === 'github-dark');
ok('pref 记住的是 auto', (await p1.ev("localStorage.getItem('tr-theme')")) === 'auto');
// 系统切浅色：headless 的 Emulation 不派发 matchMedia 事件；这里走「窗口重新获得焦点」的真实路径
await p1.s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await p1.ev("window.dispatchEvent(new Event('focus'))");
await sleep(400);
ok('系统切浅色后跟着变（重新聚焦时对一次）', (await p1.ev("document.documentElement.getAttribute('data-color-theme')")) === 'github-light');
await p1.s('Page.navigate', { url: BASE + '/' }); await sleep(1500);
ok('auto 在浅色系统下冷启动就是浅色', (await p1.ev("document.documentElement.getAttribute('data-color-theme')")) === 'github-light');

// p1 到这里就没事了。同一 context 里同时挂三个页面会让 Chrome 冻结后台页的渲染进程，
// 之后对它的 evaluate 要等解冻（实测几十秒到两分钟，纯 Playwright 也一样），
// 所以用完立刻关掉，让下面最多只有两个页面同时活着。
await p1.close();

/* ---------- 主题预览页 ---------- */
const p2 = await newPage('/themes.html');
ok('预览页 21 张配色卡（20 套 + 跟随系统）', (await p2.ev("document.querySelectorAll('.tcard').length")) === 21);
ok('预览页 9 张外观卡', (await p2.ev("document.querySelectorAll('.skincard').length")) === 9);
ok('每张卡用自己的色板画预览', (await p2.ev("document.querySelector('.tcard[data-theme-card=mtf] .pv') && getComputedStyle(document.querySelector('.tcard[data-theme-card=mtf] .pv')).backgroundColor")) === 'rgb(255, 255, 255)');
await p2.ev("[...document.querySelectorAll('#galbar .chip')].find(b=>b.dataset.f==='dark').click()");
await sleep(200);
ok('筛选「深色」→ 12 套', (await p2.ev("[...document.querySelectorAll('.tcard')].filter(c=>c.style.display!=='none').length")) === 12);
await p2.ev("[...document.querySelectorAll('#galbar .chip')].find(b=>b.dataset.f==='light').click()");
await sleep(200);
ok('筛选「浅色」→ 8 套', (await p2.ev("[...document.querySelectorAll('.tcard')].filter(c=>c.style.display!=='none').length")) === 8);
await p2.ev("document.querySelector('.tcard[data-theme-card=mtf]').click()");
await sleep(300);
ok('在预览页点「跨性别旗」→ 全站用上', (await p2.ev("document.documentElement.getAttribute('data-color-theme')")) === 'mtf');
ok('卡片显示「当前」', await p2.ev("!document.querySelector('.tcard[data-theme-card=mtf] .tc-cur').hidden"));
await p2.ev("document.querySelector('.skincard[data-skin-card=liquid]').click()");
await sleep(300);
ok('在预览页点「液态玻璃」→ 全站用上', (await p2.ev("document.documentElement.getAttribute('data-skin')")) === 'liquid');
ok('外观卡显示「当前」', await p2.ev("!document.querySelector('.skincard[data-skin-card=liquid] .sc-cur').hidden"));
await shot(p2, 'theme-gallery.png');

/* ---------- 两个标签页 / 两个窗口同步 ---------- */
// 进这段之前先把 p2 的皮肤还原：液态玻璃的折射引擎带 rAF 循环，
// 标签切到后台后渲染线程被节流，之后对它的 Runtime.evaluate 会一直不返回。
await p2.ev("window.TR_applySkin('paper')");
await sleep(300);
const p3 = await newPage('/sim.html');
await p2.focus();
await p2.ev("window.TR_applyTheme('nord')");
await sleep(700);
await p3.focus();
ok('另一个标签页跟着换', (await p3.ev("document.documentElement.getAttribute('data-color-theme')")) === 'nord');
await p3.ev("document.documentElement.setAttribute('data-color-theme','paper');document.documentElement.setAttribute('data-color-theme-pref','paper');window.dispatchEvent(new Event('focus'))");
await sleep(400);
ok('窗口切回来时对一次状态（漏事件也能补上）', (await p3.ev("document.documentElement.getAttribute('data-color-theme')")) === 'nord');
await p2.focus();
await p2.ev("window.TR_applySkin('neon')");
await sleep(700);
await p3.focus();
ok('另一个标签页跟着换外观', (await p3.ev("document.documentElement.getAttribute('data-skin')")) === 'neon');
await p3.ev("window.TR_applySkin('paper')");

/* ---------- 后台 / 后台登录页 ---------- */
const { cookie: adminCookie } = mintAdmin('uitest', 'uitest-pass-123');
const pa = await newPage();
await pa.s('Network.setCookie', { name: 'asid', value: adminCookie.slice('asid='.length), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });
await pa.s('Page.navigate', { url: BASE + '/admin' }); await sleep(2000);
ok('后台页也接上主题', (await pa.ev('window.TR_THEMES ? window.TR_THEMES.length : 0')) === 20);
ok('后台页有主题按钮', (await pa.ev('!!document.querySelector(".theme-fab")')));
ok('后台统计卡片用主题卡片色', (await pa.ev("getComputedStyle(document.querySelector('.stat')).backgroundColor")) !== 'rgb(255, 255, 255)' || (await pa.ev("document.documentElement.getAttribute('data-color-theme')")) === 'paper');
// /admin/login 里脚本自己还会跳一次，等 networkidle 才能真正落地；
// 只要在这个窗口里求值就会撞「Execution context was destroyed」。
await pa.page.goto(BASE + '/admin/login', { waitUntil: 'networkidle' }).catch(() => {});
await sleep(800);
ok('后台登录页也接上主题', (await pa.ev('window.TR_THEMES ? window.TR_THEMES.length : 0')) === 20);

/* ---------- 无脚本异常 ---------- */
ok('首页 / 预览页没有未捕获异常', pageErrors.length === 0, pageErrors.join(' | '));

dropAdmin('uitest');
await closeAll();
process.exit(summary());
