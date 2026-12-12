import { now, uid, sha256, json, err, getCookie, audit } from './lib.js';
import { ADMIN_LEVELS, USER_LEVEL, isAdminLevel, roleOf, capsOf, can, canManageAdmin, PERM_MSG } from './perms.js';

// 后台账号独立于站内用户：密码存 admins 表（PBKDF2-SHA256，10 万次迭代），
// cookie 用 asid，和前台 sid 互不影响。表里没账号时 /admin/login 建第一个管理员。
export const ADMIN_COOKIE = 'asid';
const SHORT_TTL = 12 * 3600;      // 默认 12 小时
const LONG_TTL = 7 * 86400;       // 勾「记住我」7 天
const PASS_ITER = 100000;
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{2,31}$/;
const enc = new TextEncoder();

/* ---------------- 密码 ---------------- */

function b64encode(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function b64decode(str) {
  const s = atob(String(str || ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(String(password), salt, PASS_ITER);
  return `pbkdf2$${PASS_ITER}$${b64encode(salt)}$${b64encode(hash)}`;
}

export async function verifyPassword(stored, password) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]) || 0;
  if (iterations < 1000 || iterations > 200000) return false;
  let salt, want;
  try { salt = b64decode(parts[2]); want = b64decode(parts[3]); } catch { return false; }
  if (!salt.length || !want.length) return false;
  const got = await derive(String(password), salt, iterations);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

export function passwordProblem(password, username = '') {
  const s = String(password || '');
  if (s.length < 10) return '密码至少 10 位';
  if (s.length > 200) return '密码太长了，200 位以内';
  if (username && s.toLowerCase() === String(username).toLowerCase()) return '密码不能和用户名一样';
  return '';
}

/* ---------------- 小工具 ---------------- */

const ipHashOf = (req, env) =>
  sha256((req.headers.get('cf-connecting-ip') || 'local') + '|' + (env.OTP_SALT || 'admin-salt'));

function sessionCookie(token, ttl) {
  return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ttl}`;
}
function clearCookie() {
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

async function adminCount(env) {
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM admins').first('n');
  return Number(n) || 0;
}

/* ---------------- 会话 ---------------- */

export async function adminFromRequest(req, env) {
  const token = getCookie(req, ADMIN_COOKIE);
  if (!token) return null;
  const h = await sha256(token);
  const t = now();
  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.expires_at, s.last_seen_at, a.id, a.username, a.disabled, a.level
       FROM admin_sessions s JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = ?`).bind(h).first();
  if (!row || row.disabled) return null;
  if (row.expires_at < t) {
    await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(h).run();
    return null;
  }
  if (!row.last_seen_at || t - row.last_seen_at > 3600) {
    await env.DB.prepare('UPDATE admin_sessions SET last_seen_at = ? WHERE token_hash = ?').bind(t, h).run();
  }
  // level 兜底：迁移漏跑时行里没有这一列，当最低档处理而不是当成 undefined
  const level = isAdminLevel(row.level) ? Number(row.level) : 3;
  return { id: row.id, username: row.username, level, role: roleOf(level), caps: capsOf(level), token_hash: h };
}

async function issueSession(env, req, admin, remember) {
  const token = uid() + uid();
  const t = now();
  const ttl = remember ? LONG_TTL : SHORT_TTL;
  const ipHash = await ipHashOf(req, env);
  await env.DB.prepare(
    'INSERT INTO admin_sessions (token_hash, admin_id, expires_at, created_at, last_seen_at, ip_hash) VALUES (?,?,?,?,?,?)')
    .bind(await sha256(token), admin.id, t + ttl, t, t, ipHash).run();
  return json({ ok: true, admin: { username: admin.username } }, 200, { 'set-cookie': sessionCookie(token, ttl) });
}
/* ---------------- 接口 ---------------- */

