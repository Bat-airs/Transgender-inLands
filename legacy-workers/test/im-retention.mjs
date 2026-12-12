// 保留策略验证：node test/im-retention.mjs
// 文字 30 天 / 图片 3 天 / 语音 7 天，过期由服务端在读写时顺带清理。
import { sql, rows, mint, befriend } from './im-session.mjs';
const B = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

async function call(p, { method = 'GET', body, cookie } = {}) {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, d, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const A = mint('test8@example.com');
const Bm = mint('test6@example.com');
const meA = (await call('/api/me', { cookie: A.cookie })).d;
const meB = (await call('/api/me', { cookie: Bm.cookie })).d;
console.log('账号：', meA.nickname, '/', meB.nickname);
befriend(meA.id, meB.id);
const tid = (await call('/api/im/threads', { method: 'POST', body: { user_id: meB.id }, cookie: A.cookie })).d.thread_id;

const T = Date.now(), D = 86400e3;
const made = [
  ['aaaa0001', 'text', '31 天前的文字', T - 31 * D],
  ['aaaa0002', 'image', '', T - 4 * D],
  ['aaaa0003', 'voice', '', T - 8 * D],
  ['aaaa0004', 'image', '', T - 2 * D],
];
for (const [id, kind, body, ts] of made) {
  sql(`INSERT OR REPLACE INTO im_messages (id, thread_id, from_id, kind, body, mime, b64, dur_ms, created_at) VALUES ('${id}','${tid}','${meB.id}','${kind}','${body}','image/png','iVBORw0KGgo=',0,${ts})`);
}
sql(`INSERT INTO site_config (k, v, updated_at) VALUES ('im_purge_at', '0', ${T}) ON CONFLICT(k) DO UPDATE SET v = '0', updated_at = ${T}`);

await call('/api/im/threads', { cookie: A.cookie }); // 触发清理

const kept = rows(`SELECT id FROM im_messages WHERE id LIKE 'aaaa%' ORDER BY id`).map(r => r.id);
console.log('清理后留下的测试消息：', kept.join(',') || '(无)');
ok('31 天前的文字被删', !kept.includes('aaaa0001'));
ok('4 天前的图片被删', !kept.includes('aaaa0002'));
ok('8 天前的语音被删', !kept.includes('aaaa0003'));
ok('2 天前的图片保留', kept.includes('aaaa0004'));

// 时间戳：三种消息都要有
const hist = (await call(`/api/im/threads/${tid}/messages`, { cookie: A.cookie })).d.messages;
const kinds = new Set(hist.map(m => m.kind));
ok('返回的消息都带 created_at', hist.every(m => Number.isFinite(m.created_at) && m.created_at > 1e12), JSON.stringify(kinds));
const post = async body => call(`/api/im/threads/${tid}/messages`, { method: 'POST', body, cookie: A.cookie });
const t1 = (await post({ body: '时间戳测试文字' })).d.message;
const t2 = (await post({ kind: 'image', mime: 'image/png', b64: 'iVBORw0KGgo=' })).d.message;
const t3 = (await post({ kind: 'voice', mime: 'audio/webm', b64: 'GkXfow==', dur_ms: 1200 })).d.message;
ok('文字带毫秒时间戳', Number.isFinite(t1.created_at) && t1.created_at > 1e12, String(t1.created_at));
ok('图片带毫秒时间戳', Number.isFinite(t2.created_at) && t2.created_at > 1e12, String(t2.created_at));
ok('语音带毫秒时间戳', Number.isFinite(t3.created_at) && t3.created_at > 1e12, String(t3.created_at));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);

