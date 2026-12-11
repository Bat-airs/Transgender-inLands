// 后台审核中心 + 影子封禁 + 信誉分 的 UI 测试。
// 用法：node test/admin-review-ui.mjs   需要本地 8787 的 wrangler dev（DEV_MODE=1）
//
// 这一套盯三件容易悄悄坏掉的事：
// 1. 审核中心的 tab、全选、批量按钮真的连到 /review/batch（不是画着好看）；
// 2. 影子封禁 / 信誉分 的页面真的渲染出来（后端早就有路由，UI 是后来补的）；
// 3. 老地址 #queue 还能落到审核中心的资料 tab（书签和文档里到处是这个链接）。
import './dev-admin.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { launch, newPage, waitFor, shot, closeAll, sleep } from './_browser.mjs';
import { mintAdmin, sql, rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const { chrome, errors } = await launch('admin-review-ui');
const __p = await newPage();
const { sendS, evaluate } = __p;
const shot2 = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

const { cookie: asid } = mintAdmin('rvuitest', 'rv-uitest-123');
await sendS('Network.enable');
await sendS('Network.setCookie', { name: 'asid', value: asid.slice('asid='.length), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });

// 造一条待审题目，用完删掉。资料那条用库里已有的 test1（reviewed=0 且已 consent）。
const tag = '【UI自检】' + Date.now();
const qid = 'u-' + Math.random().toString(16).slice(2, 14);
// 用 json_array() 造 opts，避免把双引号塞进 shell 命令行（sql() 走的是 --command）
{
  const t = Math.floor(Date.now() / 1000);
  sql(`INSERT INTO quiz_questions (id,cat,q,img,opts,a,type,answer,why,src_name,src_url,score,weight,gate_kind,status,created_by,updated_by,created_at,updated_at) VALUES ('${qid}','med','${tag}','',json_array('甲','乙','丙','丁'),1,'single','[1]','UI 批量审核自检。','','',1,1,'optional','pending','uitest','uitest',${t},${t})`);
}

/* ---------- 1. 导航结构 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#review' });
ok('审核中心加载', await waitFor("!!document.querySelector('#app h1') && document.querySelector('#app h1').textContent.includes('审核中心')"));

const groups = await evaluate("[...document.querySelectorAll('#tabs .ngrp > summary span')].map(e=>e.textContent)");
ok('导航分组含「审核」', groups.includes('审核'), JSON.stringify(groups));
ok('「审核中心」在导航里', await evaluate("[...document.querySelectorAll('#tabs a')].some(a=>a.textContent==='审核中心' && a.getAttribute('href')==='#review')"));
ok('旧的 #queue 入口已撤（导航不再有「审核」单字链接）', await evaluate("![...document.querySelectorAll('#tabs a.nlink')].some(a=>a.getAttribute('href')==='#queue')"));
ok('导航有「影子封禁」', await evaluate("[...document.querySelectorAll('#tabs a')].some(a=>a.getAttribute('href')==='#shadow')"));
ok('导航有「信誉分」', await evaluate("[...document.querySelectorAll('#tabs a')].some(a=>a.getAttribute('href')==='#trust')"));

/* ---------- 2. 审核中心：tab 与批量条 ---------- */
const tabs = await evaluate("[...document.querySelectorAll('[data-rt]')].map(b=>b.textContent.replace(/\\s*\\d+\\s*$/,'').trim())");
ok('四个 tab：资料/题目/分诊/举报', JSON.stringify(tabs) === JSON.stringify(['资料', '题目', '分诊', '举报']), JSON.stringify(tabs));
ok('资料 tab 有批量操作条', await evaluate("!!document.querySelector('.rvbar')"));
ok('批量按钮有「通过所选」', await evaluate("[...document.querySelectorAll('[data-bulk]')].some(b=>b.textContent.includes('通过所选'))"));
await shot2('admin-review-profile.png');

/* ---------- 3. 切到题目 tab，勾选 + 批量通过 ---------- */
await evaluate("[...document.querySelectorAll('[data-rt]')].find(b=>b.dataset.rt==='quiz').click()");
// 切 tab 是异步重新渲染：等「题目」被点亮【并且】我们的那条真的进 DOM，
// 不能等 [data-sel]，因为资料 tab 本来就有复选框，会立刻假阳性。
ok('切到题目 tab', await waitFor(`document.querySelector('[data-rt=quiz]')?.classList.contains('on') && !!document.querySelector('[data-sel="${qid}"]')`, 8000),
  await evaluate("(document.querySelector('#app')?.textContent||'').slice(0,120)"));
const hasMine = await evaluate(`!!document.querySelector('[data-sel="${qid}"]')`);
ok('自检题目出现在待审列表里', hasMine);

await evaluate(`(() => {
  const b = document.querySelector('[data-sel="${qid}"]');
  b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
ok('勾选后计数变成「已选 1 条」', await waitFor("(document.getElementById('rvn')?.textContent||'').includes('已选 1 条')"), await evaluate("document.getElementById('rvn')?.textContent"));

// 全选 / 取消全选的联动
await evaluate("(() => { const a = document.getElementById('rvall'); a.checked = true; a.dispatchEvent(new Event('change', {bubbles:true})); })()");
const selAll = await evaluate("[...document.querySelectorAll('[data-sel]')].every(c=>c.checked)");
ok('点全选后所有复选框都勾上', selAll);
await evaluate("(() => { const a = document.getElementById('rvall'); a.checked = false; a.dispatchEvent(new Event('change', {bubbles:true})); })()");
ok('取消全选后计数回到提示文案', await waitFor("(document.getElementById('rvn')?.textContent||'').includes('勾选')"));

// 单独勾我们的题，点批量通过，处理确认弹窗
await evaluate(`(() => {
  const b = document.querySelector('[data-sel="${qid}"]');
  b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await evaluate("[...document.querySelectorAll('[data-bulk]')].find(b=>b.dataset.bulk==='approve').click()");
// 站内确认框是 ui-dialog.js 的 <dialog id="site-dlg">（不是 admin.html 里那个 #dlg 编辑器弹窗）。
// 等它真打开再点，别用固定 sleep 赌。
const dlgAppeared = await waitFor("(() => { const d = document.getElementById('site-dlg'); return !!(d && d.open); })()", 5000);
ok('批量通过弹出了站内确认框', dlgAppeared);
const dlgOk = await evaluate(`(() => {
  const d = document.getElementById('site-dlg');
  if (!d || !d.open) return 'no-dialog';
  const btn = d.querySelector('[data-ok]');
  if (!btn) return 'no-ok-button';
  const txt = btn.textContent.trim();
  btn.click();
  return 'clicked:' + txt;
})()`);
ok('确认框的按钮是「通过」并点到了', dlgOk === 'clicked:通过', dlgOk);

// 等后端把状态改掉
let qtStatus = '';
for (let i = 0; i < 20; i++) {
  qtStatus = rows(`SELECT status FROM quiz_questions WHERE id = '${qid}'`)[0]?.status || '';
  if (qtStatus === 'active') break;
  await sleep(250);
}
ok('批量通过真的写进库（status=active）', qtStatus === 'active', 'status=' + qtStatus);
ok('处理完有提示条', await waitFor("!!document.querySelector('.callout.good')"), await evaluate("document.querySelector('.callout.good')?.textContent"));
await shot2('admin-review-quiz.png');

/* ---------- 4. 举报 tab：不应该有批量条 ---------- */
await evaluate("[...document.querySelectorAll('[data-rt]')].find(b=>b.dataset.rt==='reports').click()");
// 「举报」二字在资料/题目 tab 的页面上也可能出现，等 tab 点亮 + 批量条消失才算切过去
ok('举报 tab 切过去了', await waitFor("document.querySelector('[data-rt=reports]')?.classList.contains('on') && !document.querySelector('.rvbar')", 8000));
ok('举报 tab 不显示批量操作条', await evaluate("!document.querySelector('.rvbar')"));

/* ---------- 5. 老地址 #queue 兼容 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#queue' });
ok('#queue 落到审核中心', await waitFor("(document.querySelector('#app h1')?.textContent||'').includes('审核中心')"));
ok('#queue 默认选资料 tab', await evaluate("document.querySelector('[data-rt=profile]')?.classList.contains('on')"));
await shot2('admin-review-legacy-queue.png');

/* ---------- 6. 影子封禁页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#shadow' });
ok('影子封禁页渲染', await waitFor("(document.querySelector('#app h1')?.textContent||'').includes('影子封禁')"));
ok('显示豁免清单', await evaluate("(document.querySelector('#app')?.textContent||'').includes('crisisBoard')"));
ok('有上影子封禁的表单', await evaluate("!!document.querySelector('#shf')"));
ok('期限快捷键有 1/3/7/14/30 天', await evaluate("[...document.querySelectorAll('[data-days]')].map(b=>b.dataset.days).join(',')") === '1,3,7,14,30');
ok('默认天数来自后端', await evaluate("Number(document.querySelector('#s_days')?.value)") > 0, 'value=' + await evaluate("document.querySelector('#s_days')?.value"));
await shot2('admin-shadow.png');

/* ---------- 7. 信誉分页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#trust' });
ok('信誉分页渲染', await waitFor("(document.querySelector('#app h1')?.textContent||'').includes('信誉分')"));
ok('显示档位说明', await evaluate("(document.querySelector('#app')?.textContent||'').includes('收缩可见性')"));
ok('显示权重表', await evaluate("(document.querySelector('#app')?.textContent||'').includes('举报核实成立')"));
ok('说明关键词不扣分', await evaluate("(document.querySelector('#app')?.textContent||'').includes('不扣分')"));
await shot2('admin-trust.png');

/* ---------- 8. 无 JS 异常 ---------- */
ok('页面没有未捕获异常', errors.length === 0, errors.slice(0, 2).join(' | '));

// 清理
sql(`DELETE FROM quiz_questions WHERE id = '${qid}'`);

console.log(`\n${okN} passed, ${badN} failed`);
await closeAll();
process.exit(badN ? 1 : 0);
