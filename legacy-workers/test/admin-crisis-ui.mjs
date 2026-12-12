import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 后台「紧急求助」页：告警列表、标记已处理、顶部红条、设置里的提醒邮箱
// 用法：node test/admin-crisis-ui.mjs（需本地 8787 的 wrangler dev）
import crypto from 'node:crypto';
import { sql, rows, mintAdmin, dropAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 本地 wrangler dev 一直占着 D1，命令行写库偶尔会 SQLITE_BUSY；写操作统一走重试
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const retry = (fn, n = 12) => {
  for (let i = 0; i < n; i++) {
    try { return fn(); } catch (e) { if (i === n - 1) throw e; sleepSync(500); }
  }
};
const sqlRetry = q => retry(() => sql(q));

/* ---------- 先把现存的待处理告警都处理掉，保证「待处理 0」是干净起点 ---------- */
const existing = await (await fetch(BASE + '/admin/api/crisis?state=open')).json();
for (const it of existing.items || []) {
  await fetch(BASE + '/admin/api/crisis/handle', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: it.id, note: '清理旧测试告警' }),
  });
}

/* ---------- 造一条真实告警（直接写库，省掉注册/准入） ---------- */
const user = rows("SELECT id, nickname, city, email FROM users WHERE nickname IS NOT NULL AND status = 'active' LIMIT 1")[0];
if (!user) { console.error('本地库里没有可用用户，跑一下 posts 测试或注册一个'); process.exit(2); }
const postId = crypto.randomUUID().replace(/-/g, '');
const alertId = crypto.randomUUID().replace(/-/g, '');
const content = 'crisis UI test: I really cannot go on tonight ' + Date.now();
const t = Math.floor(Date.now() / 1000);
sqlRetry(`INSERT OR REPLACE INTO posts (id, user_id, content, board, status, created_at) VALUES ('${postId}','${user.id}','${content}','sos','active',${t})`);
sqlRetry(`INSERT OR REPLACE INTO crisis_alerts (id, post_id, user_id, source, state, created_at) VALUES ('${alertId}','${postId}','${user.id}','board','open',${t})`);

const { cookie: asid } = retry(() => mintAdmin('crisisuitest', 'crisis-uitest-123'));

/* ---------- 浏览器 ---------- */
const { chrome } = await launch("admin-crisis-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Network.setCookie', { name: 'asid', value: asid.slice('asid='.length), url: BASE, httpOnly: true });

/* ---------- 1. 概览页（横幅已删除） ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#overview' });
ok('概览页加载完成', await waitFor("(document.querySelector('#app').textContent || '').includes('待处理求助')", 10000));
ok('顶部紧急求助横幅已删除', !(await evaluate("!!document.querySelector('#crisis-banner')")));
ok('概览统计里有「待处理求助」', (await evaluate("document.body.textContent")).includes('待处理求助'));

/* ---------- 2. 紧急求助页 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#crisis' });
ok('侧栏有「紧急求助」入口', await waitFor("[...document.querySelectorAll('#tabs a')].some(a=>a.textContent.includes('紧急求助'))"));
ok('列表里能看到刚造的告警', await waitFor(`document.querySelector('#app').textContent.includes(${JSON.stringify(content)})`));
ok('告警显示作者昵称', (await evaluate("document.querySelector('#app').textContent")).includes(user.nickname));
ok('告警显示「正文命中关键词」或「发在求助版」', (await evaluate("document.querySelector('#app').textContent")).includes('发在求助版'));
ok('有处理备注输入框', await evaluate("!!document.querySelector('.crisis-acts input')"));
ok('有标记已处理按钮', await evaluate("!!document.querySelector('[data-ch][data-act=handled]')"));
await shot('admin-crisis.png');

/* ---------- 3. 标记已处理 ---------- */
await evaluate(`(()=>{const item=[...document.querySelectorAll('.crisis-item')].find(x=>x.textContent.includes(${JSON.stringify(content)}));item.querySelector('input').value='已私信联系，对方说今晚有人陪';item.querySelector('[data-ch]').click();})()`);
ok('标记后提示已处理', await waitFor("document.querySelector('#app').textContent.includes('已标记处理')", 8000), await evaluate("document.querySelector('#app').textContent.slice(0,80)"));
ok('切到已处理列表能查到备注', await (async () => {
  await evaluate("(()=>{const s=document.querySelector('#cst');s.value='handled';s.dispatchEvent(new Event('change'));})()");
  return waitFor("[...document.querySelectorAll('.crisis-item input')].some(i=>i.value.includes('已私信联系'))", 8000);
})());
await shot('admin-crisis-handled.png');

/* ---------- 4. 横幅不会回来 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#overview' });
ok('处理完后仍没有横幅', !(await evaluate("!!document.querySelector('#crisis-banner')")));

/* ---------- 5. 设置页有提醒邮箱 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#settings' });
ok('设置页有紧急求助提醒邮箱', await waitFor("!!document.querySelector('#crisis_mail')"));
ok('提醒邮箱有说明文字', (await evaluate("document.body.textContent")).includes('紧急求助提醒邮箱'));

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));

/* ---------- 清理 ---------- */
retry(() => dropAdmin('crisisuitest'));
sqlRetry(`DELETE FROM crisis_alerts WHERE id = '${alertId}'`);
sqlRetry(`DELETE FROM posts WHERE id = '${postId}'`);

await closeAll();
process.exit(badN ? 1 : 0);

