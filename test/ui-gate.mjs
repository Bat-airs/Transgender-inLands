import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 真浏览器（Chrome headless + CDP）走一遍：邀请码注册 → 一题一题准入（含「不知道」）→ 填资料 → 题库练习
// 用法：node test/ui-gate.mjs   需要本地 8787 端口的 wrangler dev
import { rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 后台发一个邀请码 ---------- */
const invRes = await fetch(BASE + '/admin/api/invites/create', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ max_uses: 1, days: 1, note: 'UI 测试' }),
});
const invite = (await invRes.json()).code;
if (!invite) { console.error('邀请码没生成'); process.exit(2); }

/* ---------- 起 Chrome ---------- */
const { chrome } = await launch("ui-gate");
const __p = await newPage();
const { sendS, evaluate } = __p;
/* ---------- 造一个新账号（走 API 拿 cookie，注册带邀请码） ---------- */
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
const email = `ui-test-${Date.now()}@example.com`;
const rc = await (await fetch(BASE + '/api/auth/request-code', {
  method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP }, body: JSON.stringify({ email }),
})).json();
const vres = await fetch(BASE + '/api/auth/verify-code', {
  method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP }, body: JSON.stringify({ handle: 'u' + email.replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.devCode, invite }),
});
const sc = vres.headers.get('set-cookie');
ok('带邀请码注册成功', vres.status === 200 && !!sc, String(vres.status));
const sid = sc.split(';')[0].split('=')[1];
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });

/* ---------- 1. 准入测试：先选方向（可多选）→ 一题一题做，第 1 题选「不知道」 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/gate' });
ok('入站先让你选方向（5 个卡片）', await waitFor("document.querySelectorAll('.theme-pick .theme-card').length === 5"));
ok('方向里有「圈内黑话」', (await evaluate("document.querySelector('.theme-pick').textContent")).includes('圈内黑话'));
ok('方向里有「跨性别文化」', (await evaluate("document.querySelector('.theme-pick').textContent")).includes('跨性别文化'));
ok('方向里有「二次元」', (await evaluate("document.querySelector('.theme-pick').textContent")).includes('二次元'));
ok('选方向页显示卷子组成和及格分', (await evaluate('document.body.textContent')).includes('卷子组成：自选 5 + 必答 0') && (await evaluate('document.body.textContent')).includes('及格 4 分'));
await shot('gate-theme-pick.png');
await evaluate("document.querySelector('[data-theme=med]').click(); document.querySelector('[data-theme=anime]').click(); document.querySelector('#gstart').click()");
ok('多选方向后进入答题', await waitFor("document.querySelectorAll('#gstep .q').length === 1"));
ok('页面显示当前方向（两个方向拼起来）', (await evaluate("document.body.textContent")).includes('方向：医疗向 + 二次元'));
await evaluate("document.querySelector('#gt-switch').click()");
ok('「换方向」回到选择页', await waitFor("document.querySelectorAll('.theme-pick .theme-card').length === 5"));
await evaluate("document.querySelector('[data-theme=slang]').click(); document.querySelector('#gstart').click()");
ok('换成圈内黑话后重新发卷子', await waitFor("document.querySelectorAll('#gstep .q').length === 1"));
ok('页面显示「圈内黑话」', (await evaluate("document.body.textContent")).includes('圈内黑话'));
ok('准入页一次只显示 1 题', await waitFor("document.querySelectorAll('#gstep .q').length === 1"));
ok('进度显示第 1 / 5 题', (await evaluate("document.querySelector('.quizbar').textContent")).includes('1 / 5'));
ok('有「不知道，跳过」按钮', await evaluate("!!document.querySelector('#dunno')"));
ok('每题显示分值', (await evaluate("document.querySelector('#gstep .qmeta')?.textContent || ''")).includes('分'));
await shot('gate-1.png');

// 卷子里的题可能来自后台导入（不在 src/quiz.js 的 QUIZ 里），所以正解直接查本地 D1，
// 按题干文字对齐页面上的题（选项会被打乱，题干的文字不变）。
const BANK = rows("SELECT q, type, opts, answer FROM quiz_questions WHERE status = 'active'")
  .map(r => ({ q: r.q, type: r.type, opts: JSON.parse(r.opts || '[]'), answer: JSON.parse(r.answer || '[]') }));
const correctTextsOf = row => (row.type === 'multi' ? row.answer : [row.answer[0]]).map(i => row.opts[i]).filter(t => t !== undefined);

let unknownUsed = false;
for (let i = 0; i < 5; i++) {
  const q = JSON.parse(await evaluate(`(()=>{const q=document.querySelector('#gstep .q');return JSON.stringify({stem:q.querySelector('.qh .rich')?.textContent||'',opts:[...q.querySelectorAll('.opt span')].map(s=>s.textContent)})})()`));
  ok(`第 ${i + 1} 题只显示这一题（${q.opts.length} 个选项）`, q.opts.length >= 2);
  if (i === 0) {
    await evaluate("document.querySelector('#dunno').click()");
    unknownUsed = true;
  } else {
    const row = BANK.find(r => r.q === q.stem) ||
      BANK.find(r => r.opts.length === q.opts.length && r.opts.every(o => q.opts.includes(o)) && correctTextsOf(r).every(t => q.opts.includes(t)));
    const want = row ? correctTextsOf(row) : [];
    const clicked = want.length ? await evaluate(`(()=>{const want=${JSON.stringify(want)};for(const t of want){const el=[...document.querySelectorAll('#gstep .opt span')].find(s=>s.textContent===t);if(!el)return -1;el.closest('label').querySelector('input').click();}document.querySelector('#next').click();return want.length;})()`) : -1;
    ok(`第 ${i + 1} 题点选正确答案并下一题`, clicked > 0, row ? '' : '页面上的题在库里找不到：' + q.stem.slice(0, 40));
  }
  await sleep(150);
}
ok('用了「不知道」跳过第 1 题', unknownUsed);
ok('提交后显示通过（不知道 1 题，对 4 题）', await waitFor("document.querySelector('#gresult').textContent.includes('通过')", 10000), await evaluate("document.querySelector('#gresult').textContent.slice(0,140)"));
ok('结果按分数显示', (await evaluate("document.querySelector('#gresult').textContent")).includes('分'));
ok('结果里「不知道」如实显示', (await evaluate("document.querySelector('#gresult').textContent")).includes('不知道'));
await shot('gate-2.png');

/* ---------- 1.5 清空 sessionStorage 再进来（相当于关标签页重开）：不该再弹答题 ---------- */
await evaluate("sessionStorage.clear()");
await sendS('Page.navigate', { url: BASE + '/#/me/edit' });
ok('新会话（无令牌）也能直接显示资料表单', await waitFor("!!document.querySelector('#pf')", 10000));
ok('没有重新弹出答题界面', !(await evaluate("!!document.querySelector('#gstep')")));

