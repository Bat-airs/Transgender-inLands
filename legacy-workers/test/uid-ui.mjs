// UID 界面真实 Chrome 测试：node test/uid-ui.mjs（需本地 8787）
import fs from 'node:fs';
import { launch, newPage, closeAll } from './_browser.mjs';
import path from 'node:path';
import { mint, befriend } from './im-session.mjs';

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
  return { status: r.status, d, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const ca = mint('test1@example.com').cookie;
const cb = mint('test2@example.com').cookie;
const meA = (await call('/api/me', { cookie: ca })).d;
const meB = (await call('/api/me', { cookie: cb })).d;
const sid = ca.split('=')[1];
console.log('A =', meA.nickname, 'UID', meA.uid, '/ B =', meB.nickname, 'UID', meB.uid);

// 私信仅限好友：先直接把 A/B 写成好友，才能测「按 UID 找到后点私信」
befriend(meA.id, meB.id);
const { chrome } = await launch("uid-ui");
const __p = await newPage();
const { sendS } = __p;
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true });

const ev = async expr => (await sendS('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

// 1. 我的资料：显示自己的 UID，可复制
await sendS('Page.navigate', { url: BASE + '/#/me/edit' });
await sleep(3000);
const myUid = await ev("document.querySelector('.pf-top .uidnum') && document.querySelector('.pf-top .uidnum').textContent.trim()");
ok('我的资料显示 UID', myUid === meA.uid, `页面=${myUid} 期望=${meA.uid}`);
const copyBtn = await ev("!!document.querySelector('#copyuid')");
ok('UID 旁有复制按钮', copyBtn);
await shot('uid-me.png');

// 2. 别人的公开主页：显示 UID
await sendS('Page.navigate', { url: BASE + '/#/u/' + meB.id });
await sleep(2500);
const pubUid = await ev("(()=>{const b=document.querySelector('#app .uidnum'); return b?b.textContent.trim():''})()");
ok('公开主页显示 UID', pubUid === meB.uid, `页面=${pubUid} 期望=${meB.uid}`);
await shot('uid-profile.png');

// 3. 私信 → 加好友：按 UID 查找、发起私信
await sendS('Page.navigate', { url: BASE + '/#/im' });
await sleep(2800);
await ev("document.querySelector('#tool-friend').click()");
await sleep(600);
const dlgOpen = await ev("document.querySelector('#dlg').open && !!document.querySelector('#finduid')");
ok('「加好友」弹窗打开', dlgOpen);
const btnText = await ev("document.querySelector('#tool-friend').textContent.trim()");
ok('按钮文案是「加好友」', btnText.includes('加好友'), btnText);
await ev(`(()=>{const i=document.querySelector('#finduid'); i.value='${meB.uid}'; document.querySelector('#findbtn').click(); return true})()`);
await sleep(1200);
const foundName = await ev("document.querySelector('#findres b') && document.querySelector('#findres b').textContent.trim()");
ok('按 UID 查到对方', foundName === meB.nickname, `页面=${foundName}`);
await shot('uid-dialog.png');
// 错误 UID 提示
await ev(`(()=>{const i=document.querySelector('#finduid'); i.value='00000000'; document.querySelector('#findbtn').click(); return true})()`);
await sleep(900);
const findErr = await ev("document.querySelector('#finderr').textContent.trim()");
ok('查不到时给出提示', findErr.includes('没有找到'), findErr);
// 正确 UID → 点私信
await ev(`(()=>{const i=document.querySelector('#finduid'); i.value='${meB.uid}'; document.querySelector('#findbtn').click(); return true})()`);
await sleep(1200);
await ev("document.querySelector('#findres [data-fdm]').click()");
await sleep(2500);
const atThread = await ev("location.hash.startsWith('#/im/') && !!document.querySelector('.chat-wrap')");
ok('点私信进入对话页', atThread, await ev('location.hash'));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
await closeAll();
setTimeout(() => process.exit(fail ? 1 : 0), 500);
