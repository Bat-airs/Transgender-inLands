import { launch, newPage, closeAll } from './_browser.mjs';
// 聊天界面真实 Chrome 测试：node test/chat-ui.mjs（需本地 8787 的 wrangler dev）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mint, befriend, setCoins } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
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

// A：主视角（有好友、有群、聊过天）；B：对话对象
const ca = mint('test5@example.com').cookie;
const cb = mint('test6@example.com').cookie;
const meA = (await call('/api/me', { cookie: ca })).d;
const meB = (await call('/api/me', { cookie: cb })).d;
befriend(meA.id, meB.id);
setCoins(meA.id, 500);

const dm = (await call('/api/chat/conversations', { method: 'POST', body: { user_id: meB.id }, cookie: ca })).d.conversation_id;
const grp = (await call('/api/chat/groups', { method: 'POST', body: { title: '界面测试群' }, cookie: ca })).d.conversation_id;
// 群要两个人：机器人提示/权限测试都在这个群里，把 B 拉进来
await call(`/api/chat/conversations/${grp}/members`, { method: 'POST', body: { members: [meB.id] }, cookie: ca });
// 本地库是常驻的，上次跑留下的群会带未读，先把 A 的水位推平，后面「进会话未读归零」才测的是这次
for (const c of ((await call('/api/chat/conversations', { cookie: ca })).d.conversations || [])) {
  await call(`/api/chat/conversations/${c.id}/read`, { method: 'POST', cookie: ca });
}
// 建群接口只收 title 和 members，公告要建完再设
await call(`/api/chat/conversations/${grp}`, { method: 'PATCH', body: { notice: '这是群公告' }, cookie: ca });
const now = Date.now();
await call(`/api/chat/conversations/${dm}/messages`, { method: 'POST', body: { body: '今晚有空吗？想约你一起吃饭。' }, cookie: cb });
const mine = await call(`/api/chat/conversations/${dm}/messages`, { method: 'POST', body: { body: '好啊，七点老地方见。' }, cookie: ca });
await call(`/api/chat/conversations/${grp}/messages`, { method: 'POST', body: { body: '群里打个招呼' }, cookie: ca });
console.log('A =', meA.nickname, 'B =', meB.nickname, 'dm =', dm, 'group =', grp);
const { chrome } = await launch("chat-ui");
const __p = await newPage();
const { sendS } = __p;
const sid = ca.split('=')[1];
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true });