/* ---------- 2. 填资料（带令牌） ---------- */
await sendS('Page.navigate', { url: BASE + '/#/me/edit' });
ok('资料表单出现', await waitFor("!!document.querySelector('#pf')"));
await evaluate(`(()=>{const v=(id,val)=>{const el=document.querySelector('#'+id); if(!el) throw new Error('missing '+id); el.value=val;};
  v('f-nickname','测试乙'); v('f-city','北京');
  v('f-contact-type','qq'); v('f-contact','123456');
  v('f-bio','这是一个 UI 测试账号。');
  document.querySelector('#pfsave').click();})()`);
ok('弹公开确认框', await waitFor("document.querySelector('#site-dlg').open === true", 5000));
await evaluate("document.querySelector('#site-dlg [data-ok]').click()");
ok('保存成功', await waitFor("document.querySelector('#pfmsg').textContent.includes('已保存')", 10000), await evaluate("document.querySelector('#pfmsg').textContent"));
await shot('me-saved.png');

/* ---------- 3. 题库练习接口（练习页本身只给管理员，普通界面在 admin-ui 里测） ---------- */
const total = await (await fetch(BASE + '/api/quiz/questions', { headers: { cookie: 'sid=' + sid } })).json();
ok(`练习接口返回 ${total.total} 题`, total.total > 0, String(total.total));
ok('接口不下发答案字段', total.questions.every(q => q.answer === undefined));
ok('每题至少 2 个选项', total.questions.every(q => Array.isArray(q.opts) && q.opts.length >= 2));

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));
await closeAll();
process.exit(badN ? 1 : 0);

