import './dev-admin.mjs';
import { gateAnswers } from './im-session.mjs';
// 个人资料增强（性别/生日/HRT/推特/位置/头像/相册/可见性）接口测试
// 用法：node test/profile-rich.mjs（需本地 8787 的 wrangler dev，DEV_MODE=1）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { QUIZ } = await import('../src/quiz.js');
const byId = new Map(QUIZ.map(q => [q.id, q]));

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

async function call(method, path, body, cookie = '') {
  const r = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': IP,
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : '' };
}
const admin = (method, path, body) => call(method, '/admin/api' + path, body);

async function login(email) {
  const rc = await call('POST', '/api/auth/request-code', { email });
  const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: await invite() });
  return vc;
}
async function invite() {
  const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'profile-rich' });
  return inv.data.code;
}
async function gate(cookie) {
  const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
  // 正确答案：题库里的静态题从 src/quiz.js 拿；后台投稿的题只在库里，用 gateAnswers 反查
  const fromDb = gateAnswers(paper.data.questions || []);
  const right = {};
  for (const q of paper.data.questions) {
    const src = byId.get(q.id);
    right[q.id] = src ? src.opts[src.a] : (q.opts || [])[fromDb[q.id] ?? 0];
  }
  const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.data.paper }, cookie);
  return good.data.token;
}

const stamp = Date.now();

// 用户 A：资料主人
const emailA = `pfr-a-${stamp}@example.com`;
const a = await login(emailA);
ok('A 注册成功', a.status === 200 && a.cookie.startsWith('sid='), JSON.stringify(a.data));
const cookieA = a.cookie;
const meA = (await call('GET', '/api/me', undefined, cookieA)).data;
const idA = meA.id;
const tokenA = await gate(cookieA);
ok('A 通过准入测试', !!tokenA);

const base = {
  nickname: '资料测试A', city: '四川', contact_type: 'qq', contact_value: '10001', consent: true, gate: tokenA,
  region: '成都', district: '武侯', gender: 'mtf', gender_vis: 'public',
  birthday: '1998-03-15', birthday_vis: 'hidden',
  hrt_start: '2022-06', hrt_vis: 'public',
  twitter: 'test_a', twitter_vis: 'hidden',
  album_vis: 'hidden', bio: '喜欢读书和摄影。',
  intent: ['chat', 'meal'],
};

