import './dev-admin.mjs';
// 题库 / 邀请码 / 后台管理 接口测试：node test/quiz-api.mjs（需先 npm run dev 在 8787）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const { QUIZ } = await import('../src/quiz.js');
const { weightedSample } = await import('../src/quizbank.js');
const byId = new Map(QUIZ.map(q => [q.id, q]));

const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1); // 每次跑换一个 IP 桶，别撞发码限流（10 次/小时）
let cookie = '';
let pass = 0, fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}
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

// 等服务起来
for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

console.log('== 邀请码');
const inv = await admin('POST', '/invites/create', { max_uses: 2, days: 1, note: '接口测试' });
ok('后台生成邀请码', inv.status === 200 && /^[A-Z0-9]{8}$/.test(inv.data.code), JSON.stringify(inv.data));
const invite = inv.data.code;
const invBad = await admin('POST', '/invites/create', { code: 'X', max_uses: 1 });
ok('非法自定义码被拒', invBad.status === 400, JSON.stringify(invBad.data));

console.log('== 注册必须凭邀请码');
const email = `quiz-test-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
ok('request-code', rc.status === 200 && rc.data?.devCode, JSON.stringify(rc.data));
const noInv = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode }, { noCookie: true });
ok('没邀请码注册被拒', noInv.status === 400 && noInv.data.needInvite === true, JSON.stringify(noInv.data));
const wrongInv = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: 'NOPE1234' }, { noCookie: true });
ok('错误邀请码被拒', wrongInv.status === 400 && /无效/.test(wrongInv.data.error), JSON.stringify(wrongInv.data));
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite });
ok('凭邀请码建会话', vc.status === 200 && cookie.startsWith('sid='), JSON.stringify(vc.data));

const me0 = await call('GET', '/api/me');
ok('新用户没昵称', me0.data?.nickname === '', JSON.stringify(me0.data));

console.log('== 准入测试：一题一题，可以选不知道');
const paper = await call('GET', '/api/quiz/gate');
ok('准入测试 5 题', paper.data?.need === true && paper.data.questions?.length === 5, JSON.stringify(paper.data).slice(0, 200));
ok('未填昵称时发卷子', typeof paper.data.paper === 'string' && paper.data.paper.split('.').length === 3);
ok('不泄漏答案', paper.data.questions.every(q => q.a === undefined && q.why === undefined && q.opts.length >= 2));

const ids = paper.data.questions.map(q => q.id);
const answersAll = {}; for (const id of ids) answersAll[id] = '__unknown__';
const partial = await call('POST', '/api/quiz/gate', { answers: { [ids[0]]: '__unknown__' }, paper: paper.data.paper });
ok('没答完被拒（提示可以选不知道）', partial.status === 400 && /不知道/.test(partial.data.error), JSON.stringify(partial.data));

const badToken = await call('POST', '/api/quiz/gate', { answers: answersAll, paper: '1.2.3' });
ok('伪造卷子指纹被拒', badToken.status === 400, JSON.stringify(badToken.data));

const unknown = await call('POST', '/api/quiz/gate', { answers: answersAll, paper: paper.data.paper });
ok('全选不知道：0 分不给过', unknown.data?.passed === false && unknown.data.correct === 0, JSON.stringify(unknown.data).slice(0, 160));
ok('不知道显示为「不知道」', unknown.data.items.every(i => i.unknown && i.chosenText === '不知道'));

const noGate = await call('PUT', '/api/me/profile', {
  nickname: '测试', city: '北京', contact_type: 'qq', contact_value: '123456', consent: true,
});
ok('没令牌不能保存资料', noGate.status === 403, JSON.stringify(noGate.data));

const paper2 = await call('GET', '/api/quiz/gate');
// 卷子可能抽到后台 / 导入的题（不在静态题库里），答案统一从后台接口取，取不到再退回静态题库
const bankAll = await (await fetch(BASE + '/admin/api/quiz?status=active')).json();
const bankById = new Map((bankAll.questions || []).map(q => [q.id, q.answersText || []]));
const right = {};
for (const q of paper2.data.questions) {
  const texts = bankById.get(q.id);
  if (texts && texts.length) { right[q.id] = q.type === 'multi' ? texts : texts[0]; continue; }
  const src = byId.get(q.id);
  right[q.id] = q.type === 'multi' ? src.answer.map(i => src.opts[i]) : src.opts[src.a];
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper2.data.paper });
ok('答对 5 题通过', good.data?.passed === true && good.data.correct === 5, JSON.stringify(good.data).slice(0, 160));
ok('通过后有令牌', typeof good.data?.token === 'string' && good.data.token.length > 20);

const saved = await call('PUT', '/api/me/profile', {
  nickname: '测试乙', city: '北京', contact_type: 'qq', contact_value: '123456', consent: true, gate: good.data.token,
});
ok('带令牌能保存资料', saved.data?.ok === true, JSON.stringify(saved.data));

const me1 = await call('GET', '/api/me');
ok('资料已写入', me1.data?.nickname === '测试乙' && me1.data.city === '北京');
const gateAfter = await call('GET', '/api/quiz/gate');
ok('注册完后不再拦截', gateAfter.data?.need === false, JSON.stringify(gateAfter.data));

console.log('== 练习');
const all = await call('GET', '/api/quiz/questions');
ok('题库有种子题', all.data?.total >= 60, `total=${all.data?.total}`);
const baseTotal = all.data.total;
ok('题库不带答案', all.data.questions.every(q => q.why === undefined && q.aText === undefined));
const one = all.data.questions[0];
const srcQ = byId.get(one.id);
const ans1 = await call('POST', '/api/quiz/answer', { id: one.id, choice: srcQ.opts[srcQ.a] });
ok('练习判对', ans1.data?.ok === true);
const ans2 = await call('POST', '/api/quiz/answer', { id: one.id, choice: one.opts.find(o => o !== srcQ.opts[srcQ.a]) });
ok('练习判错并给解析', ans2.data?.ok === false && !!ans2.data.why);
const ans3 = await call('POST', '/api/quiz/answer', { id: one.id, choice: '__unknown__' });
ok('练习可以说不知道', ans3.data?.ok === false && ans3.data.unknown === true && ans3.data.aText === srcQ.opts[srcQ.a]);

console.log('== 后台题库管理');
const created = await admin('POST', '/quiz/create', {
  cat: 'test', q: '后台测试题：补佳乐的有效成分是？', opts: ['雌二醇', '黄体酮', '睾酮'],
  a: 0, why: '补佳乐是戊酸雌二醇，有效成分是雌二醇。', src_name: '接口测试', src_url: 'https://mtf.wiki/zh-cn/docs/',
  weight: 4,
});
ok('出题成功', created.status === 200 && /^u-/.test(created.data.id), JSON.stringify(created.data));
const qid = created.data.id;
const pend = await admin('GET', '/quiz?status=pending');
ok('新题进待审核', pend.data.questions.some(q => q.id === qid) && pend.data.counts.pending >= 1);
ok('新题默认权重按提交值存', pend.data.questions.find(q => q.id === qid)?.weight === 4, JSON.stringify(pend.data.questions.find(q => q.id === qid)?.weight));
const badW0 = await admin('POST', '/quiz/create', { cat: 'test', q: '权重测试题：权重不能为 0 或超过 10。', opts: ['a', 'b'], a: 0, why: '这是一道权重校验测试题。', weight: 0 });
ok('权重 0 被拒', badW0.status === 400 && /权重/.test(badW0.data.error), JSON.stringify(badW0.data));
const badW11 = await admin('POST', '/quiz/create', { cat: 'test', q: '权重测试题：权重不能超过十。', opts: ['a', 'b'], a: 0, why: '这是一道权重校验测试题。', weight: 11 });
ok('权重 11 被拒', badW11.status === 400 && /权重/.test(badW11.data.error), JSON.stringify(badW11.data));
const updW = await admin('POST', '/quiz/update', {
  id: qid, cat: 'test', q: '后台测试题：补佳乐的有效成分是？', opts: ['雌二醇', '黄体酮', '睾酮'],
  a: 0, why: '补佳乐是戊酸雌二醇，有效成分是雌二醇。', src_name: '接口测试', src_url: 'https://mtf.wiki/zh-cn/docs/', weight: 9,
});
ok('改权重成功', updW.status === 200, JSON.stringify(updW.data));
const pend2 = await admin('GET', '/quiz?status=pending');
ok('权重已更新为 9', pend2.data.questions.find(q => q.id === qid)?.weight === 9);
const notInPractice = await call('GET', '/api/quiz/questions');
ok('待审核不进入题库', notInPractice.data.questions.every(q => q.id !== qid) && notInPractice.data.total === baseTotal);
const approved = await admin('POST', '/quiz/review', { id: qid, approve: true });
ok('审核通过', approved.data.status === 'active');
const withNew = await call('GET', '/api/quiz/questions');
ok('通过后题库 +1', withNew.data.total === baseTotal + 1 && withNew.data.questions.some(q => q.id === qid));
const off = await admin('POST', '/quiz/status', { id: qid, status: 'off' });
ok('下架', off.data.status === 'off');
const afterOff = await call('GET', '/api/quiz/questions');
ok('下架后题库回到 67', afterOff.data.total === baseTotal);
const back = await admin('POST', '/quiz/status', { id: qid, status: 'active' });
ok('恢复上架', back.data.status === 'active');
const delActive = await admin('POST', '/quiz/delete', { id: qid });
ok('在用题不允许直接删', delActive.status === 400, JSON.stringify(delActive.data));
const reoff = await admin('POST', '/quiz/status', { id: qid, status: 'off' });
ok('二次下架', reoff.data.status === 'off');
const del = await admin('POST', '/quiz/delete', { id: qid });
ok('下架后彻底删除', del.data.ok === true, JSON.stringify(del.data));
const afterDel = await call('GET', '/api/quiz/questions');
ok('删除后题库回到 67', afterDel.data.total === baseTotal, `total=${afterDel.data.total}`);
const invalid = await admin('POST', '/quiz/create', { cat: 'med', q: '短', opts: ['a', 'b'], a: 5, why: 'x' });
ok('坏题被拒', invalid.status === 400, JSON.stringify(invalid.data));

console.log('== 邀请码消耗');
const invites = await admin('GET', '/invites');
const used = invites.data.invites.find(i => i.code === invite);
ok('邀请码已用 1 次', used && used.uses === 1, JSON.stringify(used));
const email2 = `quiz-test2-${Date.now()}@example.com`;
const rc2 = await call('POST', '/api/auth/request-code', { email: email2 }, { noCookie: true });
const vc2 = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email2).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email: email2, code: rc2.data.devCode, invite }, { noCookie: true });
ok('第二个人还能用（2 次额度）', vc2.status === 200, JSON.stringify(vc2.data));
const email3 = `quiz-test3-${Date.now()}@example.com`;
const rc3 = await call('POST', '/api/auth/request-code', { email: email3 }, { noCookie: true });
const vc3 = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email3).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email: email3, code: rc3.data.devCode, invite }, { noCookie: true });
ok('额度用完后被拒', vc3.status === 400 && /用完/.test(vc3.data.error), JSON.stringify(vc3.data));
await admin('POST', '/invites/disable', { code: invite });

console.log('== 权重抽样');
const wpool = [{ id: 'lo', weight: 1 }, { id: 'hi', weight: 9 }];
let hiN = 0;
for (let i = 0; i < 400; i++) if (weightedSample(wpool, 1)[0].id === 'hi') hiN++;
ok(`权重 9 的题明显更容易被抽到（400 次抽中 ${hiN} 次）`, hiN > 280, `${hiN}/400`);
ok('不放回：抽 2 道只有 2 道', weightedSample([{ weight: 1 }, { weight: 2 }, { weight: 3 }], 2).length === 2);
ok('权重缺省 / 非法时按 1 算', weightedSample([{ weight: 0 }, { weight: 'x' }, { weight: null }], 3).length === 3);

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

