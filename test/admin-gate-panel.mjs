// 注册准入答题（卷子设置）在「题库管理」页的 UI 测试。
// node test/admin-gate-panel.mjs（需本地 8787 的 wrangler dev，DEV_MODE=1）
import fs from 'node:fs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
import { mintAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { chrome, errors } = await launch("admin-gate-panel");
const __p = await newPage();
const { sendS, evaluate } = __p;
const { cookie } = mintAdmin('gatemove', 'uitest-pass-123');
await sendS('Network.setCookie', { name: 'asid', value: cookie.slice('asid='.length), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });

/* ---------- 站点设置页不该再有卷子设置 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#settings' });
ok('设置页加载', await waitFor("!!document.querySelector('#cfg') && !!document.querySelector('#notice')"));
ok('设置页已无卷子设置', !(await evaluate("!!document.querySelector('#gatecfg')")));
ok('设置页已无抽题输入框', !(await evaluate("!!document.getElementById('g_optional') || !!document.getElementById('g_pass')")));

/* ---------- 题库页有卷子设置，且能保存 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#quiz' });
ok('题库页加载卷子设置面板', await waitFor("!!document.querySelector('#gatecfg')"));
const vals = await evaluate("['g_optional','g_required','g_pass'].map(id=>document.getElementById(id)?.value).join(',')");
ok('三个输入框有值（自选/必答/及格分）', /^\d+,\d+,\d+$/.test(vals), vals);
ok('必定出现题只读显示', (await evaluate("document.getElementById('g_fixed').value")).includes('道'));
const sum = await evaluate("document.getElementById('gsum').textContent");
ok('实时换算题量 / 满分 / 及格', sum.includes('满分') && sum.includes('及格') && sum.includes('必定出现'), sum);

// 打开详情并截图
await evaluate("document.querySelector('#gatecfg').closest('details').open = true");
await sleep(400);
const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('test/admin-quiz-gate.png', Buffer.from(data, 'base64'));

const before = await (await fetch(BASE + '/api/config')).json();
await evaluate(`(()=>{document.querySelector('#g_optional').value='1';document.querySelector('#g_required').value='1';document.querySelector('#g_pass').value='2';document.querySelector('#gatecfg').requestSubmit();})()`);
ok('保存出现提示', await waitFor("document.querySelector('.callout.good')?.textContent.includes('卷子设置已保存')", 8000), await evaluate("document.querySelector('.err')?.textContent || ''"));
const after = await (await fetch(BASE + '/api/config')).json();
ok('保存写进站点配置', after.gateOptional === 1 && after.gateRequired === 1 && after.gatePassScore === 2, JSON.stringify(after));

// 恢复原来的值
await fetch(BASE + '/admin/api/config', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ gate_optional: before.gateOptional, gate_required: before.gateRequired, gate_pass_score: before.gatePassScore }),
});
const restored = await (await fetch(BASE + '/api/config')).json();
ok('已恢复原值', restored.gateOptional === before.gateOptional && restored.gateRequired === before.gateRequired && restored.gatePassScore === before.gatePassScore, JSON.stringify(restored));

ok('无 JS 异常', errors.length === 0, errors.slice(0, 2).join(' | '));

console.log(`\n${okN} passed, ${badN} failed`);
await closeAll();
setTimeout(() => process.exit(badN ? 1 : 0), 300);
