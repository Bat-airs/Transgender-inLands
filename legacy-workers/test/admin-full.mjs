// 全站管理后台接口测试：用户列表/详情/操作、举报、站点设置、日志、邀请码使用明细。
// 用法：node test/admin-full.mjs（需先 npm run dev 在 8787，DEV_MODE=1）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { QUIZ } = await import('../src/quiz.js');
const { mintAdmin, dropAdmin, gateAnswers } = await import('./im-session.mjs');
const byId = new Map(QUIZ.map(q => [q.id, q]));

let cookie = '';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};
// 后台自己的账号：造一个测试管理员（不占初始化名额），跑完删掉
const adminCookie = mintAdmin('uitest', 'uitest-pass-123').cookie;
const TEST_IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);
async function call(method, path, body, opt = {}) {
  const ck = opt.cookie || (!opt.noCookie ? cookie : '');
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': TEST_IP, ...(ck ? { cookie: ck } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && !opt.noCookie) cookie = sc.split(';')[0];
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const admin = (method, path, body) => call(method, '/admin/api' + path, body, { cookie: adminCookie });

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

const stamp = Date.now();
const email = `adm-${stamp}@example.com`;
const nick = `后台测试-${String(stamp).slice(-6)}`;

console.log('== 准备一个真实用户');
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: '全站后台测试' });
ok('生成测试邀请码', inv.status === 200, JSON.stringify(inv.data));
const invite = inv.data.code;

const rc = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
ok('发验证码', rc.status === 200 && rc.data.devCode);
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite });
ok('凭码注册', vc.status === 200 && cookie.startsWith('sid='));

const paper = await call('GET', '/api/quiz/gate');
const right = {};
const dbAns = gateAnswers(paper.data.questions || []);
for (const q of paper.data.questions) {
  const src = byId.get(q.id);
  right[q.id] = src ? src.opts[src.a] : (q.opts || [])[dbAns[q.id] ?? 0];
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.data.paper });
ok('准入测试通过', good.data?.passed === true);
const prof = await call('PUT', '/api/me/profile', {
  nickname: nick, city: '上海', contact_type: 'qq', contact_value: '99880011', consent: true, gate: good.data.token,
});
ok('保存资料', prof.status === 200, JSON.stringify(prof.data));

console.log('== 用户管理');
const list = await admin('GET', `/users?q=${encodeURIComponent(nick)}`);
ok('按昵称搜到用户', list.status === 200 && list.data.users.length === 1, JSON.stringify(list.data).slice(0, 200));
ok('列表带状态统计', typeof list.data.counts.active === 'number');
const uid = list.data.users[0]?.id;
ok('新用户是待审核', list.data.users[0]?.reviewed === 0, JSON.stringify(list.data.users[0]));

const det = await admin('GET', `/user?id=${uid}`);
ok('详情含邮箱与邀请码', det.data.user.email === email && det.data.invite?.code === invite, JSON.stringify(det.data.user?.email));
ok('详情含答题记录', Array.isArray(det.data.quiz) && det.data.quiz.length >= 1);

const hide = await admin('POST', '/user', { id: uid, action: 'hide' });
ok('隐藏用户', hide.status === 200 && (await admin('GET', `/user?id=${uid}`)).data.user.status === 'hidden');
await admin('POST', '/user', { id: uid, action: 'unhide' });
ok('恢复上架', (await admin('GET', `/user?id=${uid}`)).data.user.status === 'active');

await admin('POST', '/user', { id: uid, action: 'reject' });
ok('退回资料 → 隐藏', (await admin('GET', `/user?id=${uid}`)).data.user.status === 'hidden');
await admin('POST', '/user', { id: uid, action: 'unhide' });
await admin('POST', '/user', { id: uid, action: 'approve' });
const afterApprove = (await admin('GET', `/user?id=${uid}`)).data.user;
ok('通过审核 reviewed=1', afterApprove.reviewed === 1 && afterApprove.status === 'active');

console.log('== 举报');
// 举报人是另一个真实账号：contacts.js 有「不能举报自己」的拦截，
// 拿刚注册的这个账号举报它自己会被 400 挡掉（不是 bug，是被测的规则）。
// call() 会把 Set-Cookie 记到全局 cookie 里，所以这里先存旧的、注册完再取回来。
const victimCookie = cookie;
const reporterEmail = `rep-${stamp}@example.com`;
{
  // 站上开着「必须凭邀请码」，举报人也要一个码
  const inv2 = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: '后台举报测试-举报人' });
  const rc2 = await call('POST', '/api/auth/request-code', { email: reporterEmail }, { noCookie: true });
  const vc2 = await call('POST', '/api/auth/verify-code', {
    handle: 'r' + String(reporterEmail).replace(/[^A-Za-z0-9]/g, '').slice(0, 18),
    email: reporterEmail, code: rc2.data.devCode, invite: inv2.data.code,
  });
  ok('举报人账号注册成功', vc2.status === 200, JSON.stringify(vc2.data));
}
const reporterCookie = cookie;
cookie = victimCookie;
const rep = await call('POST', '/api/reports', { target_id: uid, reason: 'other', detail: '后台测试举报' }, { cookie: reporterCookie });
ok('用户可提交举报', rep.status === 200, JSON.stringify(rep.data));
const openReps = await admin('GET', '/reports?status=open');
const mine = (openReps.data.reports || []).find(r => r.target_id === uid && r.detail === '后台测试举报');
ok('举报出现在后台列表', !!mine, JSON.stringify(openReps.data).slice(0, 160));
if (mine) {
  await admin('POST', '/report', { id: mine.id, valid: true });
  const afterR = (await admin('GET', `/user?id=${uid}`)).data.user;
  ok('举报成立 → 联系方式自动隐藏', afterR.panic === 1);
  await admin('POST', '/user', { id: uid, action: 'show_contact' });
}
const repDone = await admin('GET', '/reports?status=upheld');
ok('举报状态变为已成立', (repDone.data.reports || []).some(r => r.id === mine?.id));

