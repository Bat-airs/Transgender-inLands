import './dev-admin.mjs';
// 入站答题「选方向」接口测试：node test/gate-theme.mjs（需本地 8787 的 wrangler dev）
// 验证：?theme=med|slang|medguide|anime 抽到的题只来自该方向的分类；?theme=med,anime 多选取并集；非法/缺省方向回退随机；
// 选方向后卷子照常能提交判分；/api/config 下发三个方向的标签。
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { GATE_THEMES } = await import('../src/quiz.js');

let cookie = '';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);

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

console.log('== 配置下发四个方向');
const cfg = await (await fetch(BASE + '/api/config')).json();
ok('gateThemes 有 med/slang/medguide/anime', !!(cfg.gateThemes?.med && cfg.gateThemes?.slang && cfg.gateThemes?.medguide && cfg.gateThemes?.anime), JSON.stringify(cfg.gateThemes));
ok('标签文案是中文', cfg.gateThemes?.slang === '圈内黑话' && cfg.gateThemes?.med === '医疗向' && cfg.gateThemes?.anime === '二次元', JSON.stringify(cfg.gateThemes));

console.log('== 造一个还没填资料的新账号');
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'gate-theme 测试' });
ok('生成邀请码', inv.status === 200 && !!inv.data.code, JSON.stringify(inv.data));
const email = `gate-theme-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
const handle = 'g' + Date.now().toString(36).slice(-18);
const vc = await call('POST', '/api/auth/verify-code', { handle, email, code: rc.data.devCode, invite: inv.data.code });
ok('注册成功（带用户名 + 邀请码）', vc.status === 200 && cookie.startsWith('sid='), JSON.stringify(vc.data));

const catsOf = theme => GATE_THEMES[theme].cats;
const checkTheme = (name, d, theme) => {
  const qs = d.data?.questions || [];
  ok(`${name}：返回 5 题`, d.status === 200 && qs.length === 5, JSON.stringify(d.data).slice(0, 160));
  ok(`${name}：回显方向 ${theme}`, d.data?.theme === theme, String(d.data?.theme));
  const bad = qs.filter(q => !catsOf(theme).includes(q.cat));
  ok(`${name}：题目全部来自该方向分类`, bad.length === 0, JSON.stringify(bad.map(q => q.id + ':' + q.cat)));
  ok(`${name}：卷子签名存在`, typeof d.data?.paper === 'string' && d.data.paper.split('.').length === 3);
};

console.log('== 四个方向分别抽题');
const med = await call('GET', '/api/quiz/gate?theme=med');
checkTheme('医疗向', med, 'med');
const slang = await call('GET', '/api/quiz/gate?theme=slang');
checkTheme('圈内黑话', slang, 'slang');
const guide = await call('GET', '/api/quiz/gate?theme=medguide');
checkTheme('用药指南', guide, 'medguide');
const anime = await call('GET', '/api/quiz/gate?theme=anime');
checkTheme('二次元', anime, 'anime');

console.log('== 自由多选：全选 / 选几类 / 只选一类');
const ALL = Object.keys(GATE_THEMES);
const unionCats = keys => new Set(keys.flatMap(k => GATE_THEMES[k].cats));
const checkMulti = (name, d, keys) => {
  const qs = d.data?.questions || [];
  ok(`${name}：返回 5 题`, d.status === 200 && qs.length === 5, JSON.stringify(d.data).slice(0, 160));
  ok(`${name}：回显方向 ${keys.join(',')}`, d.data?.theme === keys.join(','), String(d.data?.theme));
  const cats = unionCats(keys);
  const bad = qs.filter(q => !cats.has(q.cat));
  ok(`${name}：题目都来自已选方向`, bad.length === 0, JSON.stringify(bad.map(q => q.id + ':' + q.cat)));
};
checkMulti('全选', await call('GET', '/api/quiz/gate?theme=' + ALL.join(',')), ALL);
checkMulti('医疗向+二次元', await call('GET', '/api/quiz/gate?theme=med,anime'), ['med', 'anime']);
checkMulti('重复传参也能合并', await call('GET', '/api/quiz/gate?theme=med&theme=anime'), ['med', 'anime']);

console.log('== 非法方向 / 缺省方向 = 随机');
const bad = await call('GET', '/api/quiz/gate?theme=xxx');
ok('非法方向不报错', bad.status === 200 && (bad.data?.questions || []).length === 5, JSON.stringify(bad.data).slice(0, 120));
ok('非法方向不标记 theme', !bad.data?.theme, String(bad.data?.theme));
const none = await call('GET', '/api/quiz/gate');
ok('不带参数照常发卷子', none.status === 200 && (none.data?.questions || []).length === 5);

console.log('== 选方向的卷子照常提交判分');
const themeRes = await call('GET', '/api/quiz/gate?theme=slang');
const answers = {};
for (const q of themeRes.data.questions) answers[q.id] = q.type === 'multi' ? [q.opts[0]] : q.opts[0];
const sub = await call('POST', '/api/quiz/gate', { answers, paper: themeRes.data.paper, theme: 'slang' });
ok('提交成功（结果页数据结构完整）', sub.status === 200 && Array.isArray(sub.data?.items) && typeof sub.data?.passed === 'boolean', JSON.stringify(sub.data).slice(0, 160));
ok('结果里每题都带解析与来源', sub.data.items.every(it => it.why && Array.isArray(it.src)), JSON.stringify(sub.data.items?.map(i => i.id)));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