const ev = async expr => (await sendS('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};
const waitFor = async (expr, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(180); }
  return false;
};

/* ---------- 列表页 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/im' });
await sleep(2800);
ok('三栏骨架渲染', await ev("!!document.querySelector('.chat-wrap')"), '');
ok('左栏导航存在', await ev("!!document.querySelector('.chat-rail')"));
ok('会话列表有内容', (await ev("document.querySelectorAll('.chat-item').length")) >= 2, 'items=' + (await ev("document.querySelectorAll('.chat-item').length")));
const titles = await ev("[...document.querySelectorAll('.chat-item .chat-top b')].map(b=>b.textContent).join('|')");
console.log('  会话：', titles);
ok('列表含群聊', titles.includes('界面测试群'), titles);
await shot('chat-list.png');

/* ---------- 联系人面板 ---------- */
await ev("document.querySelector('#rail-contacts').click()");
await sleep(1200);
const fcount = await ev("document.querySelectorAll('.chat-scroll .chat-item').length");
ok('联系人面板有好友和群', fcount >= 2, 'items=' + fcount);
const secs = await ev("[...document.querySelectorAll('.chat-sec')].map(s=>s.textContent).join('|')");
ok('有分组标题', /好友|我的群聊/.test(secs), secs);
await shot('chat-contacts.png');
await ev("document.querySelector('#rail-chat').click()");
await sleep(600);

/* ---------- 1v1 聊天窗 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/im/' + dm });
await sleep(2800);
ok('聊天窗渲染', await ev("!!document.querySelector('.chat-msgs')"));
const cmCount = await ev("document.querySelectorAll('.cm').length");
ok('消息渲染 ≥2 条', cmCount >= 2, 'cm=' + cmCount);
ok('对方消息存在（非 mine）', await ev("!!document.querySelector('.cm:not(.mine)')"));
ok('自己消息存在（mine）', await ev("!!document.querySelector('.cm.mine')"));
ok('消息栏有发送区', await ev("!!document.querySelector('#chat-text') && !!document.querySelector('#chat-send')"));
await shot('chat-dm.png');

/* ---------- UI 发消息 ---------- */
await ev(`(()=>{const t=document.querySelector('#chat-text'); t.value='界面测试：这条从网页发的。'; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#chat-send').click(); return true})()`);
await sleep(2200);
const sentOk = await ev("[...document.querySelectorAll('.cm-text')].some(d=>d.textContent.includes('界面测试'))");
ok('UI 发送后气泡出现', sentOk);
await shot('chat-sent.png');

/* ---------- 表情面板 ---------- */
await ev("document.querySelector('#ib-emoji').click()");
await sleep(400);
ok('表情面板能打开', await ev("document.querySelector('#chat-emoji').classList.contains('open')"));
const emojiN = await ev("document.querySelectorAll('#chat-emoji button').length");
ok('表情数量 ≥ 40', emojiN >= 40, 'n=' + emojiN);
await ev("document.querySelector('#chat-emoji button[data-emoji]').click()");
await sleep(300);
const taVal = await ev("document.querySelector('#chat-text').value");
ok('点表情插入输入框', taVal.length > 0, JSON.stringify(taVal));
await shot('chat-emoji.png');
await ev("document.querySelector('#ib-emoji').click()");

/* ---------- 引用回复（气泡上不再常显按钮，走右键 / 长按菜单） ---------- */
await ev(`(()=>{
  const el=[...document.querySelectorAll('.cm:not(.mine)')].find(x=>{
    const b=x.querySelector('.cm-body'); return b && b.textContent.trim().length>2 && !x.querySelector('.cm-recall');});
  if(!el) return false;
  const r=el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+30,clientY:r.top+20}));
  return true})()`);
await sleep(400);
await ev(`(()=>{const b=[...document.querySelectorAll('#ctx-menu .ctx-item')].find(x=>/引用回复/.test(x.textContent));b?.click();return true})()`);
await sleep(500);
ok('点「引用回复」出现引用条', await ev("!!document.querySelector('.chat-reply-bar') || !!document.querySelector('#chat-reply-slot .chat-reply-bar')"));
ok('气泡上不再常显引用/撤回按钮', await ev("document.querySelectorAll('.cm-acts').length===0"));
await ev(`(()=>{const t=document.querySelector('#chat-text'); t.value='这是引用回复'; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#chat-send').click(); return true})()`);
await sleep(2200);
ok('引用回复发出并显示引用块', await ev("!!document.querySelector('.cm-quote')"));
await shot('chat-reply.png');

/* ---------- 已读 ---------- */
await sleep(600);
const unread = await call('/api/chat/unread', { cookie: ca });
ok('A 进入会话后未读清零', unread.d.unread === 0, JSON.stringify(unread.d));

/* ---------- 群聊 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/im/' + grp });
await sleep(2800);
ok('群聊显示公告', await ev("!!document.querySelector('.chat-notice')"));
ok('群聊有成员按钮', await ev("!!document.querySelector('#chat-members')"));
const subTxt = await ev("document.querySelector('.chat-head-info .sub')?.textContent || ''");
ok('群标题显示人数', /人/.test(subTxt), subTxt);
await shot('chat-group.png');

await ev("document.querySelector('#chat-members').click()");
await sleep(800);
const memN = await ev("document.querySelectorAll('.chat-mem-list .chat-member').length");
ok('成员面板列出成员', memN >= 1, 'members=' + memN);
await shot('chat-members.png');
await ev("[...document.querySelectorAll('dialog [data-close]')].pop()?.click()");
await sleep(400);

/* ---------- 群设置 ---------- */
await ev("document.querySelector('#chat-settings').click()");
await sleep(900);
ok('群设置面板打开', await ev("!!document.querySelector('#gs-title')"));
const gtitle = await ev("document.querySelector('#gs-title')?.value || ''");
ok('设置里带出群名', gtitle === '界面测试群', gtitle);
ok('群主能看到解散按钮', await ev("!!document.querySelector('#gs-dissolve')"));
await shot('chat-settings.png');
await ev("[...document.querySelectorAll('dialog [data-close]')].pop()?.click()");
await sleep(300);

/* ---------- 机器人 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/im/' + grp });
await sleep(2600);
ok('群里提示有机器人', await ev("!!document.querySelector('.chat-bot-tip')"));
ok('输入框提示斜杠命令', /help/.test(await ev("document.querySelector('#chat-text')?.placeholder || ''")));
await ev(`(()=>{const t=document.querySelector('#chat-text'); t.value='/roll 6'; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#chat-send').click(); return true})()`);
await sleep(2500);
ok('机器人回了骰子', await ev("[...document.querySelectorAll('.cm')].some(c=>c.classList.contains('bot') && /🎲/.test(c.textContent))"));
ok('机器人气泡有 🤖 头像', await ev("!!document.querySelector('.cm.bot .av.ph.bot')"));
await shot('chat-bot.png');

/* ---------- 表情包面板 ---------- */
await ev("document.querySelector('#ib-sticker').click()");
await sleep(1400);
ok('表情包面板能打开', await ev("document.querySelector('#chat-sticker-box').classList.contains('open')"));
ok('空库时给出引导文案', await ev("/还没有表情/.test(document.querySelector('#chat-sticker-box').textContent)"));
await ev("document.querySelector('#ib-sticker').click()");
await sleep(300);

/* ---------- 权限面板（群主） ---------- */
await ev("document.querySelector('#chat-settings').click()");
await sleep(900);
ok('群主看到权限分区', await ev("!!document.querySelector('.gs-perms')"));
ok('权限区有全员禁言开关', await ev("!!document.querySelector('#gp-mute-all')"));
ok('权限区有邀请开关', await ev("!!document.querySelector('#gp-invite')"));
ok('权限区有管理员上限', await ev("!!document.querySelector('#gp-maxadmins')"));
ok('权限区有机器人开关', await ev("!!document.querySelector('#gp-bot')"));
ok('成员行有禁言下拉', (await ev("document.querySelectorAll('.mute-sel').length")) >= 1);
ok('群主看到转让按钮', (await ev("document.querySelectorAll('[data-own]').length")) >= 1);
ok('设置里有导出按钮', await ev("!!document.querySelector('#gs-export')"));
await shot('chat-settings-perms.png');
await ev("[...document.querySelectorAll('dialog [data-close]')].pop()?.click()");
await sleep(300);

/* ---------- 建群弹窗 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/im' });
await sleep(2200);
await ev("document.querySelector('#tool-group').click()");
await sleep(1200);
ok('建群弹窗打开', await ev("!!document.querySelector('#ng-title')"));
ok('建群能勾选好友', (await ev("document.querySelectorAll('dialog input[type=checkbox]').length")) >= 1);
await shot('chat-newgroup.png');
await ev("[...document.querySelectorAll('dialog [data-close]')].pop()?.click()");
await sleep(300);

/* ---------- 加好友弹窗 ---------- */
await ev("document.querySelector('#tool-friend').click()");
await sleep(600);
ok('加好友弹窗打开', await ev("!!document.querySelector('#finduid')"));
await shot('chat-addfriend.png');
await ev("[...document.querySelectorAll('dialog [data-close]')].pop()?.click()");

/* ---------- 全站右键菜单 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/im' });
await sleep(2400);
// 会话行右键
await ev(`(()=>{const el=document.querySelector('.chat-item');const r=el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+16}));return true})()`);
await sleep(400);
ok('会话右键弹出浮层菜单', await ev("document.getElementById('ctx-menu')?.classList.contains('open') === true"));
ok('菜单里有置顶项', await ev("/置顶/.test(document.getElementById('ctx-menu').textContent)"));
ok('菜单里有免打扰项', await ev("/免打扰/.test(document.getElementById('ctx-menu').textContent)"));
ok('菜单不超出视口', await ev(`(()=>{const el=document.getElementById('ctx-menu');const r=el.getBoundingClientRect();
  return r.left>=0 && r.top>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1})()`));
await shot('ctx-session.png');
// 点外面关掉
await ev("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
await sleep(250);
ok('点空白处关闭菜单', await ev("!document.getElementById('ctx-menu').classList.contains('open')"));

// 群聊右键应比私信多出群相关项
await ev(`(()=>{const el=[...document.querySelectorAll('.chat-item')].find(e=>/界面测试群/.test(e.textContent));
  const r=el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+16}));return true})()`);
await sleep(400);
ok('群菜单有「群成员」', await ev("/群成员/.test(document.getElementById('ctx-menu').textContent)"));
ok('群菜单有「导出聊天记录」', await ev("/导出聊天记录/.test(document.getElementById('ctx-menu').textContent)"));
await ev("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
await sleep(200);

// 消息气泡右键
await ev("location.hash='#/im/'+'" + dm + "'");
await sleep(2600);
// 消息气泡右键：挑一条有正文的气泡（首条可能是撤回/图片，没有文字可选）
await ev(`(()=>{const el=[...document.querySelectorAll('.cm')].find(x=>{
    const b=x.querySelector('.cm-body'); return b && b.textContent.trim().length>2 && !x.querySelector('.cm-recall');});
  if(!el) return false;
  window.__cmTarget = el;
  const r=el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+30,clientY:r.top+20}));return true})()`);
await sleep(400);
ok('消息气泡右键弹菜单', await ev("document.getElementById('ctx-menu')?.classList.contains('open') === true"));
ok('气泡菜单有「引用回复」', await ev("/引用回复/.test(document.getElementById('ctx-menu').textContent)"));
ok('气泡菜单有「复制文字」', await ev("/复制文字/.test(document.getElementById('ctx-menu').textContent)"));
await shot('ctx-msg.png');
// Esc 关
await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
await sleep(250);
ok('Esc 关闭菜单', await ev("!document.getElementById('ctx-menu').classList.contains('open')"));

// 右键点「引用回复」应该真的出现引用条
await ev(`(()=>{const el=[...document.querySelectorAll('.cm')].find(x=>{
    const b=x.querySelector('.cm-body'); return b && b.textContent.trim().length>2 && !x.querySelector('.cm-recall');});
  if(!el) return false; const r=el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+30,clientY:r.top+20}));return true})()`);
await sleep(350);
await ev(`(()=>{const b=[...document.querySelectorAll('#ctx-menu .ctx-item')].find(x=>/引用回复/.test(x.textContent));b?.click();return true})()`);
await sleep(500);
ok('点引用后出现引用条', await ev("!!document.querySelector('#chat-reply-slot .chat-reply-bar')"));

/* ---------- 多尺寸 / 竖屏 ---------- */
const sizes = [
  { name: '竖屏手机 390×844', w: 390, h: 844, mobile: true },
  { name: '竖屏小屏 360×640', w: 360, h: 640, mobile: true },
  { name: '平板竖屏 768×1024', w: 768, h: 1024, mobile: true },
  { name: '平板横屏 1024×768', w: 1024, h: 768, mobile: false },
  { name: '笔记本 1366×768', w: 1366, h: 768, mobile: false },
  { name: '大屏 1920×1080', w: 1920, h: 1080, mobile: false },
];
for (const s of sizes) {
  await sendS('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: 1, mobile: s.mobile });
  await sendS('Page.navigate', { url: BASE + '/#/im/' + dm });
  await sleep(2200);
  const r = await ev(`(()=>{
    const pane=document.querySelector('.chat-pane');
    const msgs=document.querySelector('.chat-msgs');
    const body=document.body;
    return {
      visible: !!pane && getComputedStyle(pane).display !== 'none',
      msgs: !!msgs && msgs.clientHeight > 60,
      hOverflow: body.scrollWidth - innerWidth,
      paneW: pane ? Math.round(pane.getBoundingClientRect().width) : 0,
    };
  })()`);
  ok(`${s.name}：聊天窗可用且不横向溢出`, r.visible && r.msgs && r.hOverflow <= 1, JSON.stringify(r));
  // 竖屏手机上菜单也要留在视口内
  await ev(`(()=>{const el=[...document.querySelectorAll('.cm')].find(x=>{
      const b=x.querySelector('.cm-body'); return b && b.textContent.trim().length>2 && !x.querySelector('.cm-recall');}) || document.querySelector('.cm');
    if(!el) return false; const b=el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:b.left+10,clientY:b.top+10}));return true})()`);
  await sleep(350);
  const mk = await ev(`(()=>{const el=document.getElementById('ctx-menu');
    if(!el||!el.classList.contains('open'))return {open:false};
    const m=el.getBoundingClientRect();
    return {open:true,inView:m.left>=0&&m.top>=0&&m.right<=innerWidth+1&&m.bottom<=innerHeight+1,w:Math.round(m.width)}})()`);
  ok(`${s.name}：右键菜单在视口内`, mk.open && mk.inView, JSON.stringify(mk));
  await ev("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
  await sleep(150);
}
await sendS('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await sendS('Page.navigate', { url: BASE + '/#/im/' + dm });
await sleep(2200);
await shot('chat-portrait.png');
await sendS('Emulation.setDeviceMetricsOverride', { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true });
await sleep(1200);
await shot('chat-tablet.png');
await sendS('Emulation.clearDeviceMetricsOverride');

console.log(`\n结果：${pass} 通过，${fail} 失败`);
await closeAll();
setTimeout(() => process.exit(fail ? 1 : 0), 500);