// 不需要登录就能调：me / login / setup / logout（logout 只是删 cookie 对应的会话）
export async function adminAuthApi(req, env, url) {
  const path = url.pathname.replace(/^\/admin\/api\/auth/, '');
  const t = now();

  const origin = req.headers.get('origin');
  if (req.method !== 'GET' && origin && origin !== url.origin) return err('bad origin', 403);

  if (req.method === 'GET' && path === '/me') {
    const admin = await adminFromRequest(req, env).catch(() => null);
    let needsSetup = false;
    try { needsSetup = (await adminCount(env)) === 0; } catch { needsSetup = true; }
    return json({
      admin: admin ? {
        username: admin.username,
        level: admin.level,
        role: admin.role.role,
        roleName: admin.role.name,
        caps: admin.caps,
      } : null,
      needsSetup,
      setupTokenRequired: !!env.ADMIN_SETUP_TOKEN,
    });
  }

  if (req.method === 'POST' && path === '/setup') {
    const b = await req.json().catch(() => ({}));
    let count = 0;
    try { count = await adminCount(env); } catch { return err('后台数据库还没初始化，先跑 migrations/020_admin_auth.sql', 500); }
    if (count > 0) return err('管理员已经初始化过了，请直接登录', 403);
    if (env.ADMIN_SETUP_TOKEN && String(b.token || '') !== env.ADMIN_SETUP_TOKEN) {
      return err('初始化口令不对', 403);
    }
    const username = String(b.username || '').trim();
    if (!USERNAME_RE.test(username)) return err('用户名 3–32 位，字母开头，只能字母、数字、下划线、点、横线');
    const problem = passwordProblem(b.password, username);
    if (problem) return err(problem);
    if (String(b.password) !== String(b.confirm || b.password)) return err('两次输入的密码不一样');

    const id = uid();
    const passHash = await hashPassword(String(b.password));
    // 第一个账号固定是 rootadmin(0)——否则没人有 admin.manage，后台就锁死了。
    // 条件插入，并发时只有第一个能成功
    const ins = await env.DB.prepare(
      'INSERT INTO admins (id, username, pass_hash, disabled, level, created_at) SELECT ?,?,?,0,0,? WHERE (SELECT COUNT(*) FROM admins) = 0')
      .bind(id, username, passHash, t).run();
    if (!ins.meta.changes) return err('管理员已经初始化过了，请直接登录', 403);
    await audit(env, 'admin:' + username, 'admin_setup', 'rootadmin');
    return issueSession(env, req, { id, username }, false);
  }

  if (req.method === 'POST' && path === '/login') {
    const b = await req.json().catch(() => ({}));
    const username = String(b.username || '').trim();
    const password = String(b.password || '');
    if (!username || !password) return err('请输入用户名和密码');

    let row = null;
    try {
      row = await env.DB.prepare('SELECT id, username, pass_hash, disabled, level FROM admins WHERE username = ?')
        .bind(username).first();
    } catch {
      return err('后台数据库还没初始化，先跑 migrations/020_admin_auth.sql', 500);
    }

    const ipHash = await ipHashOf(req, env);
    try {
      await env.DB.prepare('DELETE FROM admin_login_attempts WHERE created_at < ?').bind(t - 86400).run();
      const since = t - 900;
      const badIp = await env.DB.prepare("SELECT COUNT(*) n FROM admin_login_attempts WHERE ok = 0 AND created_at > ? AND ip_hash = ?")
        .bind(since, ipHash).first('n');
      const badUser = await env.DB.prepare("SELECT COUNT(*) n FROM admin_login_attempts WHERE ok = 0 AND created_at > ? AND username = ?")
        .bind(since, username).first('n');
      if ((badIp || 0) >= 10 || (badUser || 0) >= 8) {
        return err('试错次数太多，等 15 分钟再试', 429);
      }
    } catch {}

    // 账号不存在也跑一遍同样代价的哈希，别让人靠响应时间猜用户名。
    let ok = false;
    if (row && !row.disabled) ok = await verifyPassword(row.pass_hash, password);
    else await derive(password, new Uint8Array(16), PASS_ITER);

    const record = async (success) => {
      try {
        await env.DB.prepare('INSERT INTO admin_login_attempts (id, ip_hash, username, ok, created_at) VALUES (?,?,?,?,?)')
          .bind(uid(), ipHash, username, success ? 1 : 0, t).run();
      } catch {}
    };

    if (!ok) {
      await record(false);
      await audit(env, 'admin:' + username, 'admin_login_fail', null).catch(() => {});
      return err('用户名或密码不对', 401);
    }

    await record(true);
    await env.DB.batch([
      env.DB.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?').bind(t, row.id),
      env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND expires_at < ?').bind(row.id, t),
    ]);
    await audit(env, 'admin:' + row.username, 'admin_login', roleOf(row.level).role);
    return issueSession(env, req, row, b.remember === true);
  }

  if (req.method === 'POST' && path === '/logout') {
    const token = getCookie(req, ADMIN_COOKIE);
    if (token) {
      const h = await sha256(token);
      await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(h).run().catch(() => {});
    }
    return json({ ok: true }, 200, { 'set-cookie': clearCookie() });
  }

  // 下面这些要已登录
  const admin = await adminFromRequest(req, env).catch(() => null);
  if (!admin) return err('需要管理员登录', 401);

  if (req.method === 'POST' && path === '/password') {
    const b = await req.json().catch(() => ({}));
    const cur = await env.DB.prepare('SELECT pass_hash FROM admins WHERE id = ?').bind(admin.id).first();
    if (!cur || !(await verifyPassword(cur.pass_hash, String(b.old || '')))) return err('现在的密码不对', 403);
    const problem = passwordProblem(b.new, admin.username);
    if (problem) return err(problem);
    if (String(b.new) !== String(b.confirm || b.new)) return err('两次输入的新密码不一样');
    if (String(b.new) === String(b.old)) return err('新密码要和旧密码不一样');
    const passHash = await hashPassword(String(b.new));
    await env.DB.batch([
      env.DB.prepare('UPDATE admins SET pass_hash = ? WHERE id = ?').bind(passHash, admin.id),
      // 改密后踢掉其它设备的后台会话，只留当前这条
      env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND token_hash <> ?').bind(admin.id, admin.token_hash),
    ]);
    await audit(env, 'admin:' + admin.username, 'admin_change_password', null);
    return json({ ok: true });
  }

  if (req.method === 'POST' && path === '/logout-all') {
    const r = await env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND token_hash <> ?')
      .bind(admin.id, admin.token_hash).run();
    await audit(env, 'admin:' + admin.username, 'admin_logout_all', null);
    return json({ ok: true, removed: r.meta.changes || 0 });
  }

  return err('not found', 404);
}

