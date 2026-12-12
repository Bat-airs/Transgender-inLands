import './dev-admin.mjs';
// 登录 / 注册分家：request-code / verify-code 接受 mode=login|register
// - login 只给已注册邮箱发码；未注册邮箱直接 400 not_registered（不发信）
// - register 只给未注册邮箱发码；已注册邮箱直接 400 already_registered
// - 不带 mode 保持老行为（未知邮箱自动注册），老前端和第三方流程不受影响
// 用法：node test/auth-split.mjs（需本地 8787 的 wrangler dev）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}
async function call(p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}
const stamp = Date.now();
const mkEmail = tag => `split-${tag}-${stamp}@example.com`;
const handleOf = email => ('u' + email.replace(/[^A-Za-z0-9]/g, '')).slice(0, 18);
const inv = (await call('/admin/api/invites/create', { max_uses: 4, days: 1, note: 'auth-split' })).d.code;

/* 1. 新邮箱走注册：发码 → 注册成功 */
const a = mkEmail('a');
const rc1 = await call('/api/auth/request-code', { email: a, mode: 'register' });
ok('注册页给新邮箱发码成功', rc1.status === 200 && !!rc1.d.devCode, JSON.stringify(rc1.d));

const wrongDoor = await call('/api/auth/verify-code', { email: a, code: rc1.d.devCode, mode: 'login' });
ok('新邮箱拿注册码去登录被拒', wrongDoor.status === 400 && wrongDoor.d.code === 'not_registered', JSON.stringify(wrongDoor.d));

const rcLoginNew = await call('/api/auth/request-code', { email: a, mode: 'login' });
ok('登录页给新邮箱发码被拦（不发信）', rcLoginNew.status === 400 && rcLoginNew.d.code === 'not_registered', JSON.stringify(rcLoginNew.d));

const reg1 = await call('/api/auth/verify-code', { email: a, code: rc1.d.devCode, handle: handleOf(a), invite: inv, mode: 'register' });
ok('注册码 + 用户名 + 邀请码注册成功', reg1.status === 200 && reg1.cookie.startsWith('sid='), JSON.stringify(reg1.d));
const meA = await (await fetch(BASE + '/api/me', { headers: { cookie: reg1.cookie, 'cf-connecting-ip': IP } })).json();
ok('注册出来的账号就是本人', meA.handle === handleOf(a), JSON.stringify(meA.handle));

/* 2. 已注册邮箱走注册：发码就拦，验证码也不烧 */
const rc2 = await call('/api/auth/request-code', { email: a, mode: 'register' });
ok('注册页给已注册邮箱发码被拦', rc2.status === 400 && rc2.d.code === 'already_registered', JSON.stringify(rc2.d));

const rc3 = await call('/api/auth/request-code', { email: a, mode: 'login' });
ok('登录页给已注册邮箱发码成功', rc3.status === 200 && !!rc3.d.devCode, JSON.stringify(rc3.d));

const verifyWrong = await call('/api/auth/verify-code', { email: a, code: rc3.d.devCode, mode: 'register' });
ok('已注册邮箱拿登录码去注册被拒', verifyWrong.status === 400 && verifyWrong.d.code === 'already_registered', JSON.stringify(verifyWrong.d));

const loginOk = await call('/api/auth/verify-code', { email: a, code: rc3.d.devCode, mode: 'login' });
ok('同一张码改去登录就成功了（码没被烧）', loginOk.status === 200 && loginOk.cookie.startsWith('sid='), JSON.stringify(loginOk.d));

/* 3. 不带 mode 的老行为：未知邮箱自动注册 */
const b = mkEmail('b');
const rcOld = await call('/api/auth/request-code', { email: b });
const regOld = await call('/api/auth/verify-code', { email: b, code: rcOld.d.devCode, handle: handleOf(b), invite: inv });
ok('不带 mode 仍然自动注册（兼容老前端/第三方）', rcOld.status === 200 && regOld.status === 200 && regOld.cookie.startsWith('sid='), JSON.stringify({ rc: rcOld.d, v: regOld.d }));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
