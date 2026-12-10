import './dev-admin.mjs';
// 准入答题纸测试（自选 / 必答 / 必定出现 + 分值 + 及格分数）：
// node test/gate-config.mjs（需本地 8787 的 wrangler dev）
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

const created = [];
async function make(body) {
  const r = await admin('POST', '/quiz/create', body);
  if (r.status === 200) {
    created.push(r.data.id);
    await admin('POST', '/quiz/review', { id: r.data.id, approve: true });
  }
  return r;
}
const TAG = '卷子' + Date.now().toString().slice(-6);

console.log('== 建三种角色的题（自选 1 分 / 必答 2 分 / 必定出现 3 分）');
for (let i = 0; i < 2; i++) {
  const r = await make({
    cat: 'test', type: 'single', score: 1, gate_kind: 'optional',
    q: `${TAG}自选题${i}：补佳乐的有效成分是？`,
    opts: ['戊酸雌二醇', '黄体酮', '睾酮', '地屈孕酮'], answer: 0,
    why: '补佳乐是戊酸雌二醇片。',
  });
  ok(`自选题 ${i} 创建（1 分 / optional）`, r.status === 200, JSON.stringify(r.data));
}
for (let i = 0; i < 2; i++) {
  const r = await make({
    cat: 'test', type: 'bool', score: 2, gate_kind: 'required',
    q: `${TAG}必答题${i}：抽血前可以在采血手臂涂雌二醇凝胶。`,
    answer: false, why: '抽血前不要在采血手臂用药。',
  });
  ok(`必答题 ${i} 创建（2 分 / required）`, r.status === 200, JSON.stringify(r.data));
}
const fixedRes = await make({
  cat: 'test', type: 'single', score: 3, gate_kind: 'fixed',
  q: `${TAG}固定题：遇到骚扰时最合适的做法是？`,
  opts: ['保留证据并举报', '忍着不说', '自己找对方理论', '删号离开'], answer: 0,
  why: '保留证据、走站内举报，交给管理处理。',
});
ok('必定出现题创建（3 分 / fixed）', fixedRes.status === 200, JSON.stringify(fixedRes.data));
const fixedId = fixedRes.status === 200 ? fixedRes.data.id : '';

console.log('== 分值 / 角色校验');
const badScore = await admin('POST', '/quiz/create', { cat: 'test', type: 'single', score: 0, q: TAG + '分值为 0 的题', opts: ['A1', 'B1'], answer: 0, why: '分值必须 1 起。' });
ok('分值 0 被拒', badScore.status === 400 && /分值/.test(badScore.data.error || ''), JSON.stringify(badScore.data));
const badKind = await admin('POST', '/quiz/create', { cat: 'test', type: 'single', gate_kind: 'boss', q: TAG + '角色非法的题', opts: ['A2', 'B2'], answer: 0, why: '角色只能三选一。' });
ok('角色非法被拒', badKind.status === 400 && /角色/.test(badKind.data.error || ''), JSON.stringify(badKind.data));

console.log('== 后台设置：自选 2 + 必答 1 + 及格 3 分');
const save = await admin('POST', '/config', { gate_optional: 2, gate_required: 1, gate_pass_score: 3 });
ok('保存新三项设置', save.status === 200 && save.data.config.gate_optional === '2' && save.data.config.gate_required === '1' && save.data.config.gate_pass_score === '3', JSON.stringify(save.data).slice(0, 200));
const cfg = await admin('GET', '/config');
ok('配置回读正确', cfg.data.config.gate_optional === '2' && cfg.data.config.gate_required === '1' && cfg.data.config.gate_pass_score === '3');
const pub = await (await fetch(BASE + '/api/config')).json();
ok('前台配置下发 gateFixedCount / gateTotal', pub.gateFixedCount === 1 && pub.gateTotal === 4, JSON.stringify(pub));