console.log('== 保存与回读');
let r = await call('PUT', '/api/me/profile', base, cookieA);
ok('保存完整资料', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
let me = (await call('GET', '/api/me', undefined, cookieA)).data;
ok('字段回读正确', me.gender === 'mtf' && me.birthday === '1998-03-15' && me.hrt_start === '2022-06'
  && me.twitter === 'test_a' && me.region === '成都' && me.district === '武侯' && me.album_vis === 'hidden',
  JSON.stringify(me).slice(0, 240));
ok('新保存的资料待审核', me.reviewed === false);
ok('/api/me 带头像/相册字段', 'avatar_url' in me && Array.isArray(me.album) && me.album.length === 0);

console.log('== 自定义联系方式');
r = await call('PUT', '/api/me/profile', { ...base, contacts: [
  { type: '小红书', value: 'trans_cn' },
  { type: 'Email', value: 'a@example.com' },
  { type: 'qq', value: '10001' },
] }, cookieA);
me = (await call('GET', '/api/me', undefined, cookieA)).data;
ok('联系方式类型可自定义', r.status === 200 && me.contacts.length === 3
  && me.contacts[0].type === '小红书' && me.contacts[0].value === 'trans_cn' && me.contacts[1].type === 'email',
  JSON.stringify(me.contacts));
// 上限：最多 10 种，超出的丢弃
const manyContacts = Array.from({ length: 12 }, (_, i) => ({ type: 'qq', value: String(20000 + i) }));
r = await call('PUT', '/api/me/profile', { ...base, contacts: manyContacts }, cookieA);
me = (await call('GET', '/api/me', undefined, cookieA)).data;
ok('联系方式最多存 10 种', r.status === 200 && me.contacts.length === 10 && me.contacts[9].value === '20009',
  JSON.stringify((me.contacts || []).map(c => c.value)));
r = await call('PUT', '/api/me/profile', { ...base, contacts: [{ type: '   ', value: 'y' }] }, cookieA);
me = (await call('GET', '/api/me', undefined, cookieA)).data;
ok('空类型退回「其他」', r.status === 200 && me.contacts[0].type === 'other', JSON.stringify(me.contacts));
r = await call('PUT', '/api/me/profile', { ...base, contacts: [{ type: '代购', value: 'x' }] }, cookieA);
ok('自定义类型含违禁词被拒绝', r.status === 400 && /禁止/.test(r.data.error || ''), JSON.stringify(r.data));
r = await call('PUT', '/api/me/profile', { ...base, contacts: [{ type: 'qq', value: '10001' }] }, cookieA);
ok('恢复常见联系方式', r.status === 200, JSON.stringify(r.data));

console.log('== 未登录视图（最少信息）');
let pub = await call('GET', `/api/u/${idA}/home`);
ok('匿名字段最小化', pub.status === 200 && pub.data.profile.bio === '' && pub.data.profile.gender === ''
  && pub.data.profile.hrt_start === '' && pub.data.profile.region === '' && pub.data.profile.album.length === 0,
  JSON.stringify(pub.data.profile));

console.log('== 头像');
r = await call('POST', '/api/me/avatar', { type: 'image/png', data: PNG }, cookieA);
ok('上传头像', r.status === 200 && /^\/api\/u\/[a-f0-9]{32}\/img\/[a-f0-9]{32}$/.test(r.data.url), JSON.stringify(r.data));
const avatarUrl = r.data.url;
const imgOwner = await fetch(BASE + avatarUrl, { headers: { cookie: cookieA } });
ok('本人能看头像', imgOwner.status === 200 && imgOwner.headers.get('content-type') === 'image/png');
const imgAnon = await fetch(BASE + avatarUrl);
ok('未登录看不到未过审头像', imgAnon.status === 404);

// 用户 B：路人
const emailB = `pfr-b-${stamp}@example.com`;
const b = await login(emailB);
const cookieB = b.cookie;
ok('B 注册成功', b.status === 200 && cookieB.startsWith('sid='));

let profB = (await call('GET', `/api/u/${idA}/home`, undefined, cookieB)).data.profile;
ok('B 看到昵称/城市/市', profB.nickname === '资料测试A' && profB.city === '四川' && profB.region === '成都', JSON.stringify(profB));
ok('资料未过审：B 看不到简介和性别', profB.bio === '' && profB.gender === '' && profB.hrt_start === '');

// 审核通过
await admin('POST', '/user', { id: idA, action: 'approve' });
profB = (await call('GET', `/api/u/${idA}/home`, undefined, cookieB)).data.profile;
ok('过审后 B 看到简介/性别/HRT', profB.bio.includes('读书') && profB.gender === 'MTF' && profB.hrt_start === '2022-06', JSON.stringify(profB));
ok('隐藏字段（生日/推特/相册）B 看不到', profB.birthday === '' && profB.twitter === '' && profB.album.length === 0,
  JSON.stringify({ bd: profB.birthday, tw: profB.twitter, alb: profB.album.length }));
ok('B 看到意图标签', (profB.intents || []).includes('聊天'), JSON.stringify(profB.intents));
const imgB = await fetch(BASE + avatarUrl, { headers: { cookie: cookieB } });
ok('过审后 B 能看头像', imgB.status === 200);

// 本人能看到隐藏字段原值
const own = (await call('GET', `/api/u/${idA}/home`, undefined, cookieA)).data.profile;
ok('本人看到隐藏字段原值', own.birthday_raw === '1998-03-15' && own.twitter_raw === 'test_a'
  && own.birthday_vis === 'hidden' && own.twitter_vis === 'hidden', JSON.stringify(own).slice(0, 200));

console.log('== 相册');
const albumIds = [];
for (let i = 0; i < 9; i++) {
  const ar = await call('POST', '/api/me/album/img', { type: 'image/png', data: PNG }, cookieA);
  if (ar.status === 200) albumIds.push(ar.data.id);
}
ok('上传 9 张相册', albumIds.length === 9);
const tenth = await call('POST', '/api/me/album/img', { type: 'image/png', data: PNG }, cookieA);
ok('第 10 张被拒绝', tenth.status === 400 && /9/.test(tenth.data.error), JSON.stringify(tenth.data));
const ownAlb = (await call('GET', '/api/me', undefined, cookieA)).data.album;
ok('/api/me 里有 9 张相册', Array.isArray(ownAlb) && ownAlb.length === 9);
const hiddenImgB = await fetch(BASE + `/api/u/${idA}/img/${albumIds[0]}`, { headers: { cookie: cookieB } });
ok('相册隐藏时 B 取不到图', hiddenImgB.status === 404);

// 公开相册 + 公开生日/推特需要重新审核
await admin('POST', '/user', { id: idA, action: 'approve' });
r = await call('PUT', '/api/me/profile', { ...base, album_vis: 'public', birthday_vis: 'public', twitter_vis: 'public' }, cookieA);
ok('改可见性保存成功', r.status === 200 && r.data.reviewed === false, JSON.stringify(r.data));
const beforeApprove = await fetch(BASE + `/api/u/${idA}/img/${albumIds[0]}`, { headers: { cookie: cookieB } });
ok('重新审核期间相册图不公开', beforeApprove.status === 404);
await admin('POST', '/user', { id: idA, action: 'approve' });
const afterApprove = await fetch(BASE + `/api/u/${idA}/img/${albumIds[0]}`, { headers: { cookie: cookieB } });
ok('过审后相册图公开', afterApprove.status === 200);
profB = (await call('GET', `/api/u/${idA}/home`, undefined, cookieB)).data.profile;
ok('过审后 B 看到生日/推特/9 张相册', profB.birthday === '1998-03-15' && profB.twitter === 'test_a' && profB.album.length === 9,
  JSON.stringify({ bd: profB.birthday, tw: profB.twitter, alb: profB.album.length }));

// 删一张
r = await call('DELETE', `/api/me/album/img/${albumIds[0]}`, undefined, cookieA);
ok('删除一张相册', r.status === 200);
const left = (await call('GET', '/api/me', undefined, cookieA)).data.album.length;
ok('相册剩 8 张', left === 8, 'left=' + left);
const goneImg = await fetch(BASE + `/api/u/${idA}/img/${albumIds[0]}`, { headers: { cookie: cookieA } });
ok('删掉的图取不到', goneImg.status === 404);

console.log('== 校验');
const cases = [
  ['性别非法', { ...base, gender: 'xx' }, /性别/],
  ['生日非法日期', { ...base, birthday: '1998-02-30' }, /出生日期/],
  ['生日未来', { ...base, birthday: '2099-01-01' }, /出生日期/],
  ['HRT 格式错', { ...base, hrt_start: '2022-6' }, /HRT/],
  ['推特含 @ 之外字符', { ...base, twitter: 'a b' }, /推特/],
  ['可见性参数错', { ...base, gender_vis: 'everyone' }, /可见性/],
  ['简介含违禁词', { ...base, bio: '需要代购激素的找我' }, /禁止/],
];
for (const [name, body, re] of cases) {
  const x = await call('PUT', '/api/me/profile', body, cookieA);
  ok(name + ' 被拒绝', x.status === 400 && re.test(x.data.error || ''), JSON.stringify(x.data));
}
let bad = await call('POST', '/api/me/avatar', { type: 'image/svg+xml', data: PNG }, cookieA);
ok('头像类型限制', bad.status === 400 && /png/.test(bad.data.error), JSON.stringify(bad.data));
bad = await call('POST', '/api/me/album/img', { type: 'image/png', data: 'aGVsbG8=' }, cookieA);
ok('假图片被拒绝', bad.status === 400 && /有效/.test(bad.data.error), JSON.stringify(bad.data));

console.log('== 名录与改资料重审');
const listB = (await call('GET', '/api/profiles?page=1', undefined, cookieB)).data;
const rowA = (listB.list || []).find(x => x.id === idA);
ok('名录带头像和性别', !!rowA && rowA.gender === 'MTF' && !!rowA.avatar, JSON.stringify(rowA || {}));
r = await call('PUT', '/api/me/profile', { ...base, album_vis: 'public', birthday_vis: 'public', twitter_vis: 'public', bio: '改一句简介。' }, cookieA);
ok('改简介 → 重新审核', r.status === 200 && r.data.reviewed === false);
const listAfter = (await call('GET', '/api/profiles?page=1', undefined, cookieB)).data;
ok('重审期间从名录消失', !(listAfter.list || []).some(x => x.id === idA));

console.log('== 删号清理');
const del = await call('DELETE', '/api/me', undefined, cookieA);
ok('删除账号', del.status === 200);
const afterDel = await call('GET', `/api/u/${idA}/home`);
ok('删号后主页 404', afterDel.status === 404);
const afterDelImg = await fetch(BASE + avatarUrl);
ok('删号后头像 404', afterDelImg.status === 404);

// 清理 B
await call('DELETE', '/api/me', undefined, cookieB);
await admin('POST', '/user', { id: idA, action: 'delete' }).catch(() => {});

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

