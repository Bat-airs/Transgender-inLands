// 资料保存端到端：用户名改成选填后，不填也能提交（真 Chrome + 真 PUT）
// 用法：PERSIST=.wrangler-v031 node test/profile-submit-ui.mjs（需本地 8787）
import { launch, newPage, closeAll } from './_browser.mjs';
import { mint, sql, rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL  ' + n + ' ' + x); } };

const me = mint('test1@example.com');
// 回到「从没设过用户名」的状态
sql(`UPDATE users SET handle='' WHERE id='${me.uid}'`);
const handleOf = () => rows(`SELECT handle, nickname FROM users WHERE id='${me.uid}'`)[0] || {};

const { errors } = await launch('profile-submit');
const p = await newPage();
const { sendS, ev } = p;
const waitFor = async (expr, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await ev(expr).catch(() => false)) return true; await sleep(200); }
  return false;
};

await sendS('Network.enable');
await sendS('Network.setCookie', { name: 'sid', value: me.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });
await sendS('Page.navigate', { url: BASE + '/#/me/edit' });
await sleep(2500);
ok('资料页渲染出来了', await waitFor("!!document.querySelector('#pf')"));

ok('用户名是折叠的', (await ev("!!document.querySelector('details.pf-handle-opt')")) === true);
ok('默认没有展开', (await ev("document.querySelector('details.pf-handle-opt')?.open === false")) === true);
ok('折叠时不占版面', (await ev(`(() => {
  const i = document.querySelector('#f-handle');
  if (!i) return false;
  // details 收起走的是 content-visibility:hidden，getBoundingClientRect 仍返回原尺寸，
  // 只有 checkVisibility() 会老实回答「用户现在看不见它」。
  return i.checkVisibility() === false;
})()`)) === true);

// 只改昵称，用户名完全不碰，直接提交
const nick = '选填探针' + (Date.now() % 10000);
await ev(`(() => { const el = document.querySelector('#f-nickname'); el.value = ${JSON.stringify(nick)}; el.dispatchEvent(new Event('input',{bubbles:true})); })()`);
await ev("document.querySelector('#pf button[type=submit], #pf .btn.primary')?.click()");
const saved = await waitFor("document.body.innerText.includes('已保存')", 10000);
ok('不填用户名也能保存成功', saved,
  await ev("(document.querySelector('#pfe')?.textContent || '') + ' | msg=' + (document.querySelector('#msg')?.textContent || '')"));

const row = handleOf();
ok('库里昵称已更新', row.nickname === nick, JSON.stringify(row));
ok('库里 handle 仍是空', row.handle === '', JSON.stringify(row));

// 填了非法用户名应该被拦在本地，不该发请求
await ev("document.querySelector('details.pf-handle-opt').open = true");
await sleep(250);
await ev("(() => { document.querySelector('#f-handle').value = '1bad'; })()");
await ev("document.querySelector('#pf button[type=submit], #pf .btn.primary')?.click()");
await sleep(700);
const pfe = await ev("document.querySelector('#pfe')?.textContent || ''");
ok('非法用户名被本地拦下', pfe.includes('用户名'), pfe);
ok('被拦下时没有写库', handleOf().handle === '', JSON.stringify(handleOf()));

// 合法用户名可以设上
const goodHandle = 'probe' + (Date.now() % 100000);
await ev(`(() => { document.querySelector('#f-handle').value = ${JSON.stringify(goodHandle)}; })()`);
await ev("document.querySelector('#pf button[type=submit], #pf .btn.primary')?.click()");
await waitFor("document.body.innerText.includes('已保存')", 10000);
ok('合法用户名能设上', handleOf().handle === goodHandle, JSON.stringify(handleOf()));

console.log(`\n${pass} passed, ${fail} failed`);
if (errors.length) console.log('page errors:', errors.slice(0, 3));
await closeAll();
process.exit(fail ? 1 : 0);