console.log('== 新用户组卷：固定 1 + 必答 1 + 自选 2');
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: '卷子测试' });
const email = `gatekind-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'g' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
ok('注册成功', vc.status === 200 && cookie.startsWith('sid='), JSON.stringify(vc.data));
const gate = await call('GET', '/api/quiz/gate');
const qs = gate.data.questions || [];
ok('共 4 道（固定 1 + 必答 1 + 自选 2）', gate.data.total === 4 && qs.length === 4, JSON.stringify(qs.map(q => q.id)));
ok('组成回执正确', gate.data.breakdown?.fixed === 1 && gate.data.breakdown?.required === 1 && gate.data.breakdown?.optional === 2, JSON.stringify(gate.data.breakdown));
ok('及格线是 3 分、满分 3+2+1+1=7', gate.data.passScore === 3 && gate.data.maxScore === 7, `pass=${gate.data.passScore} max=${gate.data.maxScore}`);
ok('每题带分值和角色', qs.every(q => q.score >= 1 && ['optional', 'required', 'fixed'].includes(q.kind)), JSON.stringify(qs.map(q => [q.kind, q.score])));
ok('固定题一定在卷子里', qs.some(q => q.id === fixedId));

console.log('== 必定出现题不受方向影响');
const med = await call('GET', '/api/quiz/gate?theme=med');
const medQs = med.data.questions || [];
ok('选医疗向后固定题仍在', med.status === 200 && medQs.some(q => q.id === fixedId), JSON.stringify(medQs.map(q => q.id)));

console.log('== 必答池不够时报错');
await admin('POST', '/config', { gate_optional: 0, gate_required: 3, gate_pass_score: 1 });
const short = await call('GET', '/api/quiz/gate');
ok('必答题不够 503', short.status === 503 && /必答/.test(short.data.error || ''), JSON.stringify(short.data));
await admin('POST', '/config', { gate_optional: 2, gate_required: 1, gate_pass_score: 3 });

console.log('== 分数判及格：固定 3 分 + 必答 2 分，及格 4 分');
await admin('POST', '/config', { gate_optional: 0, gate_required: 1, gate_pass_score: 4 });
const p2 = await call('GET', '/api/quiz/gate');
const p2q = p2.data.questions || [];
ok('只出固定 1 + 必答 1，满分 5', p2.data.total === 2 && p2.data.maxScore === 5 && p2q.some(q => q.id === fixedId), JSON.stringify(p2.data).slice(0, 160));
const ansOf = q => (q.type === 'bool' ? '错误' : q.id === fixedId ? '保留证据并举报' : '戊酸雌二醇');
const answers = {};
for (const q of p2q) answers[q.id] = ansOf(q);
const wrong = { ...answers };
for (const q of p2q) if (q.id === fixedId) wrong[q.id] = q.opts.find(o => o !== '保留证据并举报');
const failSub = await call('POST', '/api/quiz/gate', { answers: wrong, paper: p2.data.paper });
ok('错固定题：2/5 分不通过', failSub.status === 200 && failSub.data.passed === false && failSub.data.score === 2, JSON.stringify(failSub.data).slice(0, 200));
const sub = await call('POST', '/api/quiz/gate', { answers, paper: p2.data.paper });
ok('全对：5/5 分通过', sub.status === 200 && sub.data.passed === true && sub.data.score === 5 && sub.data.maxScore === 5, JSON.stringify(sub.data).slice(0, 200));
ok('结果里每题带得分', (sub.data.items || []).length === 2 && sub.data.items.every(i => typeof i.score === 'number' && i.kind), JSON.stringify(sub.data.items?.map(i => [i.kind, i.score])));

console.log('== 设置边界校验');
ok('自选 21 道被拒', (await admin('POST', '/config', { gate_optional: 21 })).status === 400);
ok('及格 0 分被拒', (await admin('POST', '/config', { gate_pass_score: 0 })).status === 400);
ok('自选+必答 > 20 被拒', (await admin('POST', '/config', { gate_optional: 20, gate_required: 1 })).status === 400);

console.log('== 恢复默认并清理');
await admin('POST', '/config', { gate_optional: 5, gate_required: 0, gate_pass_score: 4 });
const restored = await (await fetch(BASE + '/api/config')).json();
ok('配置恢复默认', restored.gateOptional === 5 && restored.gateRequired === 0 && restored.gatePassScore === 4, JSON.stringify(restored));
for (const id of created) {
  await admin('POST', '/quiz/status', { id, status: 'off' }).catch(() => {});
  await admin('POST', '/quiz/delete', { id });
}
const afterDel = await (await fetch(BASE + '/api/config')).json();
ok('固定题删掉后 gateFixedCount 归零', afterDel.gateFixedCount === 0, JSON.stringify(afterDel));
await admin('POST', '/invites/disable', { code: inv.data.code });
ok('测试题已清理', (await admin('GET', '/quiz')).data.questions.every(q => !created.includes(q.id)));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