await admin('POST', '/user', { id: uid, action: 'ban' });
ok('封禁', (await admin('GET', `/user?id=${uid}`)).data.user.status === 'banned');
const meAfterBan = await call('GET', '/api/me');
ok('封禁后旧会话立即失效', meAfterBan.status === 401, JSON.stringify(meAfterBan.data));
await admin('POST', '/user', { id: uid, action: 'unban' });
ok('解封 → 待重新审核', (await admin('GET', `/user?id=${uid}`)).data.user.status === 'hidden');

await admin('POST', '/user', { id: uid, action: 'hide_contact' });
ok('隐藏联系方式', (await admin('GET', `/user?id=${uid}`)).data.user.panic === 1);
await admin('POST', '/user', { id: uid, action: 'show_contact' });
ok('恢复联系方式', (await admin('GET', `/user?id=${uid}`)).data.user.panic === 0);

const bad = await admin('POST', '/user', { id: 'nope', action: 'ban' });
ok('不存在的用户返回 404', bad.status === 404);

console.log('== 站点设置');
const cfg0 = (await admin('GET', '/config')).data.config;
const closed = await admin('POST', '/config', { notice: '接口测试公告：周六维护', registration_open: false });
ok('保存设置', closed.status === 200 && closed.data.config.notice.includes('周六维护'));
const pub = await call('GET', '/api/config', null, { noCookie: true });
ok('前台读到公告与关站状态', pub.data.notice.includes('周六维护') && pub.data.registrationOpen === false, JSON.stringify(pub.data));
const blocked = await call('POST', '/api/auth/request-code', { email: `blocked-${stamp}@example.com` }, { noCookie: true });
ok('关站时新邮箱不能注册', blocked.status === 403, JSON.stringify(blocked.data));
await admin('POST', '/config', { registration_open: true, invite_required: false });
const noinvEmail = `noinv-${stamp}@example.com`;
const noInvite = await call('POST', '/api/auth/request-code', { email: noinvEmail }, { noCookie: true });
const noInvite2 = await call('POST', '/api/auth/verify-code', { handle: ('u' + noinvEmail.replace(/[^A-Za-z0-9]/g, '')).slice(0, 18), email: noinvEmail, code: noInvite.data?.devCode }, { noCookie: true });
ok('关掉邀请码要求后可免码注册', noInvite2.status === 200, JSON.stringify(noInvite2.data));
await admin('POST', '/config', { notice: '', invite_required: true });
const cfg1 = (await admin('GET', '/config')).data.config;
ok('设置已还原', cfg1.notice === '' && cfg1.registration_open === '1' && cfg1.invite_required === '1', JSON.stringify(cfg1));

console.log('== 日志与邀请码明细');
const audit = await admin('GET', '/audit?page=1');
ok('日志有记录且带中文动作', audit.status === 200 && audit.data.items.length > 0 && audit.data.items[0].text, JSON.stringify(audit.data.items?.[0]));
ok('日志记录了改设置', audit.data.items.some(i => i.action === 'site_config'));
ok('日志记录了封禁', audit.data.items.some(i => i.action === 'admin_ban'));
const uses = await admin('GET', `/invites/uses?code=${invite}`);
ok('邀请码使用明细', uses.status === 200 && uses.data.uses.some(u => u.email === email), JSON.stringify(uses.data).slice(0, 200));

console.log('== 清理');
const noInviteUid = (await admin('GET', `/users?q=noinv-${stamp}`)).data.users[0]?.id;
const noInviteEmail = `noinv-${stamp}@example.com`;
const noInviteUid2 = noInviteUid || (await admin('GET', `/users?q=${encodeURIComponent(noInviteEmail)}`)).data.users[0]?.id;
for (const id of [uid, noInviteUid2].filter(Boolean)) await admin('POST', '/user', { id, action: 'delete' });
ok('测试账号已标记删除', (await admin('GET', `/user?id=${uid}`)).data.user.status === 'deleted');
await admin('POST', '/invites/disable', { code: invite });

dropAdmin('uitest');
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
