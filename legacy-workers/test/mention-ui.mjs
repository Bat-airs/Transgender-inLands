// @用户名提及 → 主页超链接 的真 Chrome 冒烟：node test/mention-ui.mjs（需本地 8787）
import fs from 'node:fs';
import { launch, newPage, closeAll } from './_browser.mjs';
import path from 'node:path';
import { mint, rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

rows("UPDATE users SET handle='bat', reviewed=1 WHERE email='test3@example.com'");
rows("UPDATE users SET handle='atang', reviewed=1 WHERE email='test2@example.com'");
const A = mint('test2@example.com');
const call = (p, o = {}) => fetch(BASE + p, {
  ...o,
  headers: { 'content-type': 'application/json', cookie: A.cookie, origin: BASE, ...(o.headers || {}) },
});

const content = '测试 @bat 和 @atang 能不能点';
const created = await (await call('/api/posts', { method: 'POST', body: JSON.stringify({ content, board: 'med' }) })).json();
const postId = created.id;
console.log('  post id =', postId);
try {
  const feed = await (await call('/api/posts?page=1')).json();
  const post = feed.list.find(p => p.id === postId);
  const mb = post && post.mentions && post.mentions.bat;
  const ma = post && post.mentions && post.mentions.atang;
  ok('feed 里 @bat 映射到 handle', !!mb && mb.handle === 'bat', JSON.stringify(post && post.mentions));
  ok('feed 里 @atang 映射到 handle', !!ma && ma.handle === 'atang');

  const { chrome } = await launch("mention-ui");
  const __p = await newPage();
  const { sendS } = __p;
  await sendS('Network.setCookie', { name: 'sid', value: A.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });
  const ev = async expr => (await sendS('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  const waitFor = async (expr, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(250); }
    return false;
  };
  await sendS('Page.navigate', { url: BASE + '/#/feed' });
  await waitFor(`!!document.querySelector('[data-id="${postId}"]')`);
  const hrefs = await ev(`[...document.querySelectorAll('[data-id="${postId}"] .mention')].map(a => a.textContent + '→' + a.getAttribute('href'))`);
  ok('@bat 渲染成 #/bat 链接', (hrefs || []).includes('@bat→#/bat'), JSON.stringify(hrefs));
  ok('@atang 渲染成 #/atang 链接', (hrefs || []).includes('@atang→#/atang'), JSON.stringify(hrefs));
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', 'mention-ui.png'), Buffer.from(data, 'base64'));
  await closeAll();
} finally {
  const del = await call('/api/posts/' + postId, { method: 'DELETE' });
  console.log('  cleanup delete:', del.status);
}
console.log(`\n结果：${pass} 通过，${fail} 失败`);
setTimeout(() => process.exit(fail ? 1 : 0), 500);
