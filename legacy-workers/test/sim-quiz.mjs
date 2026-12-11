import './dev-admin.mjs';
import { launch, newPage, closeAll } from './_browser.mjs';
// 模拟答题演示页 /sim.html 的真 Chrome 冒烟：node test/sim-quiz.mjs（需本地 8787）
// 验证：自选 / 必答 / 必定出现 组卷、分数判及格、页面只读一次 /api/config、不写 localStorage、不建账号。
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

const adminPost = body => fetch(BASE + '/admin/api/config', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

const { chrome } = await launch("sim-quiz");
const __p = await newPage();
const { sendS } = __p;
const { ws } = __p;
const requests = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.method === 'Network.requestWillBeSent' && m.params?.request?.url) requests.push(m.params.request.url);
});

const ev = async expr => (await sendS('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
const go = async url => { await sendS('Page.navigate', { url }); await sleep(1500); };
const waitFor = async (expr, ms = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(200); }
  return false;
};
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};
const click = sel => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`);

async function answerAll(correct = true) {
  const paper = await ev('window.__SIM_STATE.paper');
  const idx = paper.map(q => (correct ? q.a : (q.a + 1) % q.opts.length));
  for (let i = 0; i < paper.length; i++) {
    await ev(`(()=>{const opts=document.querySelectorAll('input[name=opt]'); opts[${idx[i]}].click(); return true;})()`);
    await sleep(100);
    await click('#next');
    await sleep(200);
  }
  return paper;
}

/* 1. 页面打开：读到站点配置 + 四个方向 + 多选 UI */
await go(`${BASE}/sim.html`);
ok('标题是模拟答题', (await ev('document.title')).includes('模拟'));
ok('有「演示」标记', (await ev('document.body.innerText')).includes('不建账号'));
ok('选方向页出现五个方向', await waitFor("document.querySelectorAll('[data-theme]').length === 5"));
ok('有全选 / 清空按钮', (await ev("!!document.querySelector('#sall') && !!document.querySelector('#snone')")));
ok('未选方向时开始按钮禁用', (await ev("document.querySelector('#sstart').disabled")) === true);
ok('按后台配置显示自选 / 必答 / 及格分', (await ev('document.body.innerText')).includes('自选 5 道 + 必答 0 道，及格 4 分'));
await shot('sim-0.png');

/* 2. 选医疗向 → 组卷：1 道必定出现 + 5 道自选（必答后台设为 0） */
await click('[data-theme="med"]');
await sleep(200);
ok('选中方向后开始按钮可用', (await ev("document.querySelector('#sstart').disabled")) === false);
await click('#sstart');
await sleep(400);
const paper1 = await ev('window.__SIM_STATE.paper');
ok('演示卷 6 道（必定出现 1 + 自选 5）', paper1.length === 6, JSON.stringify(paper1.map(q => q.kind + ':' + q.score)));
ok('含 1 道分值 2 的必定出现题', paper1.filter(q => q.kind === 'fixed' && q.score === 2).length === 1);
ok('进入第 1 / 6 题', (await ev('document.body.innerText')).includes('第 1 / 6 题'));
ok('进度点 6 个', (await ev("document.querySelectorAll('.quizbar .dots i').length")) === 6);
await shot('sim-1.png');

/* 3. 全对 → 按分数判通过 */
const total1 = paper1.reduce((n, q) => n + (q.score || 1), 0);
await answerAll(true);
ok('出现判分结果', (await waitFor("document.body.innerText.includes('判分结果')")) === true);
ok(`全对通过：${total1} / ${total1} 分`, (await ev('document.body.innerText')).includes(`通过：${total1} / ${total1} 分`));
ok('结果页有逐题解析', (await ev("document.querySelectorAll('.sim-list .q').length")) === 6);
await shot('sim-2.png');

/* 4. 填资料 → 完成 */
await click('#tome');
await sleep(400);
ok('进入模拟填资料', (await ev('document.body.innerText')).includes('模拟填资料'));
await click('#pf button.btn');
await sleep(200);
ok('空昵称被拦', (await ev('document.body.innerText')).includes('昵称是必填的'));
await ev("document.querySelector('#nick').value='测试不存在的账号'; document.querySelector('#city').value='上海'; document.querySelector('#pf button.btn').click()");
await sleep(400);
ok('完成页出现', (await waitFor("document.body.innerText.includes('模拟完成')")) === true);
ok('明确说明没创建账号', (await ev('document.body.innerText')).includes('没有创建账号'));
ok('没有写 localStorage', (await ev('localStorage.length')) === 0);
await shot('sim-3.png');

/* 5. 只读了一次 /api/config，没有别的接口调用 */
const apiCalls = requests.filter(u => u.includes('/api/'));
ok('只请求了 /api/config', apiCalls.length === 1 && apiCalls[0].includes('/api/config'), JSON.stringify(apiCalls));

/* 6. 失败分支：全选错 → 差一点 → 换一组还能答 */
await go(`${BASE}/sim.html`);
ok('失败分支：页面就绪', await waitFor("document.querySelectorAll('[data-theme]').length === 5"));
await click('[data-theme="slang"]');
await click('#sstart');
await sleep(400);
await answerAll(false);
ok('全错显示差一点', (await ev('document.body.innerText')).includes('差一点'));
ok('有换一组按钮', (await ev("!!document.querySelector('#again')")) === true);
await click('#again');
await sleep(400);
ok('换一组回到第 1 题', (await ev('document.body.innerText')).includes('第 1 / 6 题'));

/* 7. 后台改设置：自选 2 + 必答 1 + 及格 2 分 → 演示页跟着变 */
await adminPost({ gate_optional: 2, gate_required: 1, gate_pass_score: 2 });
try {
  await go(`${BASE}/sim.html`);
  ok('改配置后页面就绪', await waitFor("document.querySelectorAll('[data-theme]').length === 5"));
  ok('页面显示新配置', (await ev('document.body.innerText')).includes('自选 2 道 + 必答 1 道，及格 2 分'));
  await click('[data-theme="med"]');
  await click('#sstart');
  await sleep(400);
  const paper2 = await ev('window.__SIM_STATE.paper');
  ok('新卷 4 道（固定 1 + 必答 1 + 自选 2）', paper2.length === 4, JSON.stringify(paper2.map(q => q.kind)));
  ok('必答题和必定出现题都在', paper2.some(q => q.kind === 'required') && paper2.some(q => q.kind === 'fixed'));
  await answerAll(true);
  ok('按新配置判通过（分数制）', (await waitFor("document.body.innerText.includes('判分结果')")) === true && (await ev('document.body.innerText')).includes('通过：'));
} finally {
  await adminPost({ gate_optional: 5, gate_required: 0, gate_pass_score: 4 });
}

/* 8. 多选：挑两个方向 → 题目从两边混合抽 */
await go(`${BASE}/sim.html`);
await waitFor("document.querySelectorAll('[data-theme]').length === 5");
await click('[data-theme="med"]');
await click('[data-theme="anime"]');
await sleep(150);
ok('多选两个方向计数为 2', (await ev("document.querySelector('#scount').textContent")) === '2');
await click('#sstart');
await sleep(400);
ok('多选也能出题', (await ev('document.body.innerText')).includes('第 1 / 6 题'));
ok('方向徽章显示两个方向', (await ev("document.body.innerText")).includes('医疗向 + 二次元'));

/* 9. 登录页入口 */
await go(`${BASE}/#/login`);
ok('登录页有模拟答题入口', (await ev('!!document.querySelector(\'a[href="/sim.html"]\')')) === true);

console.log(`\nsim-quiz: ${pass} passed, ${fail} failed`);
await closeAll();
process.exit(fail ? 1 : 0);
