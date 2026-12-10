import './dev-admin.mjs';
// 紧急求助：求助版私密可见 + 关键词告警 + 后台处理
// 用法：node test/crisis.mjs（需本地 8787 的 wrangler dev）
import { QUIZ } from '../src/quiz.js';
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const byId = new Map(QUIZ.map(q => [q.id, q]));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}
const admin = (m, p, b) => call(m, '/admin/api' + p, b);

let BANK = null;
async function answerBank() {
  if (!BANK) {
    const b = await admin('GET', '/quiz?status=active');
    BANK = new Map((b.d.questions || []).map(q => [q.id, q.answersText || []]));
  }
  return BANK;
}
async function makeUser(nick) {
  const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'crisis' });
  const email = `crisis-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const rc = await call('POST', '/api/auth/request-code', { email });
  const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code });
  const cookie = vc.cookie;
  const me = (await call('GET', '/api/me', undefined, cookie)).d;
  const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
  const bank = await answerBank();
  const right = {};
  for (const q of paper.d.questions) {
    const texts = bank.get(q.id) || (() => { const src = byId.get(q.id); return src ? [src.opts[src.a]] : []; })();
    right[q.id] = q.type === 'multi' ? texts : (texts[0] || '__unknown__');
  }
  const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, cookie);
  await call('PUT', '/api/me/profile', { nickname: nick, city: '四川', contact_type: 'qq', contact_value: '1', consent: true, gate: good.d.token }, cookie);
  return { email, cookie, me, nick };
}

const U = await makeUser('求助甲' + String(Date.now()).slice(-4));
const V = await makeUser('求助乙' + String(Date.now()).slice(-4));
ok('两个测试账号过准入', !!(U.cookie && V.cookie) && !!U.me.id && !!V.me.id);

console.log('== 求助版发帖');
let r = await call('POST', '/api/posts', { content: '我最近撑不住了，想知道还能找谁聊聊。', board: 'sos' }, U.cookie);
ok('求助版能发帖', r.status === 200 && r.d.crisis === true, JSON.stringify(r.d));
const sid = r.d.id;
const mine = await call('GET', '/api/posts?board=sos', undefined, U.cookie);
ok('作者能在求助版看到自己的帖子', mine.d.list.some(p => p.id === sid), JSON.stringify(mine.d.list?.length));
ok('求助版计数给作者算上', mine.d.boards.find(b => b.key === 'sos').count >= 1);
const other = await call('GET', '/api/posts?board=sos', undefined, V.cookie);
ok('别人看不到求助帖', !other.d.list.some(p => p.id === sid), JSON.stringify(other.d.list?.map(p => p.id)));
const all = await call('GET', '/api/posts?page=1', undefined, V.cookie);
ok('全部时间线也看不到别人的求助帖', !all.d.list.some(p => p.id === sid));
const upOther = await call('GET', `/api/u/${U.me.id}/posts`, undefined, V.cookie);
ok('看别人主页也不显示求助帖', !upOther.d.list.some(p => p.id === sid));
const upMine = await call('GET', `/api/u/${U.me.id}/posts`, undefined, U.cookie);
ok('自己主页能看到自己的求助帖', upMine.d.list.some(p => p.id === sid));

console.log('== 关键词检索已关闭：别的版正文提到也不告警');
const openBefore = (await admin('GET', '/crisis?state=open')).d.open;
r = await call('POST', '/api/posts', { content: '今天真的不想活了，谁来陪我说说话。', board: 'friend' }, V.cookie);
ok('普通版发帖照常成功、不标告警', r.status === 200 && r.d.crisis === false, JSON.stringify(r.d));
const kwPost = r.d.id;
const visibleKw = await call('GET', '/api/posts?page=1', undefined, U.cookie);
ok('普通版帖子其他用户仍可见', visibleKw.d.list.some(p => p.id === kwPost));

console.log('== 后台告警');
const cr = await admin('GET', '/crisis?state=open');
ok('关键词帖没让待处理告警变多', cr.status === 200 && cr.d.open === openBefore, JSON.stringify([cr.d.open, openBefore]));
const mineAlert = (cr.d.items || []).find(x => x.post_id === sid);
const kwAlert = (cr.d.items || []).find(x => x.post_id === kwPost);
ok('求助版告警 source=board', !!mineAlert && mineAlert.source === 'board', JSON.stringify(mineAlert?.source));
ok('关键词命中的帖子没有生成告警', !kwAlert, JSON.stringify(kwAlert));
ok('告警带作者昵称和邮箱', !!mineAlert && mineAlert.nickname === U.nick && !!mineAlert.email);
ok('告警带正文摘要', !!mineAlert && mineAlert.content.includes('撑不住'));

console.log('== 标记处理');
let h = await admin('POST', '/crisis/handle', { id: mineAlert.id, note: '已私信联系，对方说今晚有人陪' });
ok('标记已处理', h.status === 200);
const open2 = await admin('GET', '/crisis?state=open');
ok('待处理数减一', open2.d.open === cr.d.open - 1, JSON.stringify([open2.d.open, cr.d.open]));
const handled = await admin('GET', '/crisis?state=handled');
ok('已处理列表能查到，备注保留', (handled.d.items || []).some(x => x.id === mineAlert.id && x.note.includes('已私信')), JSON.stringify(handled.d.items?.length));
h = await admin('POST', '/crisis/handle', { id: mineAlert.id, action: 'reopen' });
ok('能重新打开', h.status === 200 && (await admin('GET', '/crisis?state=open')).d.open === open2.d.open + 1);
await admin('POST', '/crisis/handle', { id: mineAlert.id, note: '再次确认安全' });

console.log('== 帖子删除后告警还在');
await call('DELETE', `/api/posts/${sid}`, undefined, U.cookie);
const cr2 = await admin('GET', '/crisis?state=all');
const gone = (cr2.d.items || []).find(x => x.post_id === sid);
ok('删帖后告警保留并标记已删除', !!gone && gone.deleted === true, JSON.stringify(gone && { deleted: gone.deleted }));

console.log('== 后台帖子列表带板块');
const ap = await admin('GET', '/posts?page=1&board=friend');
ok('后台按板块筛选仍正常', ap.status === 200 && ap.d.posts.every(p => p.board === 'friend'));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
