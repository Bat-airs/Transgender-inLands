// 错误记录 + 过期清理：接口、合并去重、安全不变式、终端命令。
// 用法：node test/errors-cleanup.mjs（需 8787 的 wrangler dev，且迁到 033）
import { readFileSync } from 'node:fs';
import { rows, sql, mintAdmin, dropAdmin, mint } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' → ' + extra : '')); }
};

const ROOT = mintAdmin('opstest', 'opstest-pass-1', 0).cookie;
const call = async (cookie, method, path, body) => {
  const r = await fetch(BASE + '/admin/api' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
};
const term = (cookie, line) => call(cookie, 'POST', '/term/exec', { line });
const text = r => (r.data && r.data.lines || []).map(l => l.t).join('\n');
const boom = async (tag, cookie) => {
  const r = await fetch(BASE + '/dev/boom?tag=' + encodeURIComponent(tag), cookie ? { headers: { cookie } } : {});
  return r.status;
};
const errRow = h => rows(`SELECT * FROM error_log WHERE hash = '${h}'`)[0];
const hashOf = tag => rows(`SELECT hash FROM error_log WHERE msg LIKE '%${tag}%' LIMIT 1`)[0]?.hash;

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

// 每个用例用独立 tag，避免和真实错误混在一起
const TAG = 'ec-test-' + Date.now();

console.log('== 迁移与建表');
{
  const t = rows("SELECT name FROM sqlite_master WHERE type='table' AND name='error_log'");
  ok('error_log 表存在', t.length === 1, JSON.stringify(t));

  const cols = rows("SELECT name FROM pragma_table_info('error_log')").map(r => r.name);
  for (const c of ['hash', 'path', 'method', 'user_id', 'msg', 'stack', 'count', 'first_at', 'last_at']) {
    ok('列 ' + c, cols.includes(c), cols.join(','));
  }

  // migration 和 schema.sql 必须同步改（README 的迁移纪律）
  const mig = readFileSync('migrations/033_error_log.sql', 'utf8');
  const sch = readFileSync('schema.sql', 'utf8');
  ok('033 迁移里有 error_log', /CREATE TABLE IF NOT EXISTS error_log/.test(mig));
  ok('schema.sql 也有 error_log', /CREATE TABLE IF NOT EXISTS error_log/.test(sch));
  ok('两边都有两个索引', /idx_error_log_last/.test(mig) && /idx_error_log_last/.test(sch) && /idx_error_log_count/.test(mig) && /idx_error_log_count/.test(sch));
}

console.log('== 兜底记录：500 落库');
{
  const h1 = hashOf(TAG + '-a');
  ok('打之前没有这条', !h1, String(h1));

  const st = await boom(TAG + '-a');
  ok('返回 500', st === 500, String(st));

  const h = hashOf(TAG + '-a');
  ok('错误已落库', !!h, String(h));
  const row = errRow(h);
  ok('路径正确', row && row.path === '/dev/boom', row && row.path);
  ok('方法正确', row && row.method === 'GET', row && row.method);
  ok('消息带 tag', row && row.msg.includes(TAG + '-a'), row && row.msg);
  ok('count = 1', row && row.count === 1, row && String(row.count));
  ok('堆栈有文件路径', row && /\.js:\d+/.test(row.stack), row && String(row.stack).slice(0, 80));
  ok('first_at ≈ last_at', row && Math.abs(row.first_at - row.last_at) <= 2);
}

console.log('== 合并去重：同错累加，异错分家');
{
  await boom(TAG + '-a');
  await boom(TAG + '-a');
  const h = hashOf(TAG + '-a');
  const row = errRow(h);
  ok('同一条错误只有一行', rows(`SELECT COUNT(*) n FROM error_log WHERE msg LIKE '%${TAG}-a%'`)[0].n === 1);
  ok('count 累加到 3', row.count === 3, String(row.count));
  ok('last_at 被推进', row.last_at >= row.first_at);

  await boom(TAG + '-b');
  const n = rows(`SELECT COUNT(*) n FROM error_log WHERE msg LIKE '%${TAG}%'`)[0].n;
  ok('换消息就是另一条', n === 2, String(n));
}

console.log('== 记下出错的用户');
{
  // 造一个站内会话：private 全局表里有测试账号
  const u = rows("SELECT email FROM users WHERE status='active' LIMIT 1")[0];
  let cookie = null;
  if (u) { try { cookie = mint(u.email).cookie; } catch {} }
  if (cookie) {
    await boom(TAG + '-u', cookie);
    const row = errRow(hashOf(TAG + '-u'));
    ok('user_id 落进去了', row && row.user_id && row.user_id.length > 0, row && row.user_id);
  } else {
    console.log('  --  跳过：库里没有可用的测试账号');
  }
}

console.log('== 接口权限');
{
  const no = await call(null, 'GET', '/errors');
  ok('没登录读不到', no.status === 401, String(no.status));

  const r = await call(ROOT, 'GET', '/errors');
  ok('有 system.manage 能读', r.status === 200 && Array.isArray(r.data.errors), JSON.stringify(r.data).slice(0, 80));
  ok('给了总数和累计次数', typeof r.data.total === 'number' && typeof r.data.hits === 'number');
  ok('hits ≥ total', r.data.hits >= r.data.total);

  const byc = await call(ROOT, 'GET', '/errors?sort=count');
  ok('可按次数排序', byc.data.sort === 'count', byc.data.sort);
  const counts = byc.data.errors.map(x => x.count);
  ok('次数确实是降序', counts.every((v, i) => i === 0 || counts[i - 1] >= v), counts.join(','));
}

console.log('== 清理：预演不删');
{
  const a = await call(ROOT, 'GET', '/cleanup');
  ok('默认就是预演', a.status === 200 && a.data.dryRun === true);
  ok('规则覆盖多个表', (a.data.rules || []).length >= 12, String((a.data.rules || []).length));
  ok('没有报错的规则', (a.data.rules || []).every(x => !x.error), JSON.stringify((a.data.rules || []).filter(x => x.error)));

  const before = rows("SELECT COUNT(*) n FROM sessions WHERE expires_at < strftime('%s','now')")[0].n;
  const b = await call(ROOT, 'POST', '/cleanup', { dryRun: true });
  const after = rows("SELECT COUNT(*) n FROM sessions WHERE expires_at < strftime('%s','now')")[0].n;
  ok('预演不真删（session 数不变）', before === after, `${before} → ${after}`);
  ok('预演报的数字 = 实际过期数', b.data.rules.find(x => x.key === 'sessions').affected === before, `${b.data.rules.find(x => x.key === 'sessions').affected} vs ${before}`);
}

console.log('== 清理：真跑删过期会话');
{
  const t = Math.floor(Date.now() / 1000);
  // 造一条 10 分钟前就过期的会话（用不存在的 user_id，删不删都不影响别人）
  sql(`INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ('ectest-expired', 'nobody', ${t - 600}, ${t - 700}, ${t - 700})`);
  ok('过期会话已在库里', rows("SELECT 1 x FROM sessions WHERE token_hash='ectest-expired'").length === 1);

  const r = await call(ROOT, 'POST', '/cleanup', { dryRun: false });
  ok('真跑成功', r.status === 200 && r.data.dryRun === false);
  ok('那条过期会话没了', rows("SELECT 1 x FROM sessions WHERE token_hash='ectest-expired'").length === 0);
  ok('sessions 规则报了 1 行', r.data.rules.find(x => x.key === 'sessions').affected >= 1);
  ok('真跑也留了审计', rows(`SELECT 1 x FROM audit_log WHERE action='cleanup'`).length >= 1);
}

console.log('== 清理：影子封禁到期自动解除（原来没人跑的那条）');
{
  const t = Math.floor(Date.now() / 1000);
  sql(`INSERT OR REPLACE INTO shadow_bans (user_id, reason, by_admin, created_at, expires_at, lifted_at, lifted_by) VALUES ('ectest-shadow', '测试用', 'test', ${t - 90000}, ${t - 100}, NULL, NULL)`);
  ok('先确认是未解除状态', rows("SELECT lifted_at FROM shadow_bans WHERE user_id='ectest-shadow'")[0].lifted_at === null);

  const dry = await call(ROOT, 'GET', '/cleanup');
  ok('预演能数出它', dry.data.rules.find(x => x.key === 'shadow').affected >= 1, String(dry.data.rules.find(x => x.key === 'shadow').affected));

  const r = await call(ROOT, 'POST', '/cleanup', { dryRun: false });
  const row = rows("SELECT lifted_at, lifted_by FROM shadow_bans WHERE user_id='ectest-shadow'")[0];
  ok('到期后自动落 lifted_at', row.lifted_at !== null && row.lifted_at > 0, JSON.stringify(row));
  ok('标注了是被清理解除的', row.lifted_by === 'expire', row.lifted_by);
  ok('shadow 规则报了 1 行', r.data.rules.find(x => x.key === 'shadow').affected >= 1);
  sql("DELETE FROM shadow_bans WHERE user_id='ectest-shadow'");
}

console.log('== 安全不变式：通过过的准入卷记录永不删');
{
  const t = Math.floor(Date.now() / 1000);
  const old = t - 400 * 86400;                    // 一年多前的记录
  sql(`INSERT OR REPLACE INTO quiz_attempts (id, user_id, scope, correct, total, passed, created_at) VALUES ('ectest-pass', 'nobody-pass', 'gate', 10, 10, 1, ${old})`);
  sql(`INSERT OR REPLACE INTO quiz_attempts (id, user_id, scope, correct, total, passed, created_at) VALUES ('ectest-fail', 'nobody-fail', 'gate', 1, 10, 0, ${old})`);

  await call(ROOT, 'POST', '/cleanup', { dryRun: false });

  ok('passed=1 的老记录还在（删它就是有人进不了站）', rows("SELECT 1 x FROM quiz_attempts WHERE id='ectest-pass'").length === 1);
  ok('passed=0 的老记录被清掉了', rows("SELECT 1 x FROM quiz_attempts WHERE id='ectest-fail'").length === 0);
  sql("DELETE FROM quiz_attempts WHERE id IN ('ectest-pass','ectest-fail')");
}

console.log('== 安全不变式：一年内的操作日志不动');
{
  const t = Math.floor(Date.now() / 1000);
  sql(`INSERT OR REPLACE INTO audit_log (id, actor_id, action, target, created_at) VALUES ('ectest-audit-new', 'test', 'ec_test', 'x', ${t - 86400})`);
  sql(`INSERT OR REPLACE INTO audit_log (id, actor_id, action, target, created_at) VALUES ('ectest-audit-old', 'test', 'ec_test', 'x', ${t - 500 * 86400})`);

  await call(ROOT, 'POST', '/cleanup', { dryRun: false });

  ok('一天前的日志留着', rows("SELECT 1 x FROM audit_log WHERE id='ectest-audit-new'").length === 1);
  ok('500 天前的日志被清掉', rows("SELECT 1 x FROM audit_log WHERE id='ectest-audit-old'").length === 0);
}

console.log('== 删错误记录');
{
  const h = hashOf(TAG + '-b');
  ok('先确认这条在', !!h, String(h));

  const dryErr = await term(ROOT, 'error-clear --dry-run');
  ok('终端预演不删', /预演/.test(text(dryErr)) && !!errRow(h), text(dryErr));

  const r = await call(ROOT, 'POST', '/errors/clear', { hashes: [h] });
  ok('按 hash 删掉了 1 条', r.data.deleted === 1, JSON.stringify(r.data));
  ok('那条真的没了', !errRow(h));
  ok('删错误留了审计', rows(`SELECT 1 x FROM audit_log WHERE action='errors_clear'`).length >= 1);

  const all = await call(ROOT, 'POST', '/errors/clear', { all: true });
  ok('可以整表清空', all.data.ok === true && all.data.deleted >= 1, JSON.stringify(all.data));
  ok('清空后是 0 条', rows('SELECT COUNT(*) n FROM error_log')[0].n === 0);
}

console.log('== 终端命令');
{
  await boom(TAG + '-t1');
  await boom(TAG + '-t1');
  await boom(TAG + '-t2');

  const e = await term(ROOT, 'errors');
  ok('errors 能列出', e.status === 200 && /错误记录/.test(text(e)), text(e).slice(0, 100));
  ok('显示累计次数', /×\s*\d/.test(text(e)), text(e));
  ok('显示路径', /\/dev\/boom/.test(text(e)));
  ok('默认不刷堆栈', !/at Object\.fetch/.test(text(e)));

  const v = await term(ROOT, 'errors --v');
  ok('--v 才给堆栈', /at /.test(text(v)), text(v).slice(0, 120));

  const c = await term(ROOT, 'cleanup');
  ok('cleanup 默认预演', /预演/.test(text(c)), text(c).slice(0, 100));
  ok('列出各清理项', /过期登录会话/.test(text(c)));

  const cr = await term(ROOT, 'cleanup --run');
  ok('cleanup --run 真跑', /已清理/.test(text(cr)), text(cr).slice(0, 100));

  const h = await term(ROOT, 'help cleanup');
  ok('help 有这条命令', /cleanup/.test(text(h)) && /用法/.test(text(h)), text(h).slice(0, 80));

  const cmds = await call(ROOT, 'GET', '/term/cmds');
  const names = (cmds.data.commands || []).map(c => c.n);
  ok('命令表里有 errors', names.includes('errors'));
  ok('命令表里有 error-clear', names.includes('error-clear'));
  ok('命令表里有 cleanup', names.includes('cleanup'));
}

console.log('== scheduled 绝不抛');
{
  // 直接拿一个「库完全不可用」的假 env 调清理入口：每条规则各自 catch，
  // 整轮不能因为一张表不存在就整个炸掉 —— 炸了下一轮定时任务就不跑了。
  const { runScheduledCleanup } = await import('../src/cleanup.js');
  const fake = { DB: { prepare() { throw new Error('no such table: error_log'); } } };
  let threw = null, r = null;
  try { r = await runScheduledCleanup(fake); } catch (e) { threw = e; }
  ok('库全坏也不抛', threw === null, threw && threw.message);
  ok('但把失败记在结果里', r && r.rules.every(x => x.error));
  ok('规则数一致', r && r.rules.length >= 12, r && String(r.rules.length));
}

console.log('== scheduled 的接线：真的接了清理，不只是解散群');
{
  // 光测 cleanup() 不够 —— 上一轮的 bug 正是「cleanup 写好了但 scheduled 没调它」。
  // 所以这里直接 import Worker 的 default.scheduled，看它到底跑了几条规则。
  const worker = (await import('../src/index.js')).default;
  ok('导出了 scheduled', typeof worker.scheduled === 'function');

  // 一个可数的假 env：每条规则都会经过 prepare().bind().run()/first()
  const touched = [];
  const env = {
    DB: {
      prepare(sql) {
        touched.push(sql);
        const stmt = {
          bind() { return stmt; },
          first() { return Promise.resolve(0); },
          all() { return Promise.resolve({ results: [] }); },
          run() { return Promise.resolve({ meta: { changes: 0 } }); },
        };
        return stmt;
      },
      batch() { return Promise.resolve([]); },
    },
  };
  let waited = null, threw = null;
  try {
    await worker.scheduled(
      { cron: '23 4 * * *', scheduledTime: Date.now() },
      env,
      { waitUntil(p) { waited = p; } },
    );
  } catch (e) { threw = e; }
  ok('scheduled 本身不抛', threw === null, threw && threw.message);
  ok('用了 waitUntil（不阻塞响应）', waited instanceof Promise || (waited && typeof waited.then === 'function'));

  await waited;
  // 至少碰到 otp_codes / shadow_bans 这两条属于 cleanup 的 SQL
  ok('真的跑了 cleanup 的规则（碰到 otp_codes）', touched.some(s => /otp_codes/.test(s)), String(touched.length) + ' 条 SQL');
  ok('真的跑了 cleanup 的规则（碰到 shadow_bans）', touched.some(s => /shadow_bans/.test(s)));
  ok('也还在清解散的群（没退化掉原有行为）', touched.some(s => /conversations/.test(s)));
  ok('覆盖的表远多于「解散群」这一件', new Set(touched.map(s => (s.match(/(?:FROM|INTO|UPDATE)\s+(\w+)/i) || [])[1]).filter(Boolean)).size >= 10);
}

// 收尾：把测试造的错误清掉
await call(ROOT, 'POST', '/errors/clear', { all: true });
dropAdmin('opstest');
sql("DELETE FROM audit_log WHERE action IN ('errors_clear','cleanup') AND actor_id LIKE 'admin:opstest%'");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
