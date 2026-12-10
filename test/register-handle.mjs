import './dev-admin.mjs';
// 注册用户名（handle）：注册必填、和邀请码一起问、设定后锁定不可改。
// 用法：node test/register-handle.mjs（需本地 8787 的 wrangler dev）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { QUIZ } = await import('../src/quiz.js');
const { gateAnswers } = await import('./im-session.mjs');
const byId = new Map(QUIZ.map(q => [q.id, q]));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}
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
const stamp = Date.now();
const mk = suffix => {
  const email = `reg-handle-${suffix}-${stamp}@example.com`;
  const handle = ('u' + email.replace(/[^A-Za-z0-9]/g, '')).slice(0, 18);
  return { email, handle };
};
const invite = async () => (await call('POST', '/admin/api/invites/create', { max_uses: 4, days: 1, note: 'register-handle' })).d.code;
const code = async email => (await call('POST', '/api/auth/request-code', { email })).d.devCode;

const inv = await invite();
const s1 = mk('a');

// 1) 注册不带用户名：必须被拒，且提示是用户名（邀请码已经通过了才会走到这一步）
let rc = await code(s1.email);
let r = await call('POST', '/api/auth/verify-code', { email: s1.email, code: rc, invite: inv });
ok('注册不带用户名被拒', r.status === 400 && /用户名/.test(r.d.error || ''), JSON.stringify(r.d));

// 2) 用户名格式不对
r = await call('POST', '/api/auth/verify-code', { email: s1.email, code: rc, invite: inv, handle: '1abc' });
ok('数字开头的用户名被拒', r.status === 400 && /用户名/.test(r.d.error || ''), JSON.stringify(r.d));
r = await call('POST', '/api/auth/verify-code', { email: s1.email, code: rc, invite: inv, handle: 'ab' });
ok('太短的用户名被拒', r.status === 400 && /用户名/.test(r.d.error || ''), JSON.stringify(r.d));

// 3) 正常注册：用户名落库
r = await call('POST', '/api/auth/verify-code', { email: s1.email, code: rc, invite: inv, handle: s1.handle });
ok('带用户名注册成功', r.status === 200 && r.cookie.startsWith('sid='), JSON.stringify(r.d));
const cA = r.cookie;
const me1 = (await call('GET', '/api/me', undefined, cA)).d;
ok('/api/me 带 handle', me1.handle === s1.handle, JSON.stringify(me1.handle));

// 4) 用户名全站唯一（区分大小写）
const s2 = mk('b');
const inv2 = await invite();
const rc2 = await code(s2.email);
r = await call('POST', '/api/auth/verify-code', { email: s2.email, code: rc2, invite: inv2, handle: s1.handle });
ok('重复用户名被拒', r.status === 400 && /有人用|用户名/.test(r.d.error || ''), JSON.stringify(r.d));
r = await call('POST', '/api/auth/verify-code', { email: s2.email, code: rc2, invite: inv2, handle: s1.handle.toUpperCase() });
ok('大小写不同是另一个用户名', r.status === 200 && r.cookie.startsWith('sid='), JSON.stringify(r.d));

// 5) 资料页不能再改用户名（昵称照常能改）
const paper = await call('GET', '/api/quiz/gate', undefined, cA);
const right = {};
const dbAns = gateAnswers(paper.d.questions || []);
for (const q of paper.d.questions) {
  const src = byId.get(q.id);
  right[q.id] = src ? src.opts[src.a] : (q.opts || [])[dbAns[q.id] ?? 0];
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, cA);
ok('过准入测试', good.d?.passed === true, JSON.stringify(good.d));
const base = { nickname: '用户名测试', city: '上海', contact_type: 'qq', contact_value: '10001', consent: true, gate: good.d.token };
r = await call('PUT', '/api/me/profile', { ...base, handle: 'hacked_name' }, cA);
ok('改用户名被拒（403）', r.status === 403 && /不能/.test(r.d.error || ''), JSON.stringify(r.d));
r = await call('PUT', '/api/me/profile', { ...base, handle: s1.handle }, cA);
ok('提交原用户名可以保存', r.status === 200 && r.d.ok === true, JSON.stringify(r.d));
r = await call('PUT', '/api/me/profile', { ...base, nickname: '用户名测试2' }, cA);
ok('昵称照常可改', r.status === 200, JSON.stringify(r.d));
const me2 = (await call('GET', '/api/me', undefined, cA)).d;
ok('用户名没变、昵称变了', me2.handle === s1.handle && me2.nickname === '用户名测试2', JSON.stringify({ h: me2.handle, n: me2.nickname }));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
