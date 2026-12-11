import './dev-admin.mjs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
// 好友系统真浏览器测试（Chrome headless + CDP）：
// 名录加好友 → 对方同意 → 好友页 → 私信 → 删除好友 → 私信锁住 → 再按 UID 申请 → 同意
// 用法：node test/friends-ui.mjs   需要本地 8787 的 wrangler dev
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QUIZ } from '../src/quiz.js';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const byId = new Map(QUIZ.map(q => [q.id, q]));

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

/* ---------- API 造两个已审核账号 ---------- */
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
const stamp = Date.now();
async function call(method, path, body, cookie = '') {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : '' };
}
async function makeUser(tag, nick, city, contact) {
  const inv = await call('POST', '/admin/api/invites/create', { max_uses: 1, days: 1, note: 'friends-ui' });
  const email = `fui-${tag}-${stamp}@example.com`;
  const rc = await call('POST', '/api/auth/request-code', { email });
  const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
  const cookie = vc.cookie;
  const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
  const bank = new Map(((await call('GET', '/admin/api/quiz?status=active')).data.questions || []).map(q => [q.id, q.answersText || []]));
  const right = {};
  for (const q of paper.data.questions) {
    const texts = bank.get(q.id) || (() => { const src = byId.get(q.id); return src ? [src.opts[src.a]] : []; })();
    right[q.id] = q.type === 'multi' ? texts : (texts[0] || '__unknown__');
  }
  const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.data.paper }, cookie);
  await call('PUT', '/api/me/profile', {
    nickname: nick, city, contact_type: 'qq', contact_value: contact, consent: true,
    contacts: [{ type: 'qq', value: contact }], bio: '好友 UI 测试。', intent: ['chat'], gate: good.data.token,
  }, cookie);
  const me = (await call('GET', '/api/me', undefined, cookie)).data;
  await call('POST', '/admin/api/user', { id: me.id, action: 'approve' });
  return { cookie, id: me.id, uid: me.uid, nick };
}
const A = await makeUser('a', '好友UI甲', '上海', '30001');
const B = await makeUser('b', '好友UI乙', '北京', '30002');
const C = await makeUser('c', '好友UI丙', '广东', '30003');
if (!A.id || !B.id || !C.id) { console.error('测试账号没建出来'); process.exit(2); }

/* ---------- 起 Chrome ---------- */
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-chrome-friends-'));
const { chrome } = await launch("friends-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const go = async hash => { await sendS('Page.navigate', { url: BASE + '/' + hash }); await sleep(300); };
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  const f = path.join('test', name);
  fs.writeFileSync(f, Buffer.from(data, 'base64'));
  shots.push(f);
};

await sendS('Page.enable'); await sendS('Runtime.enable'); await sendS('Network.enable');
const sid = A.cookie.split('=')[1];
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });

/* ---------- 1. 名录里加好友 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/' });
ok('导航里有「好友」入口', await waitFor("!!document.querySelector('nav a[href=\"#/friends\"]')"), await evaluate("document.querySelector('#nav').textContent"));
ok('名录里能看到好友乙', await waitFor(`[...document.querySelectorAll('.person')].some(p => p.textContent.includes('好友UI乙'))`));
await evaluate(`(()=>{
  const card=[...document.querySelectorAll('.person')].find(p=>p.textContent.includes('好友UI乙'));
  card.querySelector('[data-act="friend"]').click();
})()`);
ok('点「加好友」弹出申请框', await waitFor("document.querySelector('#dlg').open && !!document.querySelector('#fsend')"));
ok('弹窗标题带对方昵称', (await evaluate("document.querySelector('#dlg').textContent")).includes('好友UI乙'));
await evaluate("document.querySelector('#fmsg').value='你好，想认识一下';document.querySelector('#fsend').click()");
ok('发送后弹窗关闭、卡片变成「已申请好友」', await waitFor(`!document.querySelector('#dlg').open && [...document.querySelectorAll('.person')].find(p => p.textContent.includes('好友UI乙')).textContent.includes('已申请好友')`), await evaluate("document.querySelector('#app').textContent.slice(0,200)"));

/* ---------- 2. 对方在 API 里同意 ---------- */
let bin = (await call('GET', '/api/friends', undefined, B.cookie)).data.incoming;
ok('B 收到好友申请且带留言', bin.length === 1 && bin[0].message === '你好，想认识一下', JSON.stringify(bin));
await call('POST', `/api/friend-requests/${bin[0].req_id}/decide`, { approve: true }, B.cookie);

