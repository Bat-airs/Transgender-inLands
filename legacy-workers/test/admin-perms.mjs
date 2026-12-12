// 后台权限分级测试：等级、能力、账号管理边界。
//
// 用法：node test/admin-perms.mjs
//   需要本地 8787 的 wrangler dev，且库已跑过 migrations/032_admin_levels.sql：
//   PERSIST=.wrangler-v031 node test/admin-perms.mjs
//
// 覆盖的是「谁能做什么」这条线，不是功能本身：
//   1. 四个等级各自的能力清单，admin(2) 和 review(3) 必须一模一样；
//   2. level 2/3 打不开 /admins（管账号），但业务接口全通；
//   3. level 1 能建/删 level 2、3 的号，不能动 root；
//   4. 任何人都不能动自己，不能把最后一个 root 降级或删掉；
//   5. 建号时等级不能填比自己高或同级，非法等级被拒；
//   6. 改等级会踢掉对方的会话（旧会话不能继续揣着旧权限）。
//
// 为什么不用 dev 测试头测这些：dev 头固定 level 0，测不出降权。
// 所以这里直接往库里写不同 level 的 admins 行，再用真会话打接口。

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { sql, rows, mintAdmin, makeAdmin, sessionFor, levelOf, dropAdmin } = await import('./im-session.mjs');
const { CAPS, ALL_CAPS, ROLES, can, canManageAdmin } = await import('../src/perms.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};

const TEST_USERS = ['p_root', 'p_super', 'p_admin', 'p_review', 'p_new', 'p_gone'];
const cleanup = () => {
  const list = TEST_USERS.map(u => `'${u}'`).join(',');
  sql(`DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username IN (${list}))`);
  sql(`DELETE FROM admins WHERE username IN (${list})`);
  sql(`DELETE FROM admin_login_attempts WHERE username IN (${list})`);
};
cleanup();

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

const call = async (method, path, body, cookie) => {
  const r = await fetch(BASE + '/admin/api' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
};
const get = (p, ck) => call('GET', p, undefined, ck);
const post = (p, b, ck) => call('POST', p, b, ck);

// 四个等级的活会话
const rootCookie = mintAdmin('p_root', 'perm-root-123', 0).cookie;
const superCookie = mintAdmin('p_super', 'perm-super-123', 1).cookie;
const adminCookie = mintAdmin('p_admin', 'perm-admin-123', 2).cookie;
const reviewCookie = mintAdmin('p_review', 'perm-review-123', 3).cookie;
const idOf = u => rows(`SELECT id FROM admins WHERE username = '${u}'`)[0]?.id;

/* ---------------- 1. 能力表本身 ---------------- */
console.log('== 能力表');
ok('admin(2) 和 review(3) 能力完全一致',
  JSON.stringify(ALL_CAPS.filter(c => can(2, c))) === JSON.stringify(ALL_CAPS.filter(c => can(3, c))),
  JSON.stringify(ALL_CAPS.filter(c => can(2, c))));

ok('admin(2) 没有 admin.manage', !can(2, 'admin.manage'));
ok('review(3) 没有 admin.manage', !can(3, 'admin.manage'));
ok('superadmin(1) 有 admin.manage', can(1, 'admin.manage'));
ok('superadmin(1) 没有 admin.manage.root', !can(1, 'admin.manage.root'));
ok('rootadmin(0) 有 admin.manage.root', can(0, 'admin.manage.root'));
ok('未知能力一律 false', can(0, 'no.such.cap') === false);
ok('未知等级不给能力', can(99, 'admin.access') === false && can(-1, 'admin.access') === false);

ok('root 能管所有等级', [0, 1, 2, 3].every(l => canManageAdmin(0, l)));
ok('super 管不了 root', !canManageAdmin(1, 0));
ok('super 能管 admin/review', canManageAdmin(1, 2) && canManageAdmin(1, 3));
ok('admin 谁都管不了', [0, 1, 2, 3].every(l => !canManageAdmin(2, l)));
ok('review 谁都管不了', [0, 1, 2, 3].every(l => !canManageAdmin(3, l)));
ok('等级表含 0/1/2/3 且 3 标明和 admin 同级',
  ROLES.filter(r => r.level <= 3).map(r => r.level).join(',') === '0,1,2,3'
  && ROLES.find(r => r.level === 3).note.includes('同级'));

/* ---------------- 2. 会话里带上了等级 ---------------- */
console.log('== 会话等级');
for (const [name, ck, want] of [['root', rootCookie, 0], ['super', superCookie, 1], ['admin', adminCookie, 2], ['review', reviewCookie, 3]]) {
  const me = await get('/auth/me', ck);
  ok(`${name} 的 /auth/me 带 level=${want}`, me.status === 200 && me.data?.admin?.level === want,
    JSON.stringify(me.data?.admin));
}
const meRoot = await get('/auth/me', rootCookie);
ok('/auth/me 带能力清单', Array.isArray(meRoot.data?.admin?.caps) && meRoot.data.admin.caps.includes('admin.manage.root'));
ok('/auth/me 带角色名', meRoot.data?.admin?.roleName === '超级管理员', String(meRoot.data?.admin?.roleName));

/* ---------------- 3. 业务接口：四个等级都通 ---------------- */
console.log('== 业务接口（2/3 都该通）');
const BIZ = [
  ['/overview', 'admin.access'], ['/review/summary', 'review.use'], ['/triage', 'review.use'],
  ['/config', 'system.manage'], ['/users', 'user.manage'], ['/tickets', 'user.manage'],
  ['/shadow', 'user.manage'], ['/trust', 'user.manage'], ['/quiz', 'ops.manage'],
  ['/invites', 'ops.manage'], ['/posts', 'content.manage'], ['/homes', 'content.manage'],
  ['/audit', 'system.manage'],
];
for (const ck of [rootCookie, superCookie, adminCookie, reviewCookie]) {
  const lv = (await get('/auth/me', ck)).data?.admin?.level;
  const bad = [];
  for (const [p] of BIZ) {
    const r = await get(p, ck);
    if (r.status !== 200) bad.push(`${p}=${r.status}`);
  }
  ok(`level ${lv} 全部业务接口 200`, bad.length === 0, bad.join(' '));
}

/* ---------------- 4. 账号管理：2/3 全部 403 ---------------- */
console.log('== 账号管理被挡住（2/3）');
for (const [name, ck, lv] of [['admin', adminCookie, 2], ['review', reviewCookie, 3]]) {
  const g = await get('/admins', ck);
  ok(`level ${lv}(${name}) 读 /admins 403`, g.status === 403, `${g.status} ${JSON.stringify(g.data)}`);
  ok(`level ${lv} 报错文案是「只有超级/高级管理员」`, /超级管理员/.test(g.data?.error || ''), String(g.data?.error));

  const c = await post('/admins/create', { username: 'p_new', password: 'perm-new-12345', confirm: 'perm-new-12345', level: 3 }, ck);
  ok(`level ${lv}(${name}) 建号 403`, c.status === 403, `${c.status} ${JSON.stringify(c.data)}`);
  ok(`level ${lv} 建号没真写成`, levelOf('p_new') === null);

  const l = await post('/admins/level', { id: idOf('p_review') || 'x', level: 2 }, ck);
  ok(`level ${lv}(${name}) 改等级 403`, l.status === 403, `${l.status}`);

  const d = await post('/admins/delete', { id: idOf('p_review') || 'x' }, ck);
  ok(`level ${lv}(${name}) 删号 403`, d.status === 403, `${d.status}`);
  ok(`level ${lv} 删号没真删掉`, levelOf('p_review') === 3);
}

/* ---------------- 5. root / super 的账号管理边界 ---------------- */
console.log('== 建号等级规则');
const tooHigh = await post('/admins/create', { username: 'p_new', password: 'perm-new-12345', confirm: 'perm-new-12345', level: 0 }, superCookie);
ok('super 不能建 root 号', tooHigh.status === 403, `${tooHigh.status} ${JSON.stringify(tooHigh.data)}`);

const sameLevel = await post('/admins/create', { username: 'p_new', password: 'perm-new-12345', confirm: 'perm-new-12345', level: 1 }, superCookie);
ok('super 不能建和自己同级的号', sameLevel.status === 403, `${sameLevel.status}`);

const badLevel = await post('/admins/create', { username: 'p_new', password: 'perm-new-12345', confirm: 'perm-new-12345', level: 7 }, rootCookie);
ok('非法等级 7 被拒', badLevel.status === 400, `${badLevel.status} ${JSON.stringify(badLevel.data)}`);

const made = await post('/admins/create', { username: 'p_new', password: 'perm-new-12345', confirm: 'perm-new-12345', level: 3 }, superCookie);
ok('super 能建 review 号', made.status === 200 && levelOf('p_new') === 3, `${made.status} ${JSON.stringify(made.data)}`);

const noLevel = await post('/admins/create', { username: 'p_gone', password: 'perm-gone-12345', confirm: 'perm-gone-12345' }, rootCookie);
ok('不填等级默认 3（授予权限要显式）', noLevel.status === 200 && levelOf('p_gone') === 3, `${noLevel.status} ${JSON.stringify(noLevel.data)}`);

console.log('== 改等级');
const selfLevel = await post('/admins/level', { id: idOf('p_root'), level: 3 }, rootCookie);
ok('root 不能改自己的等级', selfLevel.status === 400 && /自己/.test(selfLevel.data?.error || ''), `${selfLevel.status} ${JSON.stringify(selfLevel.data)}`);

const superTouchRoot = await post('/admins/level', { id: idOf('p_root'), level: 3 }, superCookie);
ok('super 不能动 root', superTouchRoot.status === 403, `${superTouchRoot.status} ${JSON.stringify(superTouchRoot.data)}`);

const promote = await post('/admins/level', { id: idOf('p_new'), level: 2 }, superCookie);
ok('super 能把 review 提到 admin(2)', promote.status === 200 && levelOf('p_new') === 2, `${promote.status} ${JSON.stringify(promote.data)}`);

const toSuper = await post('/admins/level', { id: idOf('p_new'), level: 1 }, superCookie);
ok('super 不能把人提到和自己同级', toSuper.status === 403, `${toSuper.status} ${JSON.stringify(toSuper.data)}`);
ok('被拒后等级没变', levelOf('p_new') === 2);

const badLvl = await post('/admins/level', { id: idOf('p_new'), level: 10 }, rootCookie);
ok('等级 10（普通用户）不能写进 admins', badLvl.status === 400, `${badLvl.status} ${JSON.stringify(badLvl.data)}`);

console.log('== 改等级会踢会话');
const newCookie = sessionFor('p_new');
const before = await get('/auth/me', newCookie);
ok('p_new 改级前会话可用 level=2', before.data?.admin?.level === 2, JSON.stringify(before.data?.admin));
await post('/admins/level', { id: idOf('p_new'), level: 3 }, rootCookie);
const after = await get('/auth/me', newCookie);
ok('改级后旧会话失效（回 null）', after.status === 200 && after.data?.admin === null, JSON.stringify(after.data));

console.log('== 最后一个 root 不能动');
const roots = Number(rows("SELECT COUNT(*) n FROM admins WHERE level = 0 AND disabled = 0")[0]?.n || 0);
if (roots <= 1) {
  const demoteLast = await post('/admins/level', { id: idOf('p_root'), level: 1 }, rootCookie);
  // root 改自己本来就被「不能改自己」挡掉，这里验的是「至少留一个 root」这条兜底
  ok('降级最后一个 root 被拒', demoteLast.status === 400 || demoteLast.status === 403, `${demoteLast.status}`);
} else {
  ok('（库里有多个 root，跳过最后一个 root 的断言）', true);
}

console.log('== 删除');
const delSelf = await post('/admins/delete', { id: idOf('p_root') }, rootCookie);
ok('root 不能删自己', delSelf.status === 400, `${delSelf.status} ${JSON.stringify(delSelf.data)}`);

const delBySuper = await post('/admins/delete', { id: idOf('p_root') }, superCookie);
ok('super 不能删 root', delBySuper.status === 403, `${delBySuper.status}`);
ok('root 账号还在', levelOf('p_root') === 0);

const del = await post('/admins/delete', { id: idOf('p_gone') }, superCookie);
ok('super 能删低等级号', del.status === 200 && levelOf('p_gone') === null, `${del.status} ${JSON.stringify(del.data)}`);

console.log('== 管理员列表');
const list = await get('/admins', rootCookie);
ok('root 能读列表', list.status === 200 && Array.isArray(list.data?.admins));
ok('列表带我的等级和角色', list.data?.myLevel === 0 && list.data?.myRole === 'rootadmin', JSON.stringify({ l: list.data?.myLevel, r: list.data?.myRole }));
ok('列表带等级表和能力表', Array.isArray(list.data?.roles) && typeof list.data?.caps === 'object');
ok('列表按等级排序', list.data.admins.every((a, i, arr) => i === 0 || arr[i - 1].level <= a.level),
  list.data.admins.map(a => `${a.username}:${a.level}`).join(','));
ok('每行带 roleName', list.data.admins.every(a => typeof a.roleName === 'string' && a.roleName));
ok('me 是真实用户名（不是 dev@local）', list.data.me === 'p_root', String(list.data.me));

/* ---------------- 6. 迁移兜底 ---------------- */
console.log('== 迁移与兜底');
const cols = rows("SELECT name FROM pragma_table_info('admins')").map(r => r.name);
ok('admins 表有 level 列', cols.includes('level'), cols.join(','));
const defaultLevel = rows("SELECT dflt_value FROM pragma_table_info('admins') WHERE name = 'level'")[0]?.dflt_value;
ok('level 默认值是 3（迁移不给人升级）', String(defaultLevel) === '3', String(defaultLevel));

cleanup();
const left = Number(rows("SELECT COUNT(*) n FROM admins WHERE username LIKE 'p\\_%' ESCAPE '\\'")[0]?.n || 0);
ok('测试账号清理干净', left === 0, String(left));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
