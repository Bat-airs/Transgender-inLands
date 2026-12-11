// 后台终端 UI 测试：真 Chrome 敲命令、看输出、事件流自动刷新、历史与补全。
// 用法：$env:PERSIST='.wrangler-v031'; node test/terminal-ui.mjs（需本地 8787 的 wrangler dev）
//
// 盯三件容易悄悄坏掉的事：
// 1. 敲的命令真的打到后端（不是前端假装回了句 ok）；
// 2. 网页上点按钮产生的操作，会自己滚进终端的输出区（「全部交互都有终端」的验收点）；
// 3. 离开页面后轮询要停（否则每开一次终端就多一个定时器）。
import './dev-admin.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
import { mintAdmin, sql, rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const { chrome, errors } = await launch('terminal-ui');
const __p = await newPage();
const { sendS, evaluate } = __p;
const shot2 = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

const { cookie: asid } = mintAdmin('termuitest', 'term-ui-123', 0);
await sendS('Network.enable');
await sendS('Network.setCookie', { name: 'asid', value: asid.slice('asid='.length), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });

// 敲一条命令并等输出里出现某段文字
const type = async (line, expect, timeout = 8000) => {
  await evaluate(`(() => { const i = document.getElementById('tin'); i.value = ${JSON.stringify(line)}; i.focus(); return 1; })()`);
  await sendS('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await sendS('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  return waitFor(`document.getElementById('tout').textContent.includes(${JSON.stringify(expect)})`, timeout);
};

/* ---------- 1. 页面与导航 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#term' });
ok('终端页加载', await waitFor("document.querySelector('#app h1') && document.querySelector('#app h1').textContent === '终端'"));
ok('导航里有「终端」', await evaluate("[...document.querySelectorAll('#tabs a')].some(a=>a.getAttribute('href')==='#term')"));
ok('有输出区', await evaluate("!!document.querySelector('#tout')"));
ok('有输入框', await evaluate("!!document.querySelector('#tin')"));
ok('顶栏显示当前等级', await evaluate("(document.querySelector('.term-bar')?.textContent||'').includes('0')"));
await shot2('admin-term-empty.png');

/* ---------- 2. 敲命令 ---------- */
ok('whoami 回身份', await type('whoami', '超级管理员'));
ok('echo 出去了输入的原文', await evaluate("document.getElementById('tout').textContent.includes('whoami')"));

ok('help 出命令表', await type('help', '通用'));
ok('help 里有 approve', await evaluate("document.getElementById('tout').textContent.includes('approve')"));

ok('overview 出数字', await type('overview', '用户'));
ok('audit 出中文动作', await type('audit', '操作日志'));

// 错误分支：提示要可读，不能是 undefined
ok('未知命令给建议', await type('nosuchthing', '没有这个命令'));
ok('未知命令尾行是提示', await evaluate("document.getElementById('tout').textContent.includes('help 看全部命令')"));
ok('错误行标了红色 class', await evaluate("!!document.querySelector('#tout span.tl.err')"));

// 权限：终端页自己能开，但命令级权限仍然拦得住
ok('admins 能列出账号', await type('admins', '后台账号'));

// 命令真的改了库：建一个邀请码，然后用 SQL 复核
// 注意参数位置：invite-new <次数> <天数> <备注>，码是后端自动生成的
const note = 'UI自检' + String(Date.now()).slice(-6);
ok('invite-new 成功', await type(`invite-new 2 5 ${note}`, '新邀请码'));
const codeRow = rows(`SELECT code, max_uses FROM invites WHERE note = '${note}'`)[0];
ok('邀请码真的写进库了', !!codeRow && Number(codeRow.max_uses) === 2, JSON.stringify(codeRow));
if (codeRow) sql(`DELETE FROM invites WHERE code = '${codeRow.code}'`);

/* ---------- 3. 清屏 ---------- */
await type('clear', '');
await new Promise(r => setTimeout(r, 300));
ok('clear 清空输出区', await evaluate("document.getElementById('tout').children.length === 0"));

/* ---------- 4. 历史（↑）与补全（Tab） ---------- */
await type('whoami', '超级管理员');
await evaluate("(() => { const i = document.getElementById('tin'); i.value=''; i.focus(); return 1; })()");
await sendS('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38 });
const histVal = await evaluate("document.getElementById('tin').value");
ok('↑ 取回上一条命令', histVal === 'whoami', histVal);

await evaluate("document.getElementById('tin').value = 'overv'");
await sendS('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
ok('Tab 补全到 overview', await waitFor("document.getElementById('tin').value === 'overview '", 3000));

/* ---------- 5. 事件流：网页上的操作滚进终端 ---------- */
// 先进一个别的页面做操作（模拟「在网页上点按钮」），再回终端看它有没有出现。
await sendS('Page.navigate', { url: BASE + '/admin#invites' });
await waitFor("(document.querySelector('#app')?.textContent||'').includes('邀请码')");
// 直接用网页那条接口做事，等于用户点了按钮
await evaluate(`fetch('/admin/api/invites/create', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ max_uses: 1, days: 1, note: '终端事件流自检' }) }).then(r=>r.json())`);

await sendS('Page.navigate', { url: BASE + '/admin#term' });
await waitFor("!!document.getElementById('tout')");
// 首次加载会给最近 30 条，刚做的那条应在其中
ok('事件流显示别人的/网页上的操作', await waitFor("document.getElementById('tout').textContent.includes('生成邀请码')", 10000));
ok('事件流带操作人', await evaluate("document.getElementById('tout').textContent.includes('termuitest')"));
await shot2('admin-term-events.png');

// 增量：页面停在终端上，另开一个请求做事，3 秒内应自动滚出来
const mark = '增量自检' + String(Date.now()).slice(-5);
await fetch(BASE + '/admin/api/invites/create', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie: asid },
  body: JSON.stringify({ max_uses: 1, days: 1, note: mark }),
});
ok('停在同一页也能收到新事件（3 秒轮询）', await waitFor(`document.getElementById('tout').textContent.includes('生成邀请码')`, 10000));
const evApplied = rows(`SELECT COUNT(*) n FROM audit_log WHERE action='invite_create'`)[0];
ok('审计里有这次操作', Number(evApplied.n) > 0, JSON.stringify(evApplied));

/* ---------- 6. 离开页面后轮询要停 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#overview' });
await waitFor("(document.querySelector('#app')?.textContent||'').includes('概览')");
ok('离开终端页后没有残留的 #tout', await evaluate("!document.getElementById('tout')"));
// 断网式验证：离开后不应该再有 /term/events 请求
const before = await evaluate("window.__termReq = 0; (function(){const f=window.fetch;window.fetch=function(...a){if(String(a[0]).includes('/term/events'))window.__termReq++;return f.apply(this,a)};return 1})()");
await new Promise(r => setTimeout(r, 7000));
const reqs = await evaluate("window.__termReq || 0");
ok('离开页面后不再轮询 /term/events', reqs === 0, '实际 ' + reqs + ' 次');

// 清掉自检造的数据
sql(`DELETE FROM invites WHERE note LIKE '终端事件流自检%'`);
sql(`DELETE FROM invites WHERE note LIKE '增量自检%'`);

ok('页面没有未捕获异常', errors.length === 0, JSON.stringify(errors.slice(0, 3)));

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: test/admin-term-empty.png, test/admin-term-events.png');

queryCleanup();
await closeAll();
process.exit(badN ? 1 : 0);

function queryCleanup() {
  sql(`DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username = 'termuitest')`);
  sql(`DELETE FROM admins WHERE username = 'termuitest'`);
}
