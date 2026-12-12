// 后台独立登录接口测试：初始化第一个管理员 / 密码登录 / 会话 / 退出 / 改密 / 加删管理员 / 失败限流。
// 用法：node test/admin-auth.mjs（需先 npm run dev 在 8787，DEV_MODE=1）
// 注意：会短暂创建 itest/itest2/locktest 账号，跑完清理；如果库里已经有你自己的管理员，不会动它。
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { sql, rows } = await import('./im-session.mjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};

const USER = 'itest';
const PASS1 = 'itest-pass-123';
const PASS2 = 'itest-pass-456';
const IP = () => '198.51.100.' + (Math.floor(Math.random() * 200) + 1);

async function call(method, path, body, opt = {}) {
  const r = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': opt.ip || IP(),
      ...(opt.cookie ? { cookie: opt.cookie } : {}),
      ...(opt.headers || {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const setCookie = r.headers.get('set-cookie') || '';
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data, setCookie, location: r.headers.get('location') };
}
const asidOf = sc => (sc.match(/asid=([^;]+)/) || [])[1];
const dropTest = () => {
  sql("DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username IN ('itest','itest2','locktest'))");
  sql("DELETE FROM admins WHERE username IN ('itest','itest2','locktest')");
  sql("DELETE FROM admin_login_attempts WHERE username IN ('itest','itest2','locktest')");
};
dropTest();

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

/* ---------- 未登录 ---------- */
console.log('== 未登录');
const adminPage = await call('GET', '/admin');
ok('未登录打开 /admin 跳登录页', adminPage.status === 302 && /\/admin\/login/.test(adminPage.location || ''), `${adminPage.status} ${adminPage.location}`);

const loginPage = await fetch(BASE + '/admin/login');
const loginHtml = await loginPage.text();
ok('登录页可打开', loginPage.status === 200 && loginHtml.includes('管理后台'));

const me0 = await call('GET', '/admin/api/auth/me');
ok('me 未登录返回 null', me0.status === 200 && me0.data && me0.data.admin === null);

const overview0 = await call('GET', '/admin/api/overview');
ok('后台接口未登录 401', overview0.status === 401, String(overview0.status));

const cfg0 = await call('POST', '/admin/api/config', { notice: 'hack' });
ok('写接口未登录 401', cfg0.status === 401, String(cfg0.status));

const admins0 = await call('GET', '/admin/api/admins');
ok('管理员列表未登录 401', admins0.status === 401, String(admins0.status));

/* ---------- 初始化 ---------- */
console.log('== 初始化第一个管理员');
const hadAdmin = Number(rows('SELECT COUNT(*) n FROM admins')[0]?.n || 0) > 0;
ok('me 提示需要初始化', hadAdmin || (me0.data.needsSetup === true), JSON.stringify(me0.data));

const shortPw = await call('POST', '/admin/api/auth/setup', { username: USER, password: 'short', confirm: 'short' });
// 已经初始化过时，服务端在密码校验之前就先挡回去（403），所以这里要分开断言
if (!hadAdmin) ok('初始化拒绝过短密码', shortPw.status === 400, `${shortPw.status} ${JSON.stringify(shortPw.data)}`);
else ok('已有管理员时 setup 一律 403', shortPw.status === 403, `${shortPw.status} ${JSON.stringify(shortPw.data)}`);

let cookie = '';
if (!hadAdmin) {
  const mismatch = await call('POST', '/admin/api/auth/setup', { username: USER, password: PASS1, confirm: PASS2 });
  ok('初始化拒绝两次密码不一致', mismatch.status === 400, String(mismatch.status));

  const setup = await call('POST', '/admin/api/auth/setup', { username: USER, password: PASS1, confirm: PASS1 });
  ok('创建第一个管理员并登录', setup.status === 200 && !!asidOf(setup.setCookie), `${setup.status} ${JSON.stringify(setup.data)}`);
  cookie = 'asid=' + asidOf(setup.setCookie);

  const setupAgain = await call('POST', '/admin/api/auth/setup', { username: 'itest2', password: PASS1, confirm: PASS1 });
  ok('不能重复初始化', setupAgain.status === 403, String(setupAgain.status));
} else {
  // 库里已有管理员：用测试头建一个测试账号再登录
  const c = await call('POST', '/admin/api/admins/create', { username: USER, password: PASS1, confirm: PASS1 },
    { headers: { 'x-dev-admin': '1' } });
  ok('测试头创建管理员', c.status === 200, `${c.status} ${JSON.stringify(c.data)}`);
  const li = await call('POST', '/admin/api/auth/login', { username: USER, password: PASS1 });
  ok('密码登录', li.status === 200 && !!asidOf(li.setCookie), `${li.status} ${JSON.stringify(li.data)}`);
  cookie = 'asid=' + asidOf(li.setCookie);
}

const me1 = await call('GET', '/admin/api/auth/me', undefined, { cookie });
ok('登录后 me 显示管理员', me1.data?.admin?.username === USER, JSON.stringify(me1.data));

const overview1 = await call('GET', '/admin/api/overview', undefined, { cookie });
ok('登录后概览可读', overview1.status === 200 && typeof overview1.data.users?.total === 'number', String(overview1.status));

/* ---------- 登录 / 会话 ---------- */
console.log('== 登录与会话');
const wrong = await call('POST', '/admin/api/auth/login', { username: USER, password: 'wrong-password-1' });
ok('错密码 401', wrong.status === 401 && !asidOf(wrong.setCookie), String(wrong.status));

const li12h = await call('POST', '/admin/api/auth/login', { username: USER, password: PASS1 });
ok('登录默认 12 小时', li12h.status === 200 && /Max-Age=43200/.test(li12h.setCookie), li12h.setCookie);

const li7d = await call('POST', '/admin/api/auth/login', { username: USER, password: PASS1, remember: true });
ok('记住我 7 天', li7d.status === 200 && /Max-Age=604800/.test(li7d.setCookie), li7d.setCookie);

const badCookie = await call('GET', '/admin/api/overview', undefined, { cookie: 'asid=' + 'x'.repeat(64) });
ok('伪造 cookie 401', badCookie.status === 401, String(badCookie.status));

/* ---------- 管理员管理 ---------- */
// 权限分级之后，建号/删号属于 admin.manage，只有 root(0) / superadmin(1) 能做。
// 这一段原来是拿 itest 的会话直接建号的（那时还没有分级，谁都行）。
// 现在分两步：① 用 root 会话验证账号管理功能本身；② 用 itest(level 3) 验证它确实被挡住。
console.log('== 管理员管理');
const { mintAdmin } = await import('./im-session.mjs');
const rootCk = mintAdmin('authtestroot', 'auth-root-123', 0).cookie;

const created = await call('POST', '/admin/api/admins/create', { username: 'itest2', password: PASS2, confirm: PASS2 }, { cookie: rootCk });
ok('root 能添加第二个管理员', created.status === 200, `${created.status} ${JSON.stringify(created.data)}`);

const dup = await call('POST', '/admin/api/admins/create', { username: 'itest2', password: PASS2, confirm: PASS2 }, { cookie: rootCk });
ok('重复用户名被拒', dup.status === 400, String(dup.status));

// itest 是 level 3：能登录后台、能审内容，但碰不到账号
const denied = await call('POST', '/admin/api/admins/create', { username: 'itest3', password: PASS2, confirm: PASS2 }, { cookie });
ok('审核员(3) 建不了号', denied.status === 403, `${denied.status} ${JSON.stringify(denied.data)}`);

const list = await call('GET', '/admin/api/admins', undefined, { cookie: rootCk });
ok('列表含两个管理员', list.status === 200 && list.data.admins.length >= 2 && list.data.me === 'authtestroot', JSON.stringify({ n: list.data?.admins?.length, me: list.data?.me }));

const selfRow = (list.data.admins.find(a => a.username === 'authtestroot') || {});
const selfDel = await call('POST', '/admin/api/admins/delete', { id: selfRow.id }, { cookie: rootCk });
ok('不能删除自己', selfDel.status === 400, String(selfDel.status));

const secondRow = list.data.admins.find(a => a.username === 'itest2');
const del = await call('POST', '/admin/api/admins/delete', { id: secondRow.id }, { cookie: rootCk });
ok('删除另一个管理员', del.status === 200, `${del.status} ${JSON.stringify(del.data)}`);
sql("DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username='authtestroot')");
sql("DELETE FROM admins WHERE username='authtestroot'");

/* ---------- 改密 ---------- */
console.log('== 改密');
const badOld = await call('POST', '/admin/api/auth/password', { old: 'nope-nope-1', new: PASS2, confirm: PASS2 }, { cookie });
ok('旧密码不对被拒', badOld.status === 403, String(badOld.status));

const weakNew = await call('POST', '/admin/api/auth/password', { old: PASS1, new: '123', confirm: '123' }, { cookie });
ok('新密码太短被拒', weakNew.status === 400, String(weakNew.status));

const changed = await call('POST', '/admin/api/auth/password', { old: PASS1, new: PASS2, confirm: PASS2 }, { cookie });
ok('改密成功', changed.status === 200, `${changed.status} ${JSON.stringify(changed.data)}`);

const oldLogin = await call('POST', '/admin/api/auth/login', { username: USER, password: PASS1 });
ok('旧密码不能再登录', oldLogin.status === 401, String(oldLogin.status));

const newLogin = await call('POST', '/admin/api/auth/login', { username: USER, password: PASS2 });
ok('新密码能登录', newLogin.status === 200 && !!asidOf(newLogin.setCookie), String(newLogin.status));

/* ---------- 退出 ---------- */
console.log('== 退出');
const out = await call('POST', '/admin/api/auth/logout', {}, { cookie });
ok('退出返回清 cookie', out.status === 200 && /Max-Age=0/.test(out.setCookie), out.setCookie);
const meOut = await call('GET', '/admin/api/auth/me', undefined, { cookie });
ok('退出后旧 cookie 失效', meOut.data?.admin === null, JSON.stringify(meOut.data));

/* ---------- 本地测试头 ---------- */
console.log('== DEV_MODE 测试头');
const dev = await call('GET', '/admin/api/overview', undefined, { headers: { 'x-dev-admin': '1' } });
ok('测试头可进（仅本地）', dev.status === 200, String(dev.status));

/* ---------- 限流 ---------- */
console.log('== 登录限流');
let limited = false;
for (let i = 0; i < 10; i++) {
  const r = await call('POST', '/admin/api/auth/login', { username: 'locktest', password: 'wrong-pass-' + i });
  if (r.status === 429) { limited = true; break; }
}
ok('连续错 8 次后 429', limited);

/* ---------- 清理 ---------- */
dropTest();
const left = Number(rows('SELECT COUNT(*) n FROM admins')[0]?.n || 0);
const clean = await call('GET', '/admin/api/auth/me');
ok('测试账号清理干净', !(rows("SELECT 1 FROM admins WHERE username IN ('itest','itest2')").length));
ok('清理后初始化状态与清理前一致', clean.data.needsSetup === (left === 0), JSON.stringify(clean.data));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
