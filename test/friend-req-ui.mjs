import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 「我的资料」里的加好友条件卡：未过审显示 2 项满足 + 差审核；过审后全部满足
// 条件只有 昵称 / 至少一种联系方式 / 资料审核通过（城市与「同意公开」已移除，2026-12-10）
// 用法：node test/friend-req-ui.mjs   需要本地 8787 的 wrangler dev
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QUIZ } from '../src/quiz.js';
import { gateAnswers } from './im-session.mjs';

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

/* ---------- API 造一个已填资料、未审核的账号 ---------- */
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
const stamp = Date.now();
async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : '' };
}
const inv = await call('POST', '/admin/api/invites/create', { max_uses: 1, days: 1, note: 'friend-req-ui' });
const email = `frq-${stamp}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
const cookie = vc.cookie;
const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
const right = {};
const dbAns = gateAnswers(paper.data.questions || []);
for (const q of paper.data.questions) {
  const src = byId.get(q.id);
  right[q.id] = src ? src.opts[src.a] : (q.opts || [])[dbAns[q.id] ?? 0];
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.data.paper }, cookie);
const save = await call('PUT', '/api/me/profile', {
  nickname: '条件UI测试', city: '上海', contact_type: 'qq', contact_value: '41001', consent: true,
  contacts: [{ type: 'qq', value: '41001' }], bio: '加好友条件 UI 测试。', intent: ['chat'], gate: good.data.token,
}, cookie);
if (save.status !== 200) { console.error('资料保存失败', JSON.stringify(save.data)); process.exit(2); }
const me = (await call('GET', '/api/me', undefined, cookie)).data;
if (!me.id || me.reviewed) { console.error('账号状态不对', JSON.stringify(me)); process.exit(2); }

/* ---------- 起 Chrome ---------- */
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-chrome-freq-'));
const { chrome } = await launch("friend-req-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Network.setCookie', { name: 'sid', value: cookie.split('=')[1], domain: '127.0.0.1', path: '/' });

/* ---------- 1. 未过审：卡片显示差 1 项 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/me/edit' });
ok('我的资料页出现「加好友条件」卡', await waitFor("!!document.querySelector('#pf-friend-req')"));
const txt1 = (await evaluate("document.querySelector('#pf-friend-req').textContent"));
ok('卡片说明这些是加好友的必填项', txt1.includes('加好友的必填项'));
ok('列出 3 个条件', await evaluate("document.querySelectorAll('#pf-friend-req .pf-reqs li').length === 3"));
ok('未过审时 2 项已满足', await evaluate("document.querySelectorAll('#pf-friend-req .pf-reqs li.ok').length === 2"));
ok('「资料审核通过」是未满足项', await evaluate("![...document.querySelectorAll('#pf-friend-req .pf-reqs li')].find(li => li.textContent.includes('资料审核通过')).classList.contains('ok')"));
ok('状态标签显示「还差 1 项」', (await evaluate("document.querySelector('#pf-friend-req .pill').textContent")).includes('还差 1 项'));
ok('底部提示只差「资料审核通过」', txt1.includes('还差：资料审核通过'));
await shot('friend-req-pending.png');

/* ---------- 2. 审核通过后再看：全部满足 ---------- */
await call('POST', '/admin/api/user', { id: me.id, action: 'approve' });
await sendS('Page.reload');
await sleep(600);
ok('重新打开还是「加好友条件」卡', await waitFor("!!document.querySelector('#pf-friend-req')"));
ok('过审后 3 项全部满足', await evaluate("document.querySelectorAll('#pf-friend-req .pf-reqs li.ok').length === 3"));
ok('状态标签变成「已满足」', (await evaluate("document.querySelector('#pf-friend-req .pill').textContent")).includes('已满足'));
ok('底部提示可以按 UID 加好友', (await evaluate("document.querySelector('#pf-friend-req').textContent")).includes('按 UID 加好友'));
await shot('friend-req-ok.png');

/* ---------- 清理 ---------- */
await call('DELETE', '/api/me', undefined, cookie);

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));
await closeAll();
process.exit(badN ? 1 : 0);

