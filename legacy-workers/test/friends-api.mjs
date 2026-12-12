import './dev-admin.mjs';
// 好友系统接口测试：申请 / 同意 / 拒绝 / 收回 / 删好友 / 私信仅限好友
// 用法：node test/friends-api.mjs（需本地 8787 的 wrangler dev，DEV_MODE=1）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { QUIZ } = await import('../src/quiz.js');
const { gateAnswers } = await import('./im-session.mjs');
const byId = new Map(QUIZ.map(q => [q.id, q]));
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

async function call(method, path, body, cookie = '') {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : '' };
}
const admin = (method, path, body) => call(method, '/admin/api' + path, body);

async function invite() {
  const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'friends-api' });
  return inv.data.code;
}
async function login(email) {
  const rc = await call('POST', '/api/auth/request-code', { email });
  return call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: await invite() });
}
async function gate(cookie) {
  const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
  const right = {};
  // 静态题从 src/quiz.js 取答案；后台投稿的题只在库里，用 gateAnswers 反查
  const dbAns = gateAnswers(paper.data.questions || []);
  for (const q of paper.data.questions) {
    const src = byId.get(q.id);
    right[q.id] = src ? src.opts[src.a] : (q.opts || [])[dbAns[q.id] ?? 0];
  }
  const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.data.paper }, cookie);
  return good.data.token;
}
const profile = (nickname, city, contact) => ({
  nickname, city, contact_type: 'qq', contact_value: contact, consent: true,
  contacts: [{ type: 'qq', value: contact }], bio: '好友测试账号。', intent: ['chat'],
});

const stamp = Date.now();
async function user(tag, nick, city, contact) {
  const r = await login(`fr-${tag}-${stamp}@example.com`);
  const cookie = r.cookie;
  const token = await gate(cookie);
  const saved = await call('PUT', '/api/me/profile', { ...profile(nick, city, contact), gate: token }, cookie);
  const me = (await call('GET', '/api/me', undefined, cookie)).data;
  if (!me.id || !me.nickname) throw new Error(`用户 ${tag} 资料没建成：login=${r.status} save=${saved.status} ${JSON.stringify(saved.data)} me=${JSON.stringify(me)}`);
  await admin('POST', '/user', { id: me.id, action: 'approve' });
  return { cookie, id: me.id, uid: me.uid, nick };
}

console.log('== 准备三个已审核账号');
const A = await user('a', '好友甲', '上海', '20001');
const B = await user('b', '好友乙', '北京', '20002');
const C = await user('c', '好友丙', '广东', '20003');
ok('三个账号都建好且已过审', !!(A.id && B.id && C.id));

