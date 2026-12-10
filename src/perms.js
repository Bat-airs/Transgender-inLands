// 后台权限分级：等级 + 能力表。
//
// 一张图说清楚（数字越小权限越大）：
//
//   level 0  rootadmin   超级管理员   全部能力，含账号管理
//   level 1  superadmin  高级管理员   除「动 root 账号」外全部能力
//   level 2  admin       管理员       业务能力全集，**不能**管账号
//   level 3  review      审核员       和 admin 完全同级（能力表里两项一致）
//   level 10 user        普通用户     站内用户，不在 admins 表里
//
// 为什么 2 和 3 能力一样：需求原话是「review 权限为 3（和 admin 同级）」。
// 所以这里把两档写成同一组能力；哪天要让风纪只能审内容、碰不到站点设置，
// 把 CAPS 里对应那几行的 [0,1,2,3] 改成 [0,1,2] 就行。
//
// 为什么能力按「等级」查而不是按「角色名」查：角色名只是显示用的，
// 数据库里只存 level 一个数字，改名字不会把权限改掉。

// admins.level 的合法取值（10 是站内用户，不能写进 admins 表）
export const ADMIN_LEVELS = [0, 1, 2, 3];
export const USER_LEVEL = 10;

// 等级 → 角色名。role 是给代码和 API 用的稳定标识，name 是给人看的。
export const ROLES = [
  { level: 0, role: 'rootadmin', name: '超级管理员', note: '岛主，全部权限' },
  { level: 1, role: 'superadmin', name: '高级管理员', note: '能管 admin / review 账号' },
  { level: 2, role: 'admin', name: '管理员', note: '日常运营全部权限，不能管账号' },
  { level: 3, role: 'review', name: '审核员', note: '和 admin 同级' },
  { level: USER_LEVEL, role: 'user', name: '普通用户', note: '站内用户，进不了后台' },
];

const BY_LEVEL = new Map(ROLES.map(r => [r.level, r]));

export function isAdminLevel(n) {
  const v = Number(n);
  return Number.isInteger(v) && ADMIN_LEVELS.includes(v);
}

// 未知等级一律当最低档 3 处理（宁可少给权限，不要因为脏数据多给）。
export function roleOf(level) {
  let v = Number(level);
  if (!Number.isInteger(v)) v = 3;
  return BY_LEVEL.get(v) || { level: v, role: 'custom', name: '等级 ' + v, note: '' };
}

export function roleName(level) { return roleOf(level).name; }

/* ---------------- 能力表 ---------------- */

// 每个能力给一份「哪些等级有」的名单。
// admin(2) 和 review(3) 每一项都写在一起 —— 这就是「同级」的实现，也是唯一需要改的地方。
export const CAPS = {
  // 进后台、读后台接口
  'admin.access': [0, 1, 2, 3],
  // 审核中心：资料 / 题目 / 分诊 / 举报
  'review.use': [0, 1, 2, 3],
  // 内容：主页配置、广场帖子、紧急求助、纪念墙、用户主页巡查
  'content.manage': [0, 1, 2, 3],
  // 用户与秩序：用户、工单、影子封禁、信誉分
  'user.manage': [0, 1, 2, 3],
  // 运营：题库、邀请码
  'ops.manage': [0, 1, 2, 3],
  // 系统：站点设置、主页 HTML、日志
  'system.manage': [0, 1, 2, 3],
  // 账号管理：建号、删号、改等级。只有 root 和 superadmin。
  'admin.manage': [0, 1],
  // 动 root 账号（改等级 / 删除）。只有 root，且不能动最后一个 root。
  'admin.manage.root': [0],
};

export const ALL_CAPS = Object.keys(CAPS);

export function can(level, cap) {
  const list = CAPS[cap];
  if (!list) return false;
  return list.includes(Number(level));
}

export function capsOf(level) {
  return ALL_CAPS.filter(c => can(level, c));
}

// 能否管理某个账号（改等级 / 删除）。
// 规则：① 自己得先有 admin.manage；② 只能动「等级比自己低」的账号（数字更大）；
// ③ root 例外，可以动其它 root；④ 谁都不能动自己（防自锁）。
export function canManageAdmin(actorLevel, targetLevel) {
  const a = Number(actorLevel), t = Number(targetLevel);
  if (!can(a, 'admin.manage')) return false;
  if (!can(a, 'admin.manage.root') && t === 0) return false;
  if (a === t) return can(a, 'admin.manage.root');   // 只有 root 之间可以互相动
  return a < t;
}

// 错误文案一起放这里，后端和测试引用同一份，免得两边写得不一样。
export const PERM_MSG = {
  needAdminManage: '只有超级管理员 / 高级管理员能管理后台账号',
  needRoot: '只有超级管理员（rootadmin）能操作这个账号',
  cantSelf: '不能改自己的等级，也不能删掉自己正在用的账号',
  lastRoot: '至少要留一个超级管理员（rootadmin）',
};
