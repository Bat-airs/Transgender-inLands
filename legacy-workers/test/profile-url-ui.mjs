// 资料页地址 / 用户名 / 登录方式 的真 Chrome 冒烟：node test/profile-url-ui.mjs（需本地 8787）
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
const A = mint('test3@example.com'); // handle = bat（自己的）
const B = mint('test2@example.com'); // handle = atang（别人的）
const [uB] = rows("SELECT uid FROM users WHERE email='test2@example.com'");
const sid = A.cookie.split('=')[1];

const { chrome } = await launch("profile-url-ui");
const __p = await newPage();
const { sendS } = __p;
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });

const ev = async expr => (await sendS('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
const go = async url => { await sendS('Page.navigate', { url }); await sleep(1800); };
const waitFor = async (expr, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(250); }
  return false;
};
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

/* 1. 用户名地址（别人的） */
await go(BASE + '/#/atang');
ok('用户名地址 /#/atang 打开主页', await waitFor("!!document.querySelector('.pub-hero')"));
const hero1 = (await ev("document.querySelector('.pub-hero') && document.querySelector('.pub-hero').textContent")) || '';
ok('主页显示昵称 @handle', hero1.includes('测试-阿棠') && hero1.includes('@atang'), hero1.slice(0, 80));
ok('地址栏保留 /#/atang', (await ev('location.hash')) === '#/atang', await ev('location.hash'));
await shot('profile-url-handle.png');

/* 2. UID 地址 */
await go(BASE + '/#/Number/' + uB.uid);
ok('UID 地址打开对应主页', await waitFor("document.querySelector('.pub-hero h1') && document.querySelector('.pub-hero h1').textContent.includes('测试-阿棠')"), await ev("document.querySelector('.pub-hero') && document.querySelector('.pub-hero').textContent"));
ok('地址栏保留 /#/Number/uid', (await ev('location.hash')) === '#/Number/' + uB.uid, await ev('location.hash'));

/* 3. 服务器路径 /Number/<uid> */
await go(BASE + '/Number/' + uB.uid);
ok('路径 /Number/<uid> 自动跳 hash', (await ev('location.hash')) === '#/Number/' + uB.uid, await ev('location.hash'));

/* 4. 裸数字 / 裸用户名 */
await go(BASE + '/' + uB.uid);
ok('裸数字 /<uid> 自动跳 /#/Number/uid', (await ev('location.hash')) === '#/Number/' + uB.uid, await ev('location.hash'));
await go(BASE + '/atang');
ok('裸用户名 /atang 自动跳 /#/atang', (await ev('location.hash')) === '#/atang', await ev('location.hash'));

/* 5. 自己是 me：自己的用户名地址也归一到 /#/me */
await go(BASE + '/#/bat');
ok('自己的用户名地址归一到 /#/me', (await ev('location.hash')) === '#/me', await ev('location.hash'));
await go(BASE + '/#/me');
ok('自己的主页地址是 /#/me', (await ev('location.hash')) === '#/me', await ev('location.hash'));
ok('自己的主页显示（我）', (await ev("document.querySelector('.pub-hero').textContent")).includes('（我）'));
await go(BASE + '/Number/me');
ok('/Number/me 跳到 /#/me', (await ev('location.hash')) === '#/me', await ev('location.hash'));

/* 6. 我的资料移到 /#/me/edit，显示登录方式 */
await go(BASE + '/#/me/edit');
ok('我的资料在 /#/me/edit', await waitFor("!!document.querySelector('#pf')"));
const bodyTxt = await ev('document.body.textContent');
ok('页面直接显示登录方式', bodyTxt.includes('登录方式'));
ok('登录方式列出邮箱验证码', bodyTxt.includes('邮箱验证码'));
ok('用户名输入框显示 bat', (await ev("document.querySelector('#f-handle') && document.querySelector('#f-handle').value")) === 'bat');
await shot('profile-edit-me.png');

console.log(`\n结果：${pass} 通过，${fail} 失败`);
await closeAll();
setTimeout(() => process.exit(fail ? 1 : 0), 500);