console.log('== 发好友申请');
let r = await call('GET', '/api/friends', undefined, '');
ok('未登录不能看好友', r.status === 401, JSON.stringify(r.data));
r = await call('POST', '/api/friend-requests', { target_id: A.id }, A.cookie);
ok('不能加自己', r.status === 400 && /自己/.test(r.data.error || ''), JSON.stringify(r.data));
r = await call('POST', '/api/friend-requests', { target_id: B.id, message: '你好呀，我是甲' }, A.cookie);
ok('A 向 B 发好友申请', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
r = await call('POST', '/api/friend-requests', { target_id: B.id }, A.cookie);
ok('重复申请被拒绝', r.status === 400 && /申请过/.test(r.data.error || ''), JSON.stringify(r.data));
r = await call('POST', '/api/friend-requests', { target_id: C.id, message: '需要代购激素' }, A.cookie);
ok('申请留言含违禁词被拒绝', r.status === 400 && /禁止/.test(r.data.error || ''), JSON.stringify(r.data));

r = await call('GET', '/api/friends', undefined, B.cookie);
ok('B 收到待处理申请（含留言）', r.status === 200 && r.data.incoming.length === 1
  && r.data.incoming[0].id === A.id && r.data.incoming[0].message === '你好呀，我是甲', JSON.stringify(r.data.incoming));
r = await call('GET', '/api/friends', undefined, A.cookie);
ok('A 的发出记录是等待中', r.data.outgoing.length === 1 && r.data.outgoing[0].status === 'pending', JSON.stringify(r.data.outgoing));

let pa = (await call('GET', `/api/u/${B.id}/home`, undefined, A.cookie)).data.profile;
let pb = (await call('GET', `/api/u/${A.id}/home`, undefined, B.cookie)).data.profile;
ok('A 看 B：已申请（outgoing）', pa.rel === 'outgoing', pa.rel);
ok('B 看 A：收到申请（incoming）', pb.rel === 'incoming', pb.rel);

console.log('== 同意与好友关系');
r = await call('POST', `/api/friend-requests/${(await call('GET', '/api/friends', undefined, B.cookie)).data.incoming[0].req_id}/decide`, { approve: true }, B.cookie);
ok('B 同意申请', r.status === 200 && r.data.status === 'accepted', JSON.stringify(r.data));
r = await call('GET', '/api/friends', undefined, A.cookie);
ok('A 的好友列表出现 B', r.data.friends.length === 1 && r.data.friends[0].id === B.id, JSON.stringify(r.data.friends));
r = await call('GET', '/api/friends', undefined, B.cookie);
ok('B 的好友列表出现 A', r.data.friends.length === 1 && r.data.friends[0].id === A.id, JSON.stringify(r.data.friends));
ok('B 的待处理申请已清空', r.data.incoming.length === 0);
pa = (await call('GET', `/api/u/${B.id}/home`, undefined, A.cookie)).data.profile;
pb = (await call('GET', `/api/u/${A.id}/home`, undefined, B.cookie)).data.profile;
ok('双方主页关系都是 friend', pa.rel === 'friend' && pb.rel === 'friend', `${pa.rel}/${pb.rel}`);
const listA = (await call('GET', '/api/profiles?page=1', undefined, A.cookie)).data;
const rowB = (listA.list || []).find(x => x.id === B.id);
ok('名录卡片带 friend 标记', !!rowB && rowB.friend === true, JSON.stringify(rowB || {}));
const byUid = (await call('GET', '/api/users/by-uid?uid=' + B.uid, undefined, A.cookie)).data;
ok('按 UID 找人返回 rel=friend', byUid.rel === 'friend', JSON.stringify(byUid));

console.log('== 私信仅限好友');
r = await call('POST', '/api/im/threads', { user_id: B.id }, A.cookie);
ok('好友之间可以开私信', r.status === 200 && !!r.data.thread_id, JSON.stringify(r.data));
const tid = r.data.thread_id;
r = await call('POST', `/api/im/threads/${tid}/messages`, { body: '在吗？' }, A.cookie);
ok('好友之间可以发消息', r.status === 200 && r.data.message.body === '在吗？', JSON.stringify(r.data));
r = await call('POST', `/api/im/threads/${tid}/messages`, { body: '在的' }, B.cookie);
ok('对方也能回消息', r.status === 200);
r = await call('POST', '/api/im/threads', { user_id: C.id }, A.cookie);
ok('非好友开私信被拒绝', r.status === 403 && /好友/.test(r.data.error || ''), JSON.stringify(r.data));

console.log('== 审核门槛');
r = await call('PUT', '/api/me/profile', { ...profile('好友甲改名', '上海', '20001') }, A.cookie);
ok('A 改资料后进入待审核', r.status === 200 && r.data.reviewed === false, JSON.stringify(r.data));
r = await call('POST', '/api/friend-requests', { target_id: C.id }, A.cookie);
ok('未过审不能加好友', r.status === 400 && /审核/.test(r.data.error || ''), JSON.stringify(r.data));
await admin('POST', '/user', { id: A.id, action: 'approve' });

console.log('== 拒绝与次数上限');
r = await call('POST', '/api/friend-requests', { target_id: A.id, message: '交个朋友' }, C.cookie);
ok('C 向 A 发申请', r.status === 200, JSON.stringify(r.data));
const reqId = (await call('GET', '/api/friends', undefined, A.cookie)).data.incoming[0].req_id;
r = await call('POST', `/api/friend-requests/${reqId}/decide`, { approve: false }, A.cookie);
ok('A 拒绝申请', r.status === 200 && r.data.status === 'rejected', JSON.stringify(r.data));
r = await call('GET', '/api/friends', undefined, C.cookie);
ok('C 看到“已拒绝”', r.data.outgoing.some(x => x.id === A.id && x.status === 'rejected'), JSON.stringify(r.data.outgoing));
// 第 2、3 次申请都拒绝
for (let i = 2; i <= 3; i++) {
  await call('POST', '/api/friend-requests', { target_id: A.id }, C.cookie);
  const rid = (await call('GET', '/api/friends', undefined, A.cookie)).data.incoming[0].req_id;
  await call('POST', `/api/friend-requests/${rid}/decide`, { approve: false }, A.cookie);
}
r = await call('POST', '/api/friend-requests', { target_id: A.id }, C.cookie);
ok('被拒绝 3 次后不能再申请', r.status === 400 && /拒绝多次|拒绝/.test(r.data.error || ''), JSON.stringify(r.data));

console.log('== 拉黑拦截');
await call('POST', '/api/blocks', { target_id: A.id }, C.cookie);
r = await call('POST', '/api/friend-requests', { target_id: C.id }, A.cookie);
ok('被拉黑时不能加好友', r.status === 403 && /拉黑/.test(r.data.error || ''), JSON.stringify(r.data));
await call('POST', '/api/blocks', { target_id: A.id, undo: true }, C.cookie);

console.log('== 删除好友与旧对话');
r = await call('DELETE', '/api/friends/' + B.id, undefined, A.cookie);
ok('A 删除好友 B', r.status === 200, JSON.stringify(r.data));
r = await call('GET', '/api/friends', undefined, A.cookie);
ok('A 好友列表清空', r.data.friends.length === 0, JSON.stringify(r.data.friends));
r = await call('GET', '/api/friends', undefined, B.cookie);
ok('B 好友列表也清空（双向删除）', r.data.friends.length === 0, JSON.stringify(r.data.friends));
r = await call('POST', `/api/im/threads/${tid}/messages`, { body: '还能发吗' }, A.cookie);
ok('不是好友后不能继续发消息', r.status === 403 && /好友/.test(r.data.error || ''), JSON.stringify(r.data));
r = await call('GET', `/api/im/threads/${tid}/messages`, undefined, A.cookie);
ok('旧对话仍可读，标记为非好友', r.status === 200 && r.data.friend === false && r.data.messages.length === 2, JSON.stringify({ friend: r.data.friend, n: r.data.messages.length }));
r = await call('GET', '/api/im/threads', undefined, A.cookie);
ok('会话列表标记 friend=false', r.data.threads.some(t => t.id === tid && t.friend === false), JSON.stringify(r.data.threads));
r = await call('DELETE', '/api/friends/' + B.id, undefined, A.cookie);
ok('重复删除好友返回 404', r.status === 404, JSON.stringify(r.data));

console.log('== 重新添加');
r = await call('POST', '/api/friend-requests', { target_id: B.id }, A.cookie);
ok('删除后可以重新申请', r.status === 200, JSON.stringify(r.data));
const rid2 = (await call('GET', '/api/friends', undefined, B.cookie)).data.incoming[0].req_id;
r = await call('POST', `/api/friend-requests/${rid2}/decide`, { approve: true }, B.cookie);
ok('B 再次同意', r.status === 200 && r.data.status === 'accepted', JSON.stringify(r.data));
r = await call('POST', `/api/im/threads/${tid}/messages`, { body: '重新是好友了' }, A.cookie);
ok('恢复好友后又能发消息', r.status === 200, JSON.stringify(r.data));

console.log('== 删号清理');
r = await call('DELETE', '/api/me', undefined, B.cookie);
ok('B 删除账号', r.status === 200);
r = await call('GET', '/api/friends', undefined, A.cookie);
ok('B 删号后 A 的好友列表不含 B', !r.data.friends.some(x => x.id === B.id), JSON.stringify(r.data.friends));

await call('DELETE', '/api/me', undefined, A.cookie);
await call('DELETE', '/api/me', undefined, C.cookie);

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

