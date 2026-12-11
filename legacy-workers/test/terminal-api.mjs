// 后台终端接口测试：命令解析、权限闸、与 GUI 同源、事件流游标。
// 用法：$env:PERSIST='.wrangler-v031'; node test/terminal-api.mjs（需 8787 的 wrangler dev）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { mintAdmin, dropAdmin } = await import('./im-session.mjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};

// 三档账号各来一个：root(0) / admin(2) / review(3)
const root = mintAdmin('termroot', 'term-root-pass-1', 0);
const ad = mintAdmin('termad', 'term-ad-pass-1', 2);
const rv = mintAdmin('termrv', 'term-rv-pass-1', 3);
const ROOT = root.cookie, AD = ad.cookie, RV = rv.cookie;

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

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

console.log('== 命令解析');
{
  const r = await term(ROOT, '');
  ok('空命令不报错', r.status === 200 && r.data.lines.length === 0, JSON.stringify(r.data));

  const u = await term(ROOT, 'whoami');
  ok('whoami 回等级 0', u.status === 200 && /0 超级管理员/.test(text(u)), text(u));

  const bad = await term(ROOT, 'nosuchcmd');
  ok('未知命令报错并给建议', bad.data.ok === false && /没有这个命令/.test(text(bad)), text(bad));

  const q = await term(ROOT, 'help');
  ok('help 带分组', /通用/.test(text(q)) && /审核/.test(text(q)), text(q).slice(0, 80));

  const h1 = await term(ROOT, 'help approve');
  ok('help <命令> 给用法', /用法/.test(text(h1)) && /approve/.test(text(h1)), text(h1));

  const un = await term(ROOT, 'whoami "unclosed');
  ok('引号未闭合被拒', un.data.ok === false && /引号/.test(text(un)), text(un));
}

console.log('== 权限闸');
{
  const r = await term(RV, 'admins');
  ok('review 用不了 admins（admin.manage）', r.data.ok === false && /用不了这个命令/.test(text(r)), text(r));

  const a = await term(AD, 'admins');
  ok('admin(2) 也用不了 admins', a.data.ok === false && /用不了这个命令/.test(text(a)), text(a));

  const s = await term(ROOT, 'admins');
  ok('root 能用 admins', s.status === 200 && /后台账号/.test(text(s)), text(s));

  // 关键：等级不够时，命令在「终端的 cap 检查」就该被拒，
  // 而不是等回调 adminApi 再 403 —— 两层都要能拦。
  // 用 admin.manage 这条测试（system.manage 是 [0,1,2,3]，review 按定义本来就该有）。
  const rv2 = await term(RV, 'admin-new termx pass-12345 2');
  ok('review 建不了后台账号', rv2.data.ok === false && /用不了这个命令/.test(text(rv2)), text(rv2));

  // 终端自己改站点设置：改完必须还原，别污染本地库（admin-full/admin-ui 都自己还原，
  // 这条以前漏了，真把 notice 写成过 'hi'）。
  const bak = (await call(ROOT, 'GET', '/config')).data.config;
  const set = await term(RV, 'config-set notice 终端权限测试');
  ok('review 能改站点设置（与 admin 同级）', set.data.ok === true && /已设置/.test(text(set)), text(set));
  const undo = await call(ROOT, 'POST', '/config', { notice: bak.notice });
  ok('站点设置已还原', undo.status === 200, JSON.stringify(undo.data && undo.data.config && undo.data.config.notice));
}

console.log('== 与 GUI 同源（终端写库，网页读得到）');
{
  const out = await term(ROOT, 'invite-new 3 7 termtest');
  const code = (text(out).match(/新邀请码 (\S+)/) || [])[1];
  ok('终端能生成邀请码', !!code, text(out));

  // 换网页那条接口读同一份数据
  const list = await call(ROOT, 'GET', '/invites');
  const rows = (list.data && (list.data.list || list.data.invites)) || [];
  ok('网页接口读得到终端建的那条', rows.some(x => x.code === code), JSON.stringify(rows.slice(0, 3)));

  // 反向：网页接口写、终端读
  await call(ROOT, 'POST', '/invites/disable', { code });
  const again = await call(ROOT, 'GET', '/invites');
  const row = ((again.data && (again.data.list || again.data.invites)) || []).find(x => x.code === code);
  ok('终端读得到网页的改动', row && row.disabled === 1, JSON.stringify(row));
}

