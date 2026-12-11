import './dev-admin.mjs';
// 个人主页测试：node test/user-home.mjs（需本地 8787 的 wrangler dev）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let cookie = '';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);

async function call(method, path, body, opt = {}) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie && !opt.noCookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && !opt.noCookie) cookie = sc.split(';')[0];
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const admin = (method, path, body) => call(method, '/admin/api' + path, body, { noCookie: true });

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

console.log('== 注册一个测试用户');
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: '个人主页测试' });
const email = `uhome-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
ok('注册成功', vc.status === 200 && cookie.startsWith('sid='), JSON.stringify(vc.data));
const me = await call('GET', '/api/me');
const uid = me.data.id;
ok('拿到用户 id', /^[a-f0-9]{32}$/.test(uid || ''), JSON.stringify(me.data).slice(0, 120));

console.log('== 保存主页（含脚本块，保存即发布）');
const MD = '# 我的小站\n\n你好，这是 **Markdown**。\n\n```js\ndocument.body.textContent = "hi";\n```\n';
const sv = await call('PUT', '/api/me/home', { md: MD });
ok('保存后直接发布', sv.status === 200 && sv.data.status === 'approved', JSON.stringify(sv.data));
const mine = await call('GET', '/api/me/home');
ok('本人能看到自己的主页', mine.data.home.md === MD && mine.data.home.status === 'approved');

console.log('== 发布后公开');
const pub0 = await call('GET', `/api/u/${uid}/home`, null, { noCookie: true });
ok('匿名能看到已发布内容', pub0.status === 200 && !!pub0.data.home && pub0.data.home.md === MD, JSON.stringify(pub0.data).slice(0, 100));
const pubOwner = await call('GET', `/api/u/${uid}/home`);
ok('本人能看到自己的页面', pubOwner.data.home && pubOwner.data.home.md === MD);

console.log('== 图片上传与可见性');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const up = await call('POST', '/api/me/home/img', { type: 'image/png', data: PNG });
ok('上传图片成功', up.status === 200 && /^\/api\/u\/[a-f0-9]{32}\/home\/img\/[a-f0-9]{32}$/.test(up.data.url || ''), JSON.stringify(up.data));
const anonImg = await fetch(BASE + up.data.url);
ok('已发布时匿名取图 200', anonImg.status === 200, String(anonImg.status));
const ownImg = await fetch(BASE + up.data.url, { headers: { cookie } });
ok('本人取图 200', ownImg.status === 200 && ownImg.headers.get('content-type') === 'image/png', String(ownImg.status));
const bad = await call('POST', '/api/me/home/img', { type: 'image/png', data: 'aGVsbG8=' });
ok('假图片被拒', bad.status === 400, JSON.stringify(bad.data));

console.log('== 管理员巡查：退回即下架');
const list = await admin('GET', '/homes?status=approved');
ok('巡查列表里有这个用户', (list.data.list || []).some(h => h.user_id === uid), JSON.stringify(list.data.list || []).slice(0, 100));
const rj = await admin('POST', '/homes/review', { user_id: uid, approve: false, reason: '测试退回原因' });
ok('退回成功', rj.status === 200 && rj.data.status === 'rejected');
const gonePub = await call('GET', `/api/u/${uid}/home`, null, { noCookie: true });
ok('退回后匿名看不到', gonePub.status === 404 || gonePub.data.home === null, JSON.stringify(gonePub.data).slice(0, 100));
const mineRj = await call('GET', '/api/me/home');
ok('本人能看到退回原因', mineRj.data.home.status === 'rejected' && mineRj.data.home.reason === '测试退回原因');
const ap = await admin('POST', '/homes/review', { user_id: uid, approve: true });
ok('重新通过', ap.status === 200 && ap.data.status === 'approved');

console.log('== 再改一版 → 直接发布新版');
const MD2 = '# 第二版\n\n改了内容。\n';
await call('PUT', '/api/me/home', { md: MD2 });
const pub2 = await call('GET', `/api/u/${uid}/home`, null, { noCookie: true });
ok('新版直接上线', !!pub2.data.home && pub2.data.home.md === MD2, JSON.stringify(pub2.data).slice(0, 100));

console.log('== 校验与删除');
const tooLong = await call('PUT', '/api/me/home', { md: 'x'.repeat(50001) });
ok('超长正文 400', tooLong.status === 400, JSON.stringify(tooLong.data).slice(0, 100));
const del = await admin('POST', '/homes/delete', { user_id: uid });
ok('后台删除主页', del.status === 200);
const after = await call('GET', '/api/me/home');
ok('删除后回到空状态', after.data.home.status === 'draft' && after.data.home.md === '');
await admin('POST', '/invites/disable', { code: inv.data.code });

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

