// 私信界面真实 Chrome 测试：node test/im-ui.mjs（需本地 8787）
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
const ca = mint('test8@example.com').cookie;
const cb = mint('test6@example.com').cookie;
const meA = (await call('/api/me', { cookie: ca })).d;
const meB = (await call('/api/me', { cookie: cb })).d;
befriend(meA.id, meB.id);
const sid = ca.split('=')[1];
const open = await call('/api/im/threads', { method: 'POST', body: { user_id: meB.id }, cookie: ca });
const tid = open.d.thread_id;
await call(`/api/im/threads/${tid}/messages`, { method: 'POST', body: { body: '今晚有空吗？想约你一起吃饭。' }, cookie: cb });
await call(`/api/im/threads/${tid}/messages`, { method: 'POST', body: { body: '好啊，七点老地方见。' }, cookie: ca });
console.log('A =', meA.nickname, 'B =', meB.nickname, 'thread =', tid);

const { chrome } = await launch("im-ui");
const __p = await newPage();
const { sendS } = __p;
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true });

const ev = async expr => (await sendS('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

await sendS('Page.navigate', { url: BASE + '/#/im' });
await sleep(3000);
// 私信早就是站内原生三栏（.chat-wrap），不再是旧的 .im-wrap / #im-text
const hasWrap = await ev("!!document.querySelector('.chat-wrap')");
ok('私信页渲染 .chat-wrap', hasWrap);
const itemCount = await ev("document.querySelectorAll('.chat-item').length");
ok('对话列表有内容', itemCount >= 1, 'items=' + itemCount);
const unreadText = await ev("[...document.querySelectorAll('.chat-item .badge')].map(b=>b.textContent).join(',')");
console.log('  未读角标：', unreadText || '(无)');
await shot('im-list.png');

await sendS('Page.navigate', { url: BASE + '/#/im/' + tid });
await sleep(2500);
const msgCount = await ev("document.querySelectorAll('.cm').length");
ok('对话内消息渲染', msgCount >= 2, 'msgs=' + msgCount);
const hasOthers = await ev("!!document.querySelector('.cm:not(.mine) .cm-bubble')");
ok('对方气泡（非本人）存在', hasOthers);
const hasMine = await ev("!!document.querySelector('.cm.mine .cm-bubble')");
ok('自己的气泡存在', hasMine);
await shot('im-chat.png');

// 在 UI 里发一条
await ev(`(()=>{const t=document.querySelector('#chat-text'); t.value='界面测试：这条是从网页里发的。'; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#chat-send').click(); return true})()`);
await sleep(2200);
const sent = await ev("[...document.querySelectorAll('.cm.mine .cm-bubble')].some(b=>b.textContent.includes('界面测试'))");
ok('UI 发送后气泡出现', sent);
const last = await ev("[...document.querySelectorAll('.cm.mine .cm-bubble')].pop().textContent");
console.log('  最后一条：', last);
await shot('im-sent.png');

// 未读角标：进页面读过之后应清零（前端走 /api/chat/unread，旧的 /api/im/* 是遗留接口）
const iu = await call('/api/chat/unread', { cookie: ca });
ok('A 读完未读为 0', iu.d.unread === 0, JSON.stringify(iu.d));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
await closeAll();
setTimeout(() => process.exit(fail ? 1 : 0), 500);

