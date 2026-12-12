import './dev-admin.mjs';
// 题型 / 编辑 / 导入 / 富文本数据接口测试：node test/quiz-types.mjs（需本地 8787 的 wrangler dev）
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let cookie = '';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);   // 测试专用假 IP，避免本机发码配额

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
const TAG = '题型' + Date.now().toString().slice(-6);   // 每次跑用不同题干，避免撞上上次没清掉的题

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

console.log('== 五种题型：创建与校验');
const single = await make({ cat: 'med', type: 'single', q: TAG + '题型测试：补佳乐的有效成分是？', opts: ['雌二醇', '戊酸雌二醇', '炔雌醇'], a: 1, why: '补佳乐是戊酸雌二醇片。' });
ok('单选创建', single.status === 200, JSON.stringify(single.data));
const multi = await make({ cat: 'aa', type: 'multi', q: TAG + '题型测试：下面哪些属于雌激素？', opts: ['雌二醇', '黄体酮', '睾酮', '戊酸雌二醇'], answer: [0, 3], why: '雌二醇和戊酸雌二醇都是雌激素。' });
ok('多选创建', multi.status === 200, JSON.stringify(multi.data));
const bool = await make({ cat: 'test', type: 'bool', q: TAG + '题型测试：抽血前可以在采血侧手臂涂凝胶。', answer: 'false', why: '采血前不要在采血手臂用药。' });
ok('判断创建（false -> 错误）', bool.status === 200, JSON.stringify(bool.data));
const fill = await make({ cat: 'med', type: 'fill', q: TAG + '题型测试（填空）：补佳乐的有效成分是？', answer: ['戊酸雌二醇', 'Estradiol valerate'], why: '补佳乐是戊酸雌二醇片。' });
ok('填空创建', fill.status === 200, JSON.stringify(fill.data));
const sub = await make({ cat: 'care', type: 'sub', q: TAG + '题型测试：开始 HRT 前最该先确认什么？', answer: '先做基础检查并咨询医生，确认没有禁忌症。', why: '参考：先检查肝肾功能、血常规、凝血，并确认没有禁忌症。' });
ok('主观题创建', sub.status === 200, JSON.stringify(sub.data));

const back = await admin('GET', '/quiz');
const byId = new Map((back.data.questions || []).map(q => [q.id, q]));
const q1 = byId.get(single.data.id), q2 = byId.get(multi.data.id), q3 = byId.get(bool.data.id), q4 = byId.get(fill.data.id), q5 = byId.get(sub.data.id);
ok('后台列表带题型与答案', q1?.type === 'single' && q2?.type === 'multi' && q3?.answer?.[0] === 1 && q4?.answer?.length === 2 && q5?.type === 'sub' && q5?.answersText?.[0]?.includes('禁忌症'));
ok('按题型筛选', (await admin('GET', '/quiz?type=multi')).data.questions.every(q => q.type === 'multi'));

const badMulti = await admin('POST', '/quiz/create', { cat: 'med', type: 'multi', q: '坏题：多选只有一个答案', opts: ['a1', 'b2', 'c3'], answer: [0], why: '解析够五个字。' });
ok('多选少于 2 个正确答案被拒', badMulti.status === 400, JSON.stringify(badMulti.data));
const badFill = await admin('POST', '/quiz/create', { cat: 'med', type: 'fill', q: '坏题：填空没有答案', answer: [], why: '解析够五个字。' });
ok('填空没有答案被拒', badFill.status === 400, JSON.stringify(badFill.data));
const badSub = await admin('POST', '/quiz/create', { cat: 'med', type: 'sub', q: '坏题：主观题没有参考答案', answer: '', why: '解析够五个字。' });
ok('主观题没有参考答案被拒', badSub.status === 400, JSON.stringify(badSub.data));
const badBool = await admin('POST', '/quiz/create', { cat: 'med', type: 'bool', q: '坏题：判断题答案乱写', answer: '随便', why: '解析够五个字。' });
ok('判断题错误答案被拒', badBool.status === 400, JSON.stringify(badBool.data));

console.log('== 富文本题干原样保存');
const seven = await make({ cat: 'med', type: 'multi', q: TAG + ' 七个选项：下面哪些属于雌激素？', opts: ['雌二醇', '黄体酮', '睾酮', '炔雌醇', '雌酮', '口服雌二醇', '戊酸雌二醇'], answer: [0, 6], why: '雌二醇和戊酸雌二醇都是雌激素。' });
ok('七个选项的多选能创建', seven.status === 200, JSON.stringify(seven.data));
const rich = await make({ cat: 'med', type: 'single', q: TAG + ' **粗体**题干，带 `代码`、列表和 ^上标^', opts: ['- 选项一', '- 选项二', '1. 选项三'], a: 0, why: '解析里也能写 **粗体** 和 [链接](https://mtf.wiki/)。' });
ok('带格式的题能保存', rich.status === 200, JSON.stringify(rich.data));
ok('后台返回原文（渲染在前端）', (await admin('GET', '/quiz?q=粗体')).data.questions.some(q => q.id === rich.data.id && q.q.includes('**粗体**')));

