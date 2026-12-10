// 站内私信 API 端到端测试：node test/im-api.mjs（需本地 8787 的 wrangler dev）
import { mint, sql, befriend } from './im-session.mjs';

const B = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

async function call(p, { method = 'GET', body, cookie } = {}) {
  const r = await fetch(B + p, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, d, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

const A = 'test5@example.com', Bm = 'test6@example.com';
const ca = mint(A).cookie;
const cb = mint(Bm).cookie;
const meA = (await call('/api/me', { cookie: ca })).d;
const meB = (await call('/api/me', { cookie: cb })).d;
console.log('账号：', meA.nickname, meA.id, '/', meB.nickname, meB.id);
befriend(meA.id, meB.id);

const open = await call('/api/im/threads', { method: 'POST', body: { user_id: meB.id }, cookie: ca });
ok('开对话 200', open.status === 200 && !!open.d.thread_id, JSON.stringify(open.d));
const tid = open.d.thread_id;
const again = await call('/api/im/threads', { method: 'POST', body: { user_id: meB.id }, cookie: ca });
ok('重复开对话复用同一个', again.d.thread_id === tid);

// 清掉历史消息，保证下面的「未读 = 3」「历史 3 条」是确定的
sql(`DELETE FROM im_messages WHERE thread_id = '${tid}'`);
const base = (await call('/api/im/unread', { cookie: cb })).d.unread || 0;

const m1 = await call(`/api/im/threads/${tid}/messages`, { method: 'POST', body: { body: '你好，这是第一条私信。' }, cookie: ca });
ok('发文字 200', m1.status === 200 && m1.d.message.kind === 'text', JSON.stringify(m1.d));
const m2 = await call(`/api/im/threads/${tid}/messages`, { method: 'POST', body: { kind: 'image', mime: 'image/png', b64: 'iVBORw0KGgo=' }, cookie: ca });
ok('发图片 200', m2.status === 200 && m2.d.message.kind === 'image');
const m3 = await call(`/api/im/threads/${tid}/messages`, { method: 'POST', body: { kind: 'voice', mime: 'audio/webm', b64: 'GkXfow==', dur_ms: 3200 }, cookie: ca });
ok('发语音 200', m3.status === 200 && m3.d.message.kind === 'voice');
const bad = await call(`/api/im/threads/${tid}/messages`, { method: 'POST', body: { kind: 'image', mime: 'image/gif', b64: 'AAAA' }, cookie: ca });
ok('GIF 被拒', bad.status === 400, String(bad.status));

const unreadB = await call('/api/im/unread', { cookie: cb });
ok('B 未读 +3', unreadB.d.unread === base + 3, JSON.stringify(unreadB.d) + ' base=' + base);

const listB = await call('/api/im/threads', { cookie: cb });
ok('B 的对话列表含该对话', listB.d.threads.some(t => t.id === tid));
const rowB = listB.d.threads.find(t => t.id === tid);
ok('B 看到未读 3', rowB && rowB.unread === 3, JSON.stringify(rowB));

const histB = await call(`/api/im/threads/${tid}/messages`, { cookie: cb });
ok('B 拉到 3 条', histB.d.messages.length === 3, String(histB.d.messages.length));
ok('消息类型齐全', ['text', 'image', 'voice'].every(k => histB.d.messages.some(m => m.kind === k)));
ok('历史里带 retention', histB.d.retention && histB.d.retention.text_days === 30);

await call(`/api/im/threads/${tid}/read`, { method: 'POST', cookie: cb });
const unread2 = await call('/api/im/unread', { cookie: cb });
ok('已读后回到基线', unread2.d.unread === base, JSON.stringify(unread2.d) + ' base=' + base);

const reply = await call(`/api/im/threads/${tid}/messages`, { method: 'POST', body: { body: '收到，回你一条。' }, cookie: cb });
ok('B 回复 200', reply.status === 200);
const after = await call(`/api/im/threads/${tid}/messages?after=${m3.d.message.created_at}`, { cookie: ca });
ok('A 增量拉到回复', after.d.messages.length === 1 && after.d.messages[0].body === '收到，回你一条。', JSON.stringify(after.d.messages.map(m => m.body)));

const noAuth = await call(`/api/im/threads/${tid}/messages`, {});
ok('未登录被拒 401', noAuth.status === 401);

const foreign = await call(`/api/im/threads/${tid}/messages`, { cookie: mint('test7@example.com').cookie });
ok('无关用户读不到 404', foreign.status === 404, String(foreign.status));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);

