// UID 端到端测试：node test/uid.mjs（需本地 8787 的 wrangler dev）
// 覆盖：注册发号 / 格式与唯一性 / 按 UID 找人 / 自查看 / 拉黑与隐藏 / 参数与鉴权
import { mint, rows, sql } from './im-session.mjs';

const B = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const UID8 = /^[1-9]\d{7}$/;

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

const ca = mint('test1@example.com').cookie;
const cb = mint('test2@example.com').cookie;
const me1 = (await call('/api/me', { cookie: ca })).d;
const me2 = (await call('/api/me', { cookie: cb })).d;
console.log('A =', me1.nickname, 'UID', me1.uid, '/ B =', me2.nickname, 'UID', me2.uid);

// 1. 每个用户都有 8 位数字 UID，且互不重复
const st = rows(`SELECT COUNT(*) total, SUM(CASE WHEN uid IS NULL OR length(uid) <> 8 OR uid GLOB '*[^0-9]*' OR uid LIKE '0%' THEN 1 ELSE 0 END) bad, COUNT(DISTINCT uid) distinct_uids FROM users`)[0];
ok('老用户全部有 8 位数字 UID', st.bad === 0, JSON.stringify(st));
ok('UID 互不重复', st.distinct_uids === st.total, JSON.stringify(st));
ok('/api/me 带 UID', UID8.test(me1.uid) && UID8.test(me2.uid), me1.uid + '/' + me2.uid);
ok('两个用户的 UID 不同', me1.uid !== me2.uid);

// 2. 按 UID 找人
const found = await call('/api/users/by-uid?uid=' + me2.uid, { cookie: ca });
ok('按 UID 找到 B', found.status === 200 && found.d.user.id === me2.id && found.d.user.uid === me2.uid, JSON.stringify(found.d));
ok('查找结果不自称 self', found.d.self === false);
const self = await call('/api/users/by-uid?uid=' + me1.uid, { cookie: ca });
ok('查自己的 UID 返回 self', self.status === 200 && self.d.self === true && self.d.user.id === me1.id, JSON.stringify(self.d));

// 3. 错误参数 / 无此号 / 未登录
ok('非数字 UID 400', (await call('/api/users/by-uid?uid=12ab', { cookie: ca })).status === 400);
ok('太短的 UID 400', (await call('/api/users/by-uid?uid=12345', { cookie: ca })).status === 400);
ok('不存在的 UID 404', (await call('/api/users/by-uid?uid=00000000', { cookie: ca })).status === 404);
ok('未登录查找 401', (await call('/api/users/by-uid?uid=' + me2.uid)).status === 401);

// 4. 拉黑后互相搜不到
await call('/api/blocks', { method: 'POST', body: { target_id: me2.id }, cookie: ca });
const blocked = await call('/api/users/by-uid?uid=' + me2.uid, { cookie: ca });
ok('拉黑后按 UID 找不到 404', blocked.status === 404, String(blocked.status));
await call('/api/blocks', { method: 'POST', body: { target_id: me2.id, undo: true }, cookie: ca });
ok('取消拉黑后恢复', (await call('/api/users/by-uid?uid=' + me2.uid, { cookie: ca })).status === 200);

// 5. 隐藏用户按 UID 也搜不到
const t3 = rows("SELECT id, uid FROM users WHERE email = 'test3@example.com'")[0];
if (t3) {
  sql(`UPDATE users SET status = 'hidden' WHERE id = '${t3.id}'`);
  ok('隐藏用户搜不到 404', (await call('/api/users/by-uid?uid=' + t3.uid, { cookie: ca })).status === 404);
  sql(`UPDATE users SET status = 'active' WHERE id = '${t3.id}'`);
  ok('恢复后能搜到', (await call('/api/users/by-uid?uid=' + t3.uid, { cookie: ca })).status === 200);
}

// 6. 新注册用户当场就有 UID（走真实发码 + 邀请码流程）
const email = `uidtest-${Date.now()}@example.com`;
const invite = 'UIDT' + Date.now().toString(36).toUpperCase();
sql(`INSERT INTO invites (code, note, max_uses, uses, created_by, created_at) VALUES ('${invite}', 'uid test', 1, 0, 'test', ${Math.floor(Date.now() / 1000)})`);
const rc = await call('/api/auth/request-code', { method: 'POST', body: { email, turnstile: 'x' } });
ok('新邮箱发码成功（DEV 回显）', rc.status === 200 && /^\d{6}$/.test(rc.d.devCode || ''), JSON.stringify(rc.d));
const vc = await call('/api/auth/verify-code', { method: 'POST', body: { handle: 'u' + email.replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite } });
ok('带邀请码注册成功', vc.status === 200 && !!vc.cookie, JSON.stringify(vc.d));
const nme = (await call('/api/me', { cookie: vc.cookie })).d;
ok('新用户注册即分配 UID', UID8.test(nme.uid || ''), String(nme.uid));
ok('新用户 UID 不与他人重复', nme.uid !== me1.uid && nme.uid !== me2.uid);
// 新用户还没过审：别人按 UID 搜不到
ok('未过审新用户搜不到 404', (await call('/api/users/by-uid?uid=' + nme.uid, { cookie: ca })).status === 404);

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
