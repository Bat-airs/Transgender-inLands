import './dev-admin.mjs';
// 回归：准入测试「答过就不再拦」
// 复现路径：新号答完 5 题 → 关闭标签页（sessionStorage 里的令牌没了）→ 再来填资料
// 期望：服务端记得这次通过，个人资料照常能保存，不再弹答题页。
// 用法：node test/gate-memory.mjs   需要本地 8787 端口的 wrangler dev
import { QUIZ } from '../src/quiz.js';
import { gateAnswers } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const byQ = new Map(QUIZ.map(q => [q.q, q]));
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);
const jfetch = async (path, opts = {}) => {
  const r = await fetch(BASE + path, { ...opts, headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(opts.headers || {}) } });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, cookie: r.headers.get('set-cookie') };
};

/* ---------- 1. 新号注册（带邀请码） ---------- */
const inv = await jfetch('/admin/api/invites/create', { method: 'POST', body: JSON.stringify({ max_uses: 1, days: 1, note: 'gate-memory 测试' }) });
const email = `gate-memory-${Date.now()}@example.com`;
const rc = await jfetch('/api/auth/request-code', { method: 'POST', body: JSON.stringify({ email }) });
ok('发验证码', rc.status === 200 && !!rc.data.devCode, JSON.stringify(rc.data));
const vc = await jfetch('/api/auth/verify-code', { method: 'POST', body: JSON.stringify({ handle: 'u' + email.replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code }) });
ok('注册登录', vc.status === 200 && !!vc.cookie, String(vc.status));
const cookie = vc.cookie.split(';')[0];

// 顺手测一下：没通过的人在保存资料前会被拦住
const first = await jfetch('/api/me/profile', { method: 'PUT', headers: { cookie }, body: JSON.stringify({ nickname: '闸门测试', city: '北京', contacts: [{ type: 'qq', value: '10001' }], consent: true }) });
ok('未通过准入时保存资料被拦（403）', first.status === 403, String(first.status));

/* ---------- 2. 答准入测试前先看一眼状态 ---------- */
const me1 = await jfetch('/api/me', { headers: { cookie } });
ok('新号 gatePassed=false', me1.data.gatePassed === false, String(me1.data.gatePassed));

/* ---------- 3. 答 5 题（答案从库里反查，题库含后台投稿的 u-xxx） ---------- */
const gate = await jfetch('/api/quiz/gate', { headers: { cookie } });
ok('需要答题', gate.data.need === true, JSON.stringify(gate.data.need));
// 题面选项顺序被打乱，按题干文字对回原题会漏掉库里投稿的题，
// 所以直接用 im-session 的 gateAnswers（查 quiz_questions 的 opts/answer）
const answers = {};
let matched = 0;
for (const q of gate.data.questions) {
  const orig = byQ.get(q.q);
  const idx = gateAnswers([q])[q.id];
  const hit = q.opts[idx];
  // 记录命中数只用于诊断；真正提交的是服务端认可的选项文字
  answers[q.id] = hit ?? '__unknown__';
  if (orig || hit !== undefined) matched++;
}
ok(`题目匹配到 ${matched}/${gate.data.questions.length}`, matched >= 4, `matched=${matched}`);
const res = await jfetch('/api/quiz/gate', { method: 'POST', headers: { cookie }, body: JSON.stringify({ answers, paper: gate.data.paper }) });
ok('答完通过', res.data.passed === true, `correct=${res.data.correct}/${res.data.total}`);

/* ---------- 4. 模拟「关掉标签页再来」：不带令牌保存资料 ---------- */
const again = await jfetch('/api/quiz/gate', { headers: { cookie } });
ok('再来时不再需要答题', again.data.need === false, JSON.stringify(again.data));
const me2 = await jfetch('/api/me', { headers: { cookie } });
ok('gatePassed 变成 true', me2.data.gatePassed === true, String(me2.data.gatePassed));
const save = await jfetch('/api/me/profile', {
  method: 'PUT', headers: { cookie },
  body: JSON.stringify({ nickname: '闸门测试', city: '北京', contacts: [{ type: 'qq', value: '10001' }], consent: true }),
});
ok('不带令牌也能保存资料（200）', save.status === 200, `${save.status} ${JSON.stringify(save.data)}`);
const me3 = await jfetch('/api/me', { headers: { cookie } });
ok('资料保存后昵称已写入', me3.data.nickname === '闸门测试', String(me3.data.nickname));

console.log(`\n== ${okN} passed, ${badN} failed`);
process.exit(badN ? 1 : 0);