/* ---------- 3. 好友页 ---------- */
await go('#/friends');
ok('好友页显示「我的好友」', await waitFor("!!document.querySelector('.friend-card') && document.querySelector('#app').textContent.includes('我的好友')"));
ok('好友卡片里有好友乙和私信按钮', (await evaluate("document.querySelector('.friend-card').textContent")).includes('好友UI乙')
  && await evaluate("!!document.querySelector('.friend-card [data-dm]')"));
await shot('friends.png');

/* ---------- 4. 好友之间私信（站内原生聊天：#chat-text / .cm） ---------- */
await evaluate("document.querySelector('.friend-card [data-dm]').click()");
ok('点私信打开会话', await waitFor("location.hash.startsWith('#/im/') && !!document.querySelector('#chat-text')"));
await evaluate("(()=>{const t=document.querySelector('#chat-text');t.value='第一次私信';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#chat-send').click();})()");
ok('消息发送成功并显示', await waitFor("document.querySelector('#chat-msgs').textContent.includes('第一次私信')"));
const threadHash = await evaluate('location.hash');

/* ---------- 5. 主页按钮 ---------- */
await go('#/u/' + B.id);
ok('好友的主页有私信按钮、没有加好友按钮', await waitFor("!!document.querySelector('#dmbtn') && !document.querySelector('#friendbtn')")
  && (await evaluate("document.querySelector('.pub-hero').textContent")).includes('已是好友'));

/* ---------- 6. 移除好友 ---------- */
await go('#/friends');
ok('回到好友页', await waitFor("!!document.querySelector('[data-rm]')"));
await evaluate("document.querySelector('[data-rm]').click()");
ok('移除好友要确认', await waitFor("document.querySelector('#site-dlg').open"));
await evaluate("document.querySelector('#site-dlg [data-ok]').click()");
ok('移除后好友列表为空', await waitFor("!document.querySelector('.friend-card') && document.querySelector('#app').textContent.includes('还没有好友')"));

/* ---------- 7. 私信被锁 ---------- */
await go(threadHash);
ok('不是好友时旧会话仍能打开', await waitFor("!!document.querySelector('#chat-msgs')"));
ok('输入框换成「先加好友」提示', await waitFor("!!document.querySelector('#chat-addfriend') && !document.querySelector('#chat-text')")
  && (await evaluate("document.querySelector('#chat-pane').textContent")).includes('还不是好友'));
await shot('friends-im-locked.png');

/* ---------- 8. 按 UID 加好友 ---------- */
await go('#/im');
await evaluate("document.querySelector('#tool-friend').click()");
ok('「加好友」弹窗打开', await waitFor("document.querySelector('#dlg').open && !!document.querySelector('#finduid')"));
await evaluate(`(()=>{document.querySelector('#finduid').value='${B.uid}';document.querySelector('#findbtn').click();})()`);
ok('按 UID 找到对方并给出「加好友」', await waitFor("document.querySelector('#findres').textContent.includes('加好友')"), await evaluate("document.querySelector('#findres').textContent"));
await evaluate("document.querySelector('#findres [data-fq]').click()");
ok('点击后变成「已申请好友」', await waitFor("document.querySelector('#findres').textContent.includes('已申请好友')"));

/* ---------- 9. 第三方发申请，网页同意 ---------- */
await call('POST', '/api/friend-requests', { target_id: A.id, message: '这次换我加你' }, C.cookie);
await go('#/friends');
ok('好友页出现「收到的申请」和同意按钮', await waitFor("!!document.querySelector('[data-fok=\"1\"]') && document.querySelector('#app').textContent.includes('收到的申请')"));
ok('申请留言显示出来', (await evaluate("document.querySelector('#app').textContent")).includes('这次换我加你'));
await evaluate("document.querySelector('[data-fok=\"1\"]').click()");
ok('同意后对方出现在我的好友里', await waitFor(`!!document.querySelector('.friend-card') && document.querySelector('.friend-card').textContent.includes('好友UI丙')`));
await shot('friends-accepted.png');

/* ---------- 清理 ---------- */
await call('DELETE', '/api/me', undefined, A.cookie);
await call('DELETE', '/api/me', undefined, B.cookie);
await call('DELETE', '/api/me', undefined, C.cookie);

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));
await closeAll();
process.exit(badN ? 1 : 0);

