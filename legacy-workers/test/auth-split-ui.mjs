import './dev-admin.mjs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
// 登录 / 注册分家 UI：真浏览器（Chrome headless + CDP）走一遍
// 登录页只认老邮箱 → 走错门给「去注册」链接（带邮箱）→ 注册页填用户名/邀请码 → 注册成功
// 反过来：已注册邮箱在注册页发码被拦 → 「去登录」链接 → 登录页登录成功
// 用法：node test/auth-split-ui.mjs（需本地 8787 的 wrangler dev）
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 邀请码 ---------- */
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
async function call(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d };
}
const inv = (await call('POST', '/admin/api/invites/create', { max_uses: 2, days: 1, note: 'auth-split-ui' })).d.code;
const email = `split-ui-${Date.now()}@example.com`;
const handle = 'u' + email.replace(/[^A-Za-z0-9]/g, '').slice(0, 18);

/* ---------- 起 Chrome ---------- */
const { chrome } = await launch("auth-split-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const go = async hash => { await sendS('Page.navigate', { url: BASE + '/' + hash }); await sleep(700); };
const shot = async (name) => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};
await sendS('Page.enable'); await sendS('Runtime.enable'); await sendS('Network.enable');

/* ---------- 1. 登录页：只剩登录 ---------- */
await go('#/login');
ok('登录页有邮箱表单', await waitFor("!!document.querySelector('#f1')"));
ok('登录页标题是「登录」', (await evaluate("document.querySelector('#app h1').textContent.trim()")) === '登录');
ok('登录页没有站规勾选（那是注册的事）', (await evaluate("!document.querySelector('#consent')")) === true);
ok('登录页没有用户名输入框', (await evaluate("!document.querySelector('#f2 #handle')")) === true);
ok('登录页有「去注册」链接', (await evaluate("!!document.querySelector('a[href=\"#/register\"]')")) === true);
ok('登录页说明写「只给注册过的邮箱」', (await evaluate("document.body.innerText")).includes('注册过的邮箱'));
await shot('auth-login.png');

/* ---------- 2. 注册页：问用户名和邀请码 ---------- */
await go('#/register');
ok('注册页有邮箱表单', await waitFor("!!document.querySelector('#f1')"));
ok('注册页标题是「注册」', (await evaluate("document.querySelector('#app h1').textContent.trim()")) === '注册');
ok('注册页有站规勾选', (await evaluate("!!document.querySelector('#consent')")) === true);
ok('注册页验证码步骤有用户名', (await evaluate("!!document.querySelector('#f2 #handle')")) === true);
ok('注册页验证码步骤有邀请码', (await evaluate("!!document.querySelector('#f2 #invite')")) === true);
ok('注册页有「去登录」链接', (await evaluate("!!document.querySelector('a[href=\"#/login\"]')")) === true);
await shot('auth-register.png');

/* ---------- 3. 走错门：新邮箱去登录被拦，给带邮箱的注册链接 ---------- */
await go('#/login');
await evaluate(`(() => { document.querySelector('#email').value = ${JSON.stringify(email)}; document.querySelector('#f1').requestSubmit(); return true; })()`);
ok('新邮箱登录被拦并提示还没注册', await waitFor("document.querySelector('#e1').textContent.includes('还没注册')", 6000), await evaluate("document.querySelector('#e1').textContent"));
ok('提示旁边给了「去注册」链接且带了邮箱', (await evaluate("(document.querySelector('#e1 a') || {}).getAttribute?.('href') || ''")).startsWith('#/register?email='));
await shot('auth-not-registered.png');

await evaluate("document.querySelector('#e1 a').click()");
ok('跳到注册页并把邮箱带过来了', await waitFor("location.hash.startsWith('#/register?email=')"), await evaluate('location.hash'));
ok('注册页邮箱已经预填', (await evaluate("document.querySelector('#email').value")) === email);

/* ---------- 4. 注册页正常注册 ---------- */
await evaluate("document.querySelector('#consent').checked = true");
await evaluate("document.querySelector('#f1').requestSubmit()");
ok('注册页进入验证码步骤', await waitFor("!document.querySelector('#f2').hidden", 6000));
await waitFor("document.querySelector('#f2 #code').value.length === 6");
await evaluate(`(() => {
  document.querySelector('#f2 #handle').value = ${JSON.stringify(handle)};
  document.querySelector('#f2 #invite').value = ${JSON.stringify(inv)};
  return true;
})()`);
await evaluate("document.querySelector('#f2').requestSubmit()");
ok('注册成功后离开注册页（进准入/资料流程）', await waitFor("location.hash === '#/gate' || location.hash === '#/me/edit'", 10000), await evaluate('location.hash'));

/* ---------- 5. 已注册邮箱在注册页被拦 → 去登录 ---------- */
await evaluate("fetch('/api/auth/logout', { method: 'POST' })");
await sleep(500);
// 整页重载：只换 hash 的话内存里的 state.me 还在，注册页会把你弹回首页
await sendS('Page.navigate', { url: BASE + '/?r=' + Date.now() + '#/register' });
await sleep(900);
ok('退出后回到注册页', await waitFor("!!document.querySelector('#consent')"));
await evaluate(`(() => { document.querySelector('#consent').checked = true; document.querySelector('#email').value = ${JSON.stringify(email)}; document.querySelector('#f1').requestSubmit(); return true; })()`);
ok('已注册邮箱在注册页被拦', await waitFor("document.querySelector('#e1').textContent.includes('已经注册过')", 6000), await evaluate("document.querySelector('#e1').textContent"));
ok('提示旁边给了「去登录」链接且带了邮箱', (await evaluate("(document.querySelector('#e1 a') || {}).getAttribute?.('href') || ''")).startsWith('#/login?email='));
await shot('auth-already-registered.png');

/* ---------- 6. 登录页正常登录 ---------- */
await evaluate("document.querySelector('#e1 a').click()");
ok('跳到登录页并把邮箱带过来了', await waitFor("location.hash.startsWith('#/login?email=')"), await evaluate('location.hash'));
ok('登录页邮箱已经预填', (await evaluate("document.querySelector('#email').value")) === email);
await evaluate("document.querySelector('#f1').requestSubmit()");
ok('登录页进入验证码步骤（没有用户名这一栏）', await waitFor("!document.querySelector('#f2').hidden && !document.querySelector('#f2 #handle')", 6000));
await waitFor("document.querySelector('#f2 #code').value.length === 6");
await evaluate("document.querySelector('#f2').requestSubmit()");
ok('登录成功，离开登录页', await waitFor("!location.hash.startsWith('#/login')", 10000), await evaluate('location.hash'));
const me = await evaluate("fetch('/api/me').then(r=>r.json()).then(x=>x.handle || '')");
ok('登录回来的是那个账号', me === handle, String(me));

console.log(`\n== ${okN} passed, ${badN} failed`);
await closeAll();
process.exit(badN ? 1 : 0);
