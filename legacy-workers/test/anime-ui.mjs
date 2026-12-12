// 二次元区（/#/anime）的真 Chrome 冒烟：node test/anime-ui.mjs（需本地 8787）
import fs from 'node:fs';
import { launch, newPage, closeAll } from './_browser.mjs';
import path from 'node:path';
import { mint } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

const { chrome, errors } = await launch("anime-ui");
const __p = await newPage();
const { sendS, ev } = __p;
const go = async url => { await sendS('Page.navigate', { url }); await sleep(2000); };
const waitFor = async (expr, ms = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(200); }
  return false;
};
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};
const click = sel => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`);

await go(`${BASE}/#/anime`);
ok('标题是二次元区', (await ev('document.title')) === 'MTF群岛');
ok('h1 是「一部分作品」', (await waitFor("document.querySelector('h1') && document.querySelector('h1').textContent.trim() === '一部分作品'")) === true);
ok('导航有二次元入口', (await ev('!!document.querySelector(\'nav a[href="#/anime"]\')')) === true);
ok('顶部说明区分了跨女和伪娘', (await ev('document.body.innerText')).includes('跨女 ≠ 伪娘'));
ok('默认 9 张角色卡', (await ev("document.querySelectorAll('.anime-card').length")) === 9);
ok('有四个分类筛选', (await ev("document.querySelectorAll('#anime-chips .chip').length")) === 5);
await shot('anime.png');

/* 分类筛选 */
await click('#anime-chips [data-cat="crossf"]');
await sleep(150);
ok('跨女 3 人', (await ev("document.querySelectorAll('.anime-card').length")) === 3);
ok('跨女含瑞希/真寻', (await ev("document.body.innerText")).includes('晓山瑞希') && (await ev("document.body.innerText")).includes('绪山真寻'));

await click('#anime-chips [data-cat="crossm"]');
await sleep(150);
ok('跨男 1 人（高槻佳乃）', (await ev("document.querySelectorAll('.anime-card').length")) === 1 && (await ev("document.body.innerText")).includes('高槻佳乃'));

await click('#anime-chips [data-cat="cd"]');
await sleep(150);
ok('伪娘·变装 4 人', (await ev("document.querySelectorAll('.anime-card').length")) === 4);
ok('含阿斯托尔福与瑞穗', (await ev("document.body.innerText")).includes('阿斯托尔福') && (await ev("document.body.innerText")).includes('宫小路瑞穗'));

await click('#anime-chips [data-cat="all"]');
await sleep(150);
ok('回到全部 9 人', (await ev("document.querySelectorAll('.anime-card').length")) === 9);

ok('页面没有 JS 报错', errors.length === 0, JSON.stringify(errors));

/* 登录后导航也有入口 */
const A = mint('d1@x.com');
await sendS('Network.setCookie', { name: 'sid', value: A.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });
await go(`${BASE}/#/anime`);
ok('登录后导航也有二次元', (await ev('!!document.querySelector(\'nav a[href="#/anime"]\')')) === true);
ok('登录后页面照常渲染', (await ev("document.querySelectorAll('.anime-card').length")) === 9);

console.log(`\nanime-ui: ${pass} passed, ${fail} failed`);
await closeAll();
process.exit(fail ? 1 : 0);
