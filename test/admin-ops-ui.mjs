// 真 Chrome：后台「运维」页（错误记录 + 过期数据清理）。
// 用法：node test/admin-ops-ui.mjs（需 8787 的 wrangler dev，迁到 033）
import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
import { mintAdmin, dropAdmin, rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const retry = (fn, n = 12) => {
  for (let i = 0; i < n; i++) { try { return fn(); } catch (e) { if (i === n - 1) throw e; sleepSync(500); } }
};

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

const ADMIN = retry(() => mintAdmin('opsuitest', 'ops-ui-pass-1', 0));
const asid = ADMIN.cookie;

// 先造两条错误：一条触发两次（验证 ×N），一条带关键词好定位
const TAG = 'ops-ui-' + Date.now();
for (const t of [TAG + '-a', TAG + '-a', TAG + '-b']) {
  try { await fetch(BASE + '/dev/boom?tag=' + encodeURIComponent(t)); } catch {}
}

const { chrome } = await launch('admin-ops-ui');
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Network.setCookie', { name: 'asid', value: asid.slice('asid='.length), url: BASE, httpOnly: true });

/* ---------- 1. 导航里有「运维」，点进去 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#overview' });
ok('后台加载完成', await waitFor("!!document.querySelector('#app h1')"));
ok('侧栏有「运维」入口', await evaluate("[...document.querySelectorAll('#tabs a')].some(a=>a.textContent==='运维' && a.getAttribute('href')==='#ops')"));

await evaluate("document.querySelector('#tabs a[data-k=ops]').click()");
ok('运维页加载', await waitFor("(document.querySelector('#app')?.textContent||'').includes('错误记录')"));
ok('运维链接高亮', await evaluate("document.querySelector('#tabs a[data-k=ops]').classList.contains('on')"));
ok('「系统」分组自动展开', await evaluate("document.querySelector('#tabs details[data-g=\"系统\"]').open === true"));

/* ---------- 2. 错误列表 ---------- */
const body = await evaluate("document.querySelector('#app').textContent");
ok('页面显示累计触发次数', /累计触发/.test(body), body.slice(0, 80));
ok('列到了我们刚造的错误', body.includes(TAG + '-a'), body.slice(0, 200));
ok('显示路径 /dev/boom', body.includes('/dev/boom'));

const rowsHtml = await evaluate("document.querySelectorAll('#app .postadm').length");
ok('至少两条错误卡片', rowsHtml >= 2, String(rowsHtml));

const counts = await evaluate("[...document.querySelectorAll('#app .postadm .mini b')].map(b=>b.textContent)");
ok('次数显示成 ×N', counts.some(c => /^×\d+$/.test(c)), JSON.stringify(counts));

// 合并：同一个 tag 触发两次 → 应该有一张卡是 ×2
ok('同一条错误合并成 ×2', counts.includes('×2'), JSON.stringify(counts));

/* ---------- 3. 堆栈折叠 ---------- */
const beforeOpen = await evaluate("document.querySelectorAll('#app .err-stack').length");
ok('默认不展开堆栈', beforeOpen === 0, String(beforeOpen));

await evaluate("[...document.querySelectorAll('#app [data-erropen]')][0].click()");
ok('点「看堆栈」后出现堆栈块', await waitFor("document.querySelectorAll('#app .err-stack').length > 0"));
const stackText = await evaluate("document.querySelector('#app .err-stack')?.textContent || ''");
ok('堆栈里有文件行号', /\.js:\d+/.test(stackText), stackText.slice(0, 80));
const openLabel = await evaluate("document.querySelector('#app [data-erropen]')?.textContent || ''");
ok('按钮变成「收起堆栈」', openLabel.includes('收起'), openLabel);
// 截图前等入场动画走完：viewOps 重渲染会重播 card-in（stagger 延迟最多 0.9s），
// 中途截会拍到 opacity 0 的空白 —— 断言不受影响（textContent 照读），但人看截图会以为坏了。
const settle = () => new Promise(r => setTimeout(r, 900));

await waitFor("document.querySelectorAll('#app .postadm').length >= 2");
await settle();
await shot('admin-ops-errors.png');
shots.push('admin-ops-errors.png');

/* ---------- 4. 排序与筛选 ---------- */
await evaluate("(() => { const s = document.querySelector('#esort'); s.value = 'count'; s.dispatchEvent(new Event('change')); })()");
const subTxt = await evaluate("(document.querySelector('#app h2:nth-of-type(2)')?.nextElementSibling?.textContent || '') + (document.querySelectorAll('#app h2')[1]?.textContent || '')");
ok('按次数排序后仍在运维页', (await evaluate("location.hash")) === '#ops' && (subTxt.includes('过期数据清理') || (await evaluate("document.body.textContent")).includes('过期数据清理')), subTxt.slice(0, 40));
const sortedCounts = await evaluate("[...document.querySelectorAll('#app .postadm .mini b')].map(b=>{const m=/^×?(\\d+)$/.exec(b.textContent); return m?Number(m[1]):null})");
ok('按次数排序是降序', sortedCounts.every((v, i) => v === null || i === 0 || sortedCounts[i - 1] >= v), JSON.stringify(sortedCounts));

await evaluate("(() => { const s = document.querySelector('#edays'); s.value = '1'; s.dispatchEvent(new Event('change')); })()");
ok('切到「24 小时」仍能列出（刚才造的错误就是新的）', await waitFor("(document.querySelector('#app')?.textContent||'').includes('" + TAG + "-a')"));
await evaluate("(() => { const s = document.querySelector('#edays'); s.value = '0'; s.dispatchEvent(new Event('change')); })()");
await waitFor("(document.querySelector('#app')?.textContent||'').includes('错误记录')");

/* ---------- 5. 删一条 ---------- */
const n0 = rows('SELECT COUNT(*) n FROM error_log')[0].n;
await evaluate("[...document.querySelectorAll('#app [data-errone]')][0].click()");
let delOk = false;
for (let i = 0; i < 25; i++) {
  if (rows('SELECT COUNT(*) n FROM error_log')[0].n === n0 - 1) { delOk = true; break; }
  await new Promise(r => setTimeout(r, 200));
}
ok('点「删这条」真的删掉一行', delOk, `期望 ${n0 - 1}，实际 ${rows('SELECT COUNT(*) n FROM error_log')[0].n}`);
ok('删完有提示', await waitFor("(document.querySelector('#app')?.textContent||'').includes('删掉了一条错误记录')"));

/* ---------- 6. 清理预演表 ---------- */
const cleanTxt = await evaluate("document.querySelector('#app').textContent");
ok('显示「过期数据清理」', cleanTxt.includes('过期数据清理'));
ok('列出清理项（过期登录会话）', cleanTxt.includes('过期登录会话'));
ok('说明里写了定时任务时间', /04:23/.test(cleanTxt));
ok('有「真跑一遍」按钮', await evaluate("!!document.querySelector('#clnrun')"));

const tblRows = await evaluate("document.querySelectorAll('#app table.utable tbody tr').length");
ok('清理规则至少 12 行', tblRows >= 12, String(tblRows));

// 预演不删：点「重新预演」后过期会话数不该变
const sessBefore = rows("SELECT COUNT(*) n FROM sessions WHERE expires_at < strftime('%s','now')")[0].n;
await evaluate("document.querySelector('#clnagain').click()");
await waitFor("(document.querySelector('#app')?.textContent||'').includes('过期数据清理')");
const sessAfter = rows("SELECT COUNT(*) n FROM sessions WHERE expires_at < strftime('%s','now')")[0].n;
ok('预演不真删（会话数不变）', sessBefore === sessAfter, `${sessBefore} → ${sessAfter}`);
await waitFor("(document.querySelector('#app')?.textContent||'').includes('过期数据清理')");
await settle();
await shot('admin-ops-cleanup.png');
shots.push('admin-ops-cleanup.png');

/* ---------- 7. 概览横幅 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#overview' });
ok('概览加载', await waitFor("!!document.querySelector('#app h1')"));
const ov = await evaluate("document.querySelector('#app').textContent");
ok('概览顶部提示有错误记录', /条错误记录/.test(ov), ov.slice(0, 120));
ok('提示链接到 #ops', await evaluate("[...document.querySelectorAll('#app a')].some(a=>a.getAttribute('href')==='#ops')"));

/* ---------- 8. 窄屏不塌 ---------- */
await sendS('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await sendS('Page.navigate', { url: BASE + '/admin#ops' });
ok('窄屏运维页仍能加载', await waitFor("(document.querySelector('#app')?.textContent||'').includes('过期数据清理')"));
const overflow = await evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
ok('窄屏没有横向溢出', overflow <= 2, '溢出 ' + overflow + 'px');
await sendS('Emulation.clearDeviceMetricsOverride');

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));

// 收尾
try {
  await fetch(BASE + '/admin/api/errors/clear', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: asid },
    body: JSON.stringify({ all: true }),
  });
} catch {}
dropAdmin('opsuitest');

await closeAll();
process.exit(badN ? 1 : 0);