console.log('== 注册一个账号做练习判分');
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: '题型测试' });
const email = `types-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
ok('注册成功', vc.status === 200 && cookie.startsWith('sid='), JSON.stringify(vc.data));

const ans = (id, choice) => call('POST', '/api/quiz/answer', { id, choice });
ok('单选判对', (await ans(single.data.id, '戊酸雌二醇')).data?.ok === true);
ok('多选题全对', (await ans(multi.data.id, ['雌二醇', '戊酸雌二醇'])).data?.ok === true);
ok('多选题漏选判错', (await ans(multi.data.id, ['雌二醇'])).data?.ok === false);
ok('判断题判对', (await ans(bool.data.id, '错误')).data?.ok === true && (await ans(bool.data.id, '正确')).data?.ok === false);
const fillOk = await ans(fill.data.id, ' 戊酸雌二醇。 ');
ok('填空题忽略空格与标点', fillOk.data?.ok === true, JSON.stringify(fillOk.data));
ok('填空题大小写/英文答案', (await ans(fill.data.id, 'estradiol valerate')).data?.ok === true);
const subAns = await ans(sub.data.id, '先检查身体，问医生能不能开始。');
ok('主观题不判对错，返回参考答案', subAns.data?.subjective === true && subAns.data?.ok === false && subAns.data?.ref?.includes('禁忌症'), JSON.stringify(subAns.data));
ok('主观题空答案也收（练习不强制）', (await ans(sub.data.id, '')).status === 200);
ok('七个选项的多选判分', (await ans(seven.data.id, ['雌二醇', '戊酸雌二醇'])).data?.ok === true);

console.log('== 准入抽题：不含主观题');
const paper = await call('GET', '/api/quiz/gate');
ok('抽到 5 题', paper.data?.need === true && paper.data.questions.length === 5);
ok('准入题型只有可判分的四种', paper.data.questions.every(q => ['single', 'multi', 'bool', 'fill'].includes(q.type)), JSON.stringify(paper.data.questions.map(q => q.type)));
ok('多选题带 type 字段', paper.data.questions.every(q => !!q.type));

const drawn = paper.data.questions[0];
const full = (await admin('GET', '/quiz?q=' + encodeURIComponent(drawn.q.slice(0, 8)))).data.questions.find(x => x.id === drawn.id);
if (full) {
  const upd = await admin('POST', '/quiz/update', {
    id: full.id, cat: full.cat, type: full.type, q: full.q + '（临时改）', opts: full.opts, answer: full.answer,
    why: full.why, src_name: full.src[0], src_url: full.src[1],
  });
  ok('编辑在用题目立即生效', upd.status === 200, JSON.stringify(upd.data));
  const stale = await call('POST', '/api/quiz/gate', { answers: {}, paper: paper.data.paper });
  ok('改题后在途卷子作废（409）', stale.status === 409, JSON.stringify(stale.data));
  await admin('POST', '/quiz/update', {
    id: full.id, cat: full.cat, type: full.type, q: full.q, opts: full.opts, answer: full.answer,
    why: full.why, src_name: full.src[0], src_url: full.src[1],
  });
}

console.log('== 编辑题目');
const edit = await admin('POST', '/quiz/update', {
  id: single.data.id, cat: 'med', type: 'single', q: TAG + '题型测试（改过）：补佳乐的有效成分是？',
  opts: ['雌二醇', '戊酸雌二醇', '炔雌醇'], answer: [2], why: '改过的解析：补佳乐是戊酸雌二醇片。', src_name: '自测', src_url: '',
});
ok('编辑成功', edit.status === 200, JSON.stringify(edit.data));
const after = (await admin('GET', '/quiz')).data.questions.find(q => q.id === single.data.id);
ok('编辑后内容已更新', after.q.includes('改过') && after.answer[0] === 2 && after.why.includes('改过的解析'));
ok('编辑后判分按新答案', (await ans(single.data.id, '炔雌醇')).data?.ok === true && (await ans(single.data.id, '戊酸雌二醇')).data?.ok === false);
const dup = await admin('POST', '/quiz/update', { id: multi.data.id, cat: 'aa', type: 'multi', q: after.q, opts: ['x1', 'x2'], answer: [0, 1], why: '解析够五个字。' });
ok('改成和别的题一样被拒', dup.status === 409, JSON.stringify(dup.data));

console.log('== 批量导入');
const impJson = await admin('POST', '/quiz/import', {
  format: 'json',
  text: JSON.stringify([
    { cat: 'med', type: 'single', q: TAG + '导入题一：补佳乐的有效成分是？', opts: ['雌二醇', '戊酸雌二醇', '炔雌醇'], a: 1, why: '导入解析一。' },
    { cat: 'med', type: 'multi', q: TAG + '导入题二：坏的多选', opts: ['a1', 'b2'], answer: [0], why: '导入解析二。' },
  ]),
});
ok('JSON 导入：好的进、坏的报错', impJson.data?.imported === 1 && impJson.data.errors.length === 1, JSON.stringify(impJson.data));
impJson.data?.ids?.forEach(id => created.push(id));

const impCsv = await admin('POST', '/quiz/import', {
  format: 'csv',
  text: [
    'cat,type,q,opt1,opt2,opt3,opt4,answer,why,src_name,src_url',
    'med,single,CSV 导入题：补佳乐的有效成分是？,雌二醇,戊酸雌二醇,炔雌醇,结合雌激素,B,CSV 解析够五个字。,来源,https://mtf.wiki/',
    'test,bool,CSV 导入题：抽血前可以在采血手臂涂凝胶。,,,,,B,CSV 判断题解析。,监测,',
    'med,sub,CSV 导入主观题：HRT 前最该确认什么？,,,,,先做基础检查并问医生。,CSV 主观题参考答案。,HRT,',
    'med,fill,CSV 导入填空题：补佳乐有效成分是？,,,,,戊酸雌二醇,CSV 填空解析。,雌二醇,',
  ].join('\n').replace(/CSV 导入/g, TAG + ' CSV 导入'),
});
ok('CSV 导入 4 道', impCsv.data?.imported === 4 && impCsv.data.errors.length === 0, JSON.stringify(impCsv.data));
impCsv.data?.ids?.forEach(id => created.push(id));
const csvTypes = (await admin('GET', '/quiz?status=pending')).data.questions.filter(q => impCsv.data.ids.includes(q.id)).map(q => q.type).sort();
ok('CSV 四种题型解析正确', JSON.stringify(csvTypes) === JSON.stringify(['bool', 'fill', 'single', 'sub']), JSON.stringify(csvTypes));
const fileBad = await admin('POST', '/quiz/import', { format: 'json', text: '{"questions": "nope"}' });
ok('坏 JSON 给出解析错误', fileBad.status === 400, JSON.stringify(fileBad.data));

console.log('== 自定义分类 / 配图');
const img1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const custom = await make({ cat: '声音训练', type: 'single', q: TAG + '自定义分类题：练声前先做什么？', opts: ['热身', '直接飙高音', '憋气'], a: 0, why: '先热身再练声。', img: img1 });
ok('自定义分类创建成功', custom.status === 200, JSON.stringify(custom.data));
const catList = (await admin('GET', '/quiz')).data.cats || {};
ok('后台分类下拉包含新分类', catList['声音训练'] === '声音训练', JSON.stringify(catList));
const customBack = (await admin('GET', '/quiz?cat=' + encodeURIComponent('声音训练'))).data.questions.find(q => q.id === custom.data.id);
ok('配图原样存回', customBack?.img === img1);
const prac = await call('GET', '/api/quiz/questions?cat=' + encodeURIComponent('声音训练'));
const pq = (prac.data.questions || []).find(q => q.id === custom.data.id);
ok('练习题接口带配图', pq?.img === img1, JSON.stringify(prac.data).slice(0, 120));
const updImg = await admin('POST', '/quiz/update', { id: custom.data.id, cat: '声音训练', type: 'single', q: custom.data.id + '自定义分类题：练声前先做什么（改）？', opts: ['热身', '直接飙高音', '憋气'], a: 0, why: '先热身再练声。', img: '' });
ok('编辑时能去掉图片', updImg.status === 200 && (await admin('GET', '/quiz?cat=' + encodeURIComponent('声音训练'))).data.questions.find(q => q.id === custom.data.id)?.img === '', JSON.stringify(updImg.data));
const badImg = await admin('POST', '/quiz/create', { cat: 'med', type: 'single', q: '坏题：图片不是 data URL', opts: ['a1', 'b2'], a: 0, why: '解析够五个字。', img: 'https://example.com/a.png' });
ok('非 data URL 图片被拒', badImg.status === 400, JSON.stringify(badImg.data));
const bigImg = await admin('POST', '/quiz/create', { cat: 'med', type: 'single', q: '坏题：图片太大', opts: ['a1', 'b2'], a: 0, why: '解析够五个字。', img: 'data:image/png;base64,' + 'A'.repeat(400001) });
ok('超大图片被拒', bigImg.status === 400, JSON.stringify(bigImg.data));

console.log('== 清理');
for (const id of created) {
  await admin('POST', '/quiz/review', { id, approve: false });   // 待审核 -> 已驳回
  await admin('POST', '/quiz/status', { id, status: 'off' });      // 在用 -> 已下架
  await admin('POST', '/quiz/delete', { id });
}
await admin('POST', '/invites/disable', { code: inv.data.code });
ok('测试题已清理', (await admin('GET', '/quiz')).data.questions.every(q => !created.includes(q.id)));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

