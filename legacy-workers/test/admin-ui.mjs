// 管理后台 UI 测试：题库出题 → 审核通过；邀请码生成。真 Chrome headless + CDP。
// 用法：node test/admin-ui.mjs   需要本地 8787 的 wrangler dev（DEV_MODE=1 时 /admin 免 Access）
import fs from 'node:fs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
import path from 'node:path';
import { mintAdmin, dropAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { chrome, errors } = await launch("admin-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const title = '后台UI测试题：' + Date.now();

const shot = async (name) => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};

await sendS('Page.enable'); await sendS('Runtime.enable');

// 后台有自己的账号：直接造一个测试管理员 + 会话，塞进浏览器 cookie 和后续 node fetch。
// 不占用「第一个管理员」的初始化名额，测试结束删掉。
const { cookie: adminCookie } = mintAdmin('uitest', 'uitest-pass-123');
await sendS('Network.enable');
await sendS('Network.setCookie', { name: 'asid', value: adminCookie.slice('asid='.length), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });

/* ---------- 题库页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#quiz' });
ok('后台题库页加载', await waitFor("document.querySelectorAll('.qrow').length > 0"));
const meta1 = await evaluate("document.querySelector('.quizmeta')?.textContent || ''");
ok('显示总数与页码', /共 \d+ 道/.test(meta1) && /第 1 \/ \d+ 页/.test(meta1), meta1.trim());
const rows1 = await evaluate("document.querySelectorAll('.qrow').length");
ok('一页最多 20 条', rows1 > 0 && rows1 <= 20, `rows=${rows1}`);
const page1q = await evaluate("document.querySelector('.qrow .qrow-q').textContent");
await evaluate("[...document.querySelectorAll('.pager [data-pg]')].find(b=>b.textContent.includes('下一页')).click()");
ok('翻页到第 2 页', await waitFor("document.querySelector('.quizmeta').textContent.includes('第 2 /')", 6000));
const page2q = await evaluate("document.querySelector('.qrow .qrow-q').textContent");
ok('第 2 页内容不同', !!page2q && page2q !== page1q);
await evaluate("document.querySelector('.qrow-main').click()");
ok('点行展开选项与解析', await waitFor("!document.querySelector('.qrow-body').hidden && document.querySelectorAll('.qrow-body .opt').length >= 2", 4000));
await shot('admin-quiz-detail.png');
await evaluate("document.querySelector('.qrow-main').click()");
ok('再点收起', await waitFor("document.querySelector('.qrow-body').hidden", 3000));
await evaluate("document.querySelector('.pager [data-pg]')?.click()");
const optText = await evaluate("[...document.querySelectorAll('#fstatus option')].map(o=>o.textContent).join('|')");
ok('状态选项带数量', optText.includes('在用（') && optText.includes('待审核（'), optText);
await shot('admin-quiz-list.png');
await evaluate("document.querySelector('details.box summary').click()");
await evaluate(`(()=>{
  const f=document.querySelector('#newq');
  f.querySelector('#cat').value='med';
  const ts=f.querySelector('#type'); ts.value='multi'; ts.dispatchEvent(new Event('change'));
  f.querySelector('#q').value=${JSON.stringify(title)};
  for (let i=0;i<3;i++) f.querySelector('.addopt').click();
  window.__n7 = f.querySelectorAll('.opts-edit .orow').length;
  f.querySelector('.opts-edit .delopt').click();
  window.__n6 = f.querySelectorAll('.opts-edit .orow').length;
  f.querySelector('.addopt').click();
  window.__n7b = f.querySelectorAll('.opts-edit .orow').length;
  window.__optcount = { add3: window.__n7, del1: window.__n6, addAgain: window.__n7b };
  const os=[...f.querySelectorAll('.opts-edit .o')];
  ['雌二醇','黄体酮','睾酮','炔雌醇','雌酮','口服雌二醇','戊酸雌二醇（第七项）'].forEach((v,i)=>{ if(os[i]) os[i].value=v; });
  const cb=f.querySelectorAll('.opts-edit input[type=checkbox]');
  cb[0].checked=true; cb[6].checked=true;
  f.querySelector('#why').value='补佳乐（戊酸雌二醇）的有效成分是雌二醇。';
  f.querySelector('#srcName').value='UI 测试';
  f.querySelector('#srcUrl').value='https://mtf.wiki/zh-cn/docs/';
  f.querySelector('button[type=submit]').click();
})()`);
const optCounts = JSON.parse(await evaluate('JSON.stringify(window.__optcount || {})'));
ok('选项可删除可再加（7→6→7）', optCounts.add3 === 7 && optCounts.del1 === 6 && optCounts.addAgain === 7, JSON.stringify(optCounts));
await shot('admin-quiz.png');
ok('出题后出现「已提交」提示', await waitFor("document.querySelector('.callout.good')?.textContent.includes('已提交')", 8000), await evaluate("document.querySelector('.callout')?.textContent || ''"));
ok('待审核列表出现新题', await waitFor(`[...document.querySelectorAll('.qrow')].some(c=>c.textContent.includes(${JSON.stringify(title)}))`, 8000));
const pendingCard = await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.textContent.includes(${JSON.stringify(title)}));return c?c.dataset.id:''})()`);
ok('新题状态是待审核', (await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');return c?c.querySelector('.pill').textContent.trim():''})()`)) === '待审核');

await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');[...c.querySelectorAll('button')].find(b=>b.textContent.trim()==='通过').click();})()`);
await sleep(400);
// 通过后它就从「待审核」筛选里消失了，切到「在用」再找
await evaluate("document.querySelector('#fstatus').value='active'; document.querySelector('#fstatus').dispatchEvent(new Event('change'))");
ok('审核通过后状态变「在用」', await waitFor(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');return c && c.querySelector('.pill')?.textContent.trim()==='在用'})()`, 8000));
await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}'); c.click();})()`);
ok('7 个选项全部展开显示', await waitFor(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');return c && c.querySelectorAll('.qrow-body .opt').length===7})()`, 4000), await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');return c?c.querySelectorAll('.qrow-body .opt').length:-1})()`));
ok('题目行显示角色和分值', (await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');return c?c.textContent:''})()`)).includes('自选 · 1 分'));
await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');[...c.querySelectorAll('button')].find(b=>b.textContent.trim()==='编辑').click();})()`);
ok('编辑弹窗有分值、权重和角色', await waitFor("!!document.querySelector('#dlg #score') && !!document.querySelector('#dlg #weight') && !!document.querySelector('#dlg #gatekind')", 4000));
await evaluate(`(()=>{const d=document.querySelector('#dlg'); d.querySelector('#score').value='5'; d.querySelector('#weight').value='3'; d.querySelector('#gatekind').value='required'; d.querySelector('button[type=submit]').click();})()`);
ok('保存后行显示「必答 · 5 分 · 权重 3」', await waitFor(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');return c && c.textContent.includes('必答 · 5 分 · 权重 3')})()`, 8000), await evaluate(`(()=>{const c=[...document.querySelectorAll('.qrow')].find(x=>x.dataset.id==='${pendingCard}');return c?c.textContent.slice(0,120):''})()`));
await evaluate("document.querySelector('#fstatus').value='off'; document.querySelector('#fstatus').dispatchEvent(new Event('change'))");
ok('状态筛选可切换', await waitFor("document.querySelector('#fstatus').value==='off'", 4000));

/* ---------- 邀请码页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#invites' });
await shot('admin-invites.png');
ok('邀请码页加载', await waitFor("!!document.querySelector('#newinv')"));
const code = 'UITEST' + String(Date.now()).slice(-5);
await evaluate(`(()=>{
  const f=document.querySelector('#newinv');
  f.querySelector('#mu').value='3'; f.querySelector('#dy').value='7';
  f.querySelector('#note').value='UI 测试';
  f.querySelector('#code').value='${code}';
  f.querySelector('button.btn').click();
})()`);
ok('生成后提示新码', await waitFor(`document.querySelector('.callout.good')?.textContent.includes('${code}')`, 8000), await evaluate("document.querySelector('.callout')?.textContent || ''"));
ok('列表里出现新码', await waitFor(`[...document.querySelectorAll('.invcode')].some(c=>c.textContent==='${code}')`));
ok('新码状态可用', (await evaluate(`(()=>{const r=[...document.querySelectorAll('.invrow')].find(x=>x.textContent.includes('${code}'));return r?r.querySelector('.pill').textContent.trim():''})()`)) === '可用');

/* ---------- 用户页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#users' });
ok('用户页加载', await waitFor("document.querySelectorAll('.utable tbody tr').length > 0"));
const urows = await evaluate("document.querySelectorAll('.utable tbody tr').length");
ok('用户列表有行', urows > 0, `rows=${urows}`);
await evaluate(`(()=>{const i=document.querySelector('#fq'); i.value='绝对搜不到的用户zzz'; i.dispatchEvent(new Event('input'));})()`);
ok('搜不到时给空提示', await waitFor("document.querySelector('.utable tbody').textContent.includes('没有符合条件')", 5000));
await evaluate(`(()=>{const i=document.querySelector('#fq'); i.value=''; i.dispatchEvent(new Event('input'));})()`);
ok('清空搜索恢复列表', await waitFor("document.querySelectorAll('[data-view]').length > 0", 6000));
await evaluate("document.querySelector('[data-view]').click()");
ok('点详情进入用户详情', await waitFor("!!document.querySelector('.kv') && document.querySelectorAll('.kv b').length >= 8"));
const kvText = await evaluate("document.querySelector('.kv').textContent");
ok('详情含邮箱与状态', kvText.includes('邮箱') && kvText.includes('状态'), kvText.slice(0, 80));
await evaluate("document.querySelector('#back').click()");
ok('返回用户列表', await waitFor("!!document.querySelector('#fq')"));

/* ---------- 举报页（已并入审核中心） ---------- */
// 老地址 #reports 仍可用，但渲染的是审核中心的「举报」tab，
// 原来的 [data-st] 状态筛选已经随旧页面一起删掉了，别再断言那些控件。
await sendS('Page.navigate', { url: BASE + '/admin#reports' });
ok('举报页加载（落在审核中心举报 tab）', await waitFor("document.querySelector('[data-rt=reports]')?.classList.contains('on') && document.querySelector('#app h1')?.textContent.includes('审核中心')"));
ok('举报 tab 是逐条裁决、没有批量条', !(await evaluate("!!document.querySelector('.rvbar')")));

/* ---------- 设置页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#settings' });
ok('设置页加载', await waitFor("!!document.querySelector('#cfg') && !!document.querySelector('#notice')"));
ok('设置页不再有卷子设置', !(await evaluate("!!document.querySelector('#gatecfg')")));
await evaluate(`(()=>{
  document.querySelector('#notice').value='UI测试公告：今晚 22 点维护';
  document.querySelector('#cfg .gbtns button').click();
})()`);
ok('保存设置出现提示', await waitFor("document.querySelector('.callout.good')?.textContent.includes('已保存')", 8000), await evaluate("document.querySelector('.err')?.textContent || ''"));
const pubCfg = await (await fetch(BASE + '/api/config')).json();
ok('设置已写入站点配置', pubCfg.notice === 'UI测试公告：今晚 22 点维护' && pubCfg.registrationOpen === true, JSON.stringify(pubCfg));

/* ---------- 题库页：注册准入答题（卷子设置） ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#quiz' });
ok('题库页加载卷子设置面板', await waitFor("!!document.querySelector('#gatecfg')"));
const gvals = await evaluate("['g_optional','g_required','g_pass'].map(id=>document.getElementById(id)?.value).join(',')");
ok('抽题设置三个输入框（自选/必答/及格分）', gvals === '5,0,4', gvals);
ok('必定出现题只读显示', (await evaluate("document.getElementById('g_fixed').value")).includes('道'));
const sumText = await evaluate("document.getElementById('gsum').textContent");
ok('显示题量 / 满分 / 及格分', sumText.includes('满分') && sumText.includes('及格') && sumText.includes('必定出现'), sumText);
if (await evaluate("!document.querySelector('#gatecfg').closest('details').open")) await evaluate("document.querySelector('#gatecfg').closest('details').open = true");
await evaluate(`(()=>{
  document.querySelector('#g_optional').value='1';
  document.querySelector('#g_required').value='1';
  document.querySelector('#g_pass').value='2';
  document.querySelector('#gatecfg').requestSubmit();
})()`);
ok('卷子设置保存出现提示', await waitFor("document.querySelector('.callout.good')?.textContent.includes('卷子设置已保存')", 8000), await evaluate("document.querySelector('.err')?.textContent || ''"));
const qCfg = await (await fetch(BASE + '/api/config')).json();
ok('抽题配置生效（自选 1 + 必答 1 / 及格 2 分）', qCfg.gateOptional === 1 && qCfg.gateRequired === 1 && qCfg.gatePassScore === 2, JSON.stringify(qCfg));
await fetch(BASE + '/admin/api/config', { method: 'POST', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ gate_optional: 5, gate_required: 0, gate_pass_score: 4 }) });
const restored = await (await fetch(BASE + '/api/config')).json();

/* ---------- 前台公告横幅 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/' });
ok('前台顶部显示公告', await waitFor("!document.getElementById('banner').hidden && document.getElementById('banner').textContent.includes('今晚 22 点维护')", 10000));
await fetch(BASE + '/admin/api/config', { method: 'POST', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ notice: '' }) });
ok('公告已清空（清理）', (await (await fetch(BASE + '/api/config')).json()).notice === '');

/* ---------- 日志页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#audit' });
ok('日志页加载', await waitFor("document.querySelectorAll('.utable tbody tr').length > 1"));
ok('日志有中文动作', await waitFor("document.querySelector('.utable tbody').textContent.includes('修改站点设置')"));

/* ---------- 概览 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#overview' });
ok('概览页数字渲染', await waitFor("document.querySelectorAll('.stat').length >= 8"));
ok('概览显示站点状态', await waitFor("[...document.querySelectorAll('.callout')].some(x => x.textContent.includes('站点状态'))"));
ok('无 JS 报错', errors.length === 0, errors.join(' | ').slice(0, 300));

/* ---------- 清理测试题 ---------- */
const offRes = await fetch(BASE + '/admin/api/quiz/status', { method: 'POST', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ id: pendingCard, status: 'off' }) });
const delRes = await fetch(BASE + '/admin/api/quiz/delete', { method: 'POST', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ id: pendingCard }) });
ok('测试题已下架并删除', offRes.ok && delRes.ok, `off=${offRes.status} del=${delRes.status}`);

dropAdmin('uitest');
console.log(`\n== ${okN} passed, ${badN} failed`);
await closeAll();
process.exit(badN ? 1 : 0);