/* ---------------- 管理员账号管理（在 admin.js 里接） ---------------- */

export function validAdminUsername(username) {
  return USERNAME_RE.test(String(username || ''));
}

export async function listAdmins(env) {
  const rows = await env.DB.prepare(
    'SELECT id, username, disabled, level, created_at, last_login_at FROM admins ORDER BY level, created_at').all();
  return rows.results.map(a => {
    const level = isAdminLevel(a.level) ? Number(a.level) : 3;
    const r = roleOf(level);
    return { ...a, level, role: r.role, roleName: r.name, note: r.note };
  });
}

// actor 现在要带 level 了，所以传的是 adminFromRequest 返回的对象；
// 也必须接受一个裸数字（Access 头 / dev 测试头没有 admins 行，admin.js 传的是 level 本身）。
// 以前这里对非对象一律返回 3，结果 dev 测试头的 0(root) 被当成审核员，
// 连「测着用脚本建个后台账号」都 403 —— admin-auth.mjs 一直没跑过这条分支才没暴露。
function actorLevel(actor) {
  if (actor && typeof actor === 'object') return isAdminLevel(actor.level) ? Number(actor.level) : 3;
  if (typeof actor === 'number' && isAdminLevel(actor)) return Number(actor);
  return 3;
}
function actorName(actor) {
  if (actor && typeof actor === 'object') return 'admin:' + actor.username;
  const s = String(actor || '');
  if (/^\d+$/.test(s)) return 'dev@local';          // 裸等级 = Access / dev 通道
  return s.startsWith('admin:') ? s : 'admin:' + s;
}

