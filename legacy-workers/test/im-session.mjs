// 测试用：直接在本机 D1 里造一个登录会话（不消耗发码限流）
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';

const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';
// 测试可以指向独立持久化目录：PERSIST=.wrangler-chattest node test/xxx.mjs
const PERSIST = process.env.PERSIST ? ` --persist-to ${process.env.PERSIST}` : '';

// SQLITE_BUSY 重试。
// 背景：测试进程自己开 wrangler d1 execute 直接读写库文件，而 8787 的 dev server
// 同时握着同一个库。两边一撞，workerd 报 `database is locked: SQLITE_BUSY` 并整条退出。
// 这不是测试写错了，是「多进程共用同一个 sqlite」的固有现象，只能退避重试。
// 只在 BUSY 上重试；真语法错误立刻抛，别把「SQL 写错」拖成 6 秒才失败。
const BUSY = /SQLITE_BUSY|database is locked/i;
const sleepMs = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function runWrangler(cmd) {
  let lastErr;
  for (let i = 0; i < 8; i++) {
    try {
      return execSync(cmd, { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      const blob = String(e.stderr || '') + String(e.stdout || '') + String(e.message || '');
      lastErr = e;
      if (!BUSY.test(blob)) throw e;
      sleepMs(120 + i * 180);          // 120 → 1380ms，退避
    }
  }
  throw lastErr;
}

export const sql = q => runWrangler(`"${WRANGLER}" d1 execute transgender-inlands --local${PERSIST} --json --command "${q.replace(/"/g, '\\"')}"`);
export const rows = q => JSON.parse(sql(q))[0].results || [];

export function mint(email) {
  const u = rows(`SELECT id, status FROM users WHERE email = '${email}'`)[0];
  if (!u) throw new Error('没有这个账号：' + email);
  if (u.status !== 'active') sql(`UPDATE users SET status = 'active' WHERE id = '${u.id}'`);
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const h = crypto.createHash('sha256').update(token).digest('hex');
  const t = Math.floor(Date.now() / 1000);
  sql(`INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ('${h}','${u.id}',${t + 30 * 86400},${t},${t})`);
  return { uid: u.id, cookie: 'sid=' + token };
}

// 私信只对好友开放：测试里直接写好友关系，省掉申请/同意流程
export function befriend(a, b) {
  const t = Math.floor(Date.now() / 1000);
  sql(`INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) VALUES ('${a}','${b}',${t}),('${b}','${a}',${t})`);
}

// 直接给测试账号塞鱼板币（走 users.coins，和前台一致），足以覆盖建群扣费
export function setCoins(userId, n) {
  sql(`UPDATE users SET coins = ${Math.max(0, Math.trunc(Number(n) || 0))} WHERE id = '${userId}'`);
}

export function coinsOf(userId) {
  return Number(rows(`SELECT coins FROM users WHERE id = '${userId}'`)[0]?.coins) || 0;
}

// 准入卷的正确答案：静态题库（src/quiz.js）只覆盖内置 79 题，
// 后台投稿的题（id 形如 u-xxxx）只在库里，所以直接从 quiz_questions 的 opts/answer 反查。
// 返回 { [questionId]: 该题正确选项的下标 } —— 卷面选项已被打乱，按题干文字对回原下标。
export function gateAnswers(questions) {
  const ids = questions.map(q => String(q.id || '').replace(/'/g, "''")).filter(Boolean);
  if (!ids.length) return {};
  const inList = ids.map(id => `'${id}'`).join(',');
  const out = {};
  for (const row of rows(`SELECT id, opts, answer, a FROM quiz_questions WHERE id IN (${inList})`)) {
    let opts = [];
    try { opts = JSON.parse(row.opts || '[]'); } catch { opts = []; }
    let answer = [];
    try { answer = JSON.parse(row.answer || '[]'); } catch { answer = []; }
    if (!Array.isArray(answer) || !answer.length) answer = [row.a];
    const texts = new Set(answer.map(i => String(opts[Number(i)])));
    out[row.id] = texts;
  }
  // 卷面给了打乱后的 opts，按文字找到正确位置；找不到就退回 0（至少能提交，分数不保证）
  const res = {};
  for (const q of questions) {
    const want = out[q.id];
    const idx = (q.opts || []).findIndex(o => want && want.has(String(o)));
    res[q.id] = idx >= 0 ? idx : 0;
  }
  return res;
}

// 后台账号：测试直接写 admins/admin_sessions（密码哈希和 src/adminauth.js 同格式），
// 不占用「第一个管理员」的初始化名额——测试完用 dropAdmin 清掉。
//
// level 默认 0（rootadmin）：老测试都按「什么都能干」写，给最高档最省事，
// 也正好等于 Access / dev 测试头的等级。要测权限就用 admin-perms.mjs 里的
// mintAdminAs(level)，别为了测降权把老测试全改一遍。
export function adminHash(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
  return `pbkdf2$100000$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function mintAdmin(username, password, level = 0) {
  const id = crypto.randomUUID().replace(/-/g, '');
  const t = Math.floor(Date.now() / 1000);
  // 注意：sql() 走命令行，语句必须单行（换行会被 cmd 截断成 incomplete input）
  sql(`INSERT INTO admins (id, username, pass_hash, disabled, level, created_at) VALUES ('${id}','${username}','${adminHash(password)}',0,${Number(level) || 0},${t}) ON CONFLICT(username) DO UPDATE SET pass_hash = excluded.pass_hash, level = excluded.level`);
  sql(`DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username = '${username}')`);
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const h = crypto.createHash('sha256').update(token).digest('hex');
  sql(`INSERT INTO admin_sessions (token_hash, admin_id, expires_at, created_at, last_seen_at) VALUES ('${h}',(SELECT id FROM admins WHERE username = '${username}'),${t + 12 * 3600},${t},${t})`);
  return { id, cookie: 'asid=' + token, level: Number(level) || 0 };
}

// 只建号不发会话：用来测「建一个等级比自己低的账号」这类要两个身份的用例
export function makeAdmin(username, password, level = 3) {
  const id = crypto.randomUUID().replace(/-/g, '');
  const t = Math.floor(Date.now() / 1000);
  sql(`INSERT INTO admins (id, username, pass_hash, disabled, level, created_at) VALUES ('${id}','${username}','${adminHash(password)}',0,${Number(level)},${t}) ON CONFLICT(username) DO UPDATE SET pass_hash = excluded.pass_hash, level = excluded.level`);
  return { id, level: Number(level) };
}

// 给某个账号开一条会话（配合 makeAdmin 用）
export function sessionFor(username) {
  const t = Math.floor(Date.now() / 1000);
  sql(`DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username = '${username}')`);
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const h = crypto.createHash('sha256').update(token).digest('hex');
  sql(`INSERT INTO admin_sessions (token_hash, admin_id, expires_at, created_at, last_seen_at) VALUES ('${h}',(SELECT id FROM admins WHERE username = '${username}'),${t + 12 * 3600},${t},${t})`);
  return 'asid=' + token;
}

export function levelOf(username) {
  const r = rows(`SELECT level FROM admins WHERE username = '${username}'`)[0];
  return r ? Number(r.level) : null;
}

export function dropAdmin(username) {
  sql(`DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username = '${username}')`);
  sql(`DELETE FROM admins WHERE username = '${username}'`);
}