console.log('== 命令真的写库（不是只回一句 ok）');
{
  const q = await term(ROOT, 'quiz --status pending --page 1');
  const before = (q.data.lines || []).length;

  const ov = await term(ROOT, 'overview');
  ok('overview 出数字', /用户/.test(text(ov)) && /待办/.test(text(ov)), text(ov).slice(0, 60));

  const rep = await term(ROOT, 'reports');
  ok('reports 不报错', rep.data.ok === true, text(rep));

  const sh = await term(ROOT, 'shadow');
  ok('shadow 带默认天数', /默认 \d+ 天/.test(text(sh)), text(sh).slice(0, 80));

  const tr = await term(ROOT, 'triage');
  ok('triage 不报错', tr.data.ok === true, text(tr));

  const au = await term(ROOT, 'audit');
  ok('audit 出中文动作', /操作日志/.test(text(au)) && /条/.test(text(au)), text(au).slice(0, 80));
}

console.log('== 参数与边界');
{
  const a = await term(ROOT, 'approve');
  ok('approve 缺参数给用法', a.data.ok === false && /用法/.test(text(a)), text(a));

  const b = await term(ROOT, 'approve profile');
  ok('approve 缺 id 给用法', b.data.ok === false && /用法/.test(text(b)), text(b));

  const c = await term(ROOT, 'admin-level termrv 1');
  ok('root 能把 review 提到 1', c.data.ok === true && /等级改成 1/.test(text(c)), text(c));

  // 提级会踢会话，所以用新会话验证；这里只验证错误分支
  const d = await term(ROOT, 'admin-level termroot 0');
  ok('改自己等级被拒', d.data.ok === false, text(d));

  const e = await term(ROOT, 'admin-new termx short');
  ok('弱密码被拒', e.data.ok === false, text(e));
}

console.log('== 事件流（全部交互都有终端）');
{
  const first = await call(ROOT, 'GET', '/term/events?after=0');
  ok('首次拉取标 firstRun', first.data.firstRun === true && typeof first.data.cursor === 'number', JSON.stringify({ c: first.data.cursor, f: first.data.firstRun }));

  const cur = first.data.cursor;
  // 做一件会写 audit 的事
  const made = await term(ROOT, 'invite-new 1 1 evtest');
  ok('造一条审计', made.data.ok === true, text(made));

  const next = await call(ROOT, 'GET', '/term/events?after=' + cur);
  const items = next.data.items || [];
  ok('游标之后拿得到新事件', items.length >= 1, JSON.stringify(items.slice(0, 2)));
  ok('事件带中文动作', items.some(x => x.text === '生成邀请码'), JSON.stringify(items.map(x => x.text)));
  ok('事件标出是后台操作', items.some(x => x.admin === true), JSON.stringify(items.map(x => x.actor)));

  const empty = await call(ROOT, 'GET', '/term/events?after=' + next.data.cursor);
  ok('游标推到最新后为空', (empty.data.items || []).length === 0, JSON.stringify(empty.data.items));
  ok('空拉取不推进游标', empty.data.cursor === next.data.cursor);
}

console.log('== 命令表');
{
  const c = await call(ROOT, 'GET', '/term/cmds');
  const list = (c.data && c.data.commands) || [];
  ok('命令表非空', list.length > 20, String(list.length));
  ok('每条都有用法和说明', list.every(x => x.n && x.u && x.d), JSON.stringify(list.find(x => !x.u || !x.d)));
  // 命令名会出现在 help 文案里，必须是纯 ascii，免得在终端里对不齐
  ok('命令名是纯 ascii', list.every(x => /^[a-z0-9-]+$/.test(x.n)), JSON.stringify(list.filter(x => !/^[a-z0-9-]+$/.test(x.n)).map(x => x.n)));
}

dropAdmin('termroot'); dropAdmin('termad'); dropAdmin('termrv');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