export async function createAdmin(req, env, actor) {
  // 建号属于 admin.manage：只有 root(0) / superadmin(1)，admin(2) 和 review(3) 都不行。
  if (!can(actorLevel(actor), 'admin.manage')) return err(PERM_MSG.needAdminManage, 403);

  const b = await req.json().catch(() => ({}));
  const username = String(b.username || '').trim();
  if (!USERNAME_RE.test(username)) return err('用户名 3–32 位，字母开头，只能字母、数字、下划线、点、横线');
  const problem = passwordProblem(b.password, username);
  if (problem) return err(problem);
  if (String(b.password) !== String(b.confirm || b.password)) return err('两次输入的密码不一样');

  // 新账号等级：由创建者指定，但只能给「比自己低」的档位。
  // 不指定时给最低档 3（审核员）——授予权限要显式，别默认给高的。
  const want = b.level === undefined || b.level === '' ? 3 : Number(b.level);
  if (!isAdminLevel(want)) return err('等级只能是 ' + ADMIN_LEVELS.join(' / '));
  if (want <= actorLevel(actor)) return err('只能创建等级比自己低的账号', 403);

  const exists = await env.DB.prepare('SELECT 1 x FROM admins WHERE username = ?').bind(username).first();
  if (exists) return err('这个用户名已经有了', 400);
  const id = uid();
  await env.DB.prepare('INSERT INTO admins (id, username, pass_hash, disabled, level, created_at) VALUES (?,?,?,0,?,?)')
    .bind(id, username, await hashPassword(String(b.password)), want, now()).run();
  await audit(env, actorName(actor), 'admin_create', `${username} (${roleOf(want).role})`);
  return json({ ok: true, id, username, level: want, roleName: roleOf(want).name });
}

// 改等级：root 能改任何人（包括其它 root），superadmin 只能改比自己低的。
export async function setAdminLevel(req, env, actor) {
  if (!can(actorLevel(actor), 'admin.manage')) return err(PERM_MSG.needAdminManage, 403);

  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const want = Number(b.level);
  if (!isAdminLevel(want)) return err('等级只能是 ' + ADMIN_LEVELS.join(' / '));

  const row = await env.DB.prepare('SELECT id, username, level FROM admins WHERE id = ?').bind(id).first();
  if (!row) return err('这个管理员不存在', 404);

  const selfUsername = (actor && typeof actor === 'object') ? actor.username : '';
  if (row.username === selfUsername) return err(PERM_MSG.cantSelf, 400);

  const cur = isAdminLevel(row.level) ? Number(row.level) : 3;
  if (!canManageAdmin(actorLevel(actor), cur)) return err(PERM_MSG.needRoot, 403);
  if (!canManageAdmin(actorLevel(actor), want)) return err('不能把别人提升到和你同级或更高', 403);

  // 别把最后一个 root 降级，否则没人能再管账号
  if (cur === 0 && want !== 0) {
    const roots = await env.DB.prepare('SELECT COUNT(*) n FROM admins WHERE level = 0 AND disabled = 0').first('n');
    if (Number(roots) <= 1) return err(PERM_MSG.lastRoot, 400);
  }

  await env.DB.prepare('UPDATE admins SET level = ? WHERE id = ?').bind(want, id).run();
  // 改了等级就踢掉他的会话，避免旧会话里还揣着旧权限。
  await env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ?').bind(id).run();
  await audit(env, actorName(actor), 'admin_set_level', `${row.username} ${cur} -> ${want}`);
  return json({ ok: true, id, username: row.username, level: want, roleName: roleOf(want).name });
}

export async function deleteAdmin(req, env, actor, selfUsername) {
  if (!can(actorLevel(actor), 'admin.manage')) return err(PERM_MSG.needAdminManage, 403);

  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const row = await env.DB.prepare('SELECT id, username, level FROM admins WHERE id = ?').bind(id).first();
  if (!row) return err('这个管理员不存在', 404);
  if (row.username === selfUsername) return err('不能删掉自己正在用的账号', 400);
  if ((await adminCount(env)) <= 1) return err('至少要留一个管理员', 400);

  const cur = isAdminLevel(row.level) ? Number(row.level) : 3;
  if (!canManageAdmin(actorLevel(actor), cur)) return err(PERM_MSG.needRoot, 403);
  // 最后一个 root 不能删，否则后台再也没人能管账号
  if (cur === 0) {
    const roots = await env.DB.prepare('SELECT COUNT(*) n FROM admins WHERE level = 0 AND disabled = 0').first('n');
    if (Number(roots) <= 1) return err(PERM_MSG.lastRoot, 400);
  }

  await env.DB.batch([
    env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ?').bind(id),
    env.DB.prepare('DELETE FROM admins WHERE id = ?').bind(id),
  ]);
  await audit(env, actorName(actor), 'admin_delete', `${row.username} (${roleOf(cur).role})`);
  return json({ ok: true });
}
