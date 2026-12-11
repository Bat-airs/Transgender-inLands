import './dev-admin.mjs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
// 鱼板币真浏览器测试（Chrome headless + CDP）：导航余额 → 积分页 → 签到 → 刷新后仍在
// 用法：node test/coins-ui.mjs   需要本地 8787 的 wrangler dev
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mintAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

/* ---------- API 造一个账号 ---------- */
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
const stamp = Date.now();
async function call(method, path, body, cookie = '') {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : '' };
}
const inv = await call('POST', '/admin/api/invites/create', { max_uses: 1, days: 1, note: 'coins-ui' });
const email = `cui-${stamp}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
const cookie = vc.cookie;
const me = (await call('GET', '/api/me', undefined, cookie)).data;
if (!me.id) { console.error('测试账号没建出来'); process.exit(2); }

/* ---------- 起 Chrome ---------- */
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-chrome-coins-'));
const { chrome } = await launch("coins-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const go = async hash => { await sendS('Page.navigate', { url: BASE + '/' + hash }); await sleep(400); };
const shot = async name => {
  const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
  const f = path.join('test', name);
  fs.writeFileSync(f, Buffer.from(data, 'base64'));
  shots.push(f);
};

await sendS('Page.enable'); await sendS('Runtime.enable'); await sendS('Network.enable');
const sid = cookie.split('=')[1];
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });
// 5b 要看后台广场的配图：后台是独立账号，得单独种一份 asid（浏览器请求带不了 x-dev-admin）
const admin = mintAdmin('coinsuitest', 'coins-ui-pass-123');
await sendS('Network.setCookie', { name: 'asid', value: admin.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });

/* ---------- 1. 导航上的余额 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/' });
ok('导航有鱼板币入口且显示 10', await waitFor("!!document.querySelector('nav a.coin-nav') && document.querySelector('nav a.coin-nav').textContent.includes('10')"),
  await evaluate("document.querySelector('#nav').textContent"));

/* ---------- 2. 积分页 ---------- */
await evaluate("document.querySelector('nav a.coin-nav').click()");
ok('进入积分页', await waitFor("location.hash==='#/coins' && !!document.querySelector('.coin-card')"));
ok('页面显示鱼板币余额 10', (await evaluate("document.querySelector('.coin-bal').textContent")).includes('10'));
ok('流水里有「注册赠送 +10」', await waitFor("document.querySelector('.coin-list').textContent.includes('注册赠送') && document.querySelector('.coin-list').textContent.includes('+10')"));
await shot('coins.png');

/* ---------- 3. 签到 ---------- */
await evaluate("document.querySelector('#coincheck').click()");
ok('签到后余额变 11', await waitFor("document.querySelector('#coinnum') && document.querySelector('#coinnum').textContent==='11'"),
  await evaluate("document.querySelector('#app').textContent.slice(0,300)"));
ok('按钮变成「今天已签到」且禁用', await waitFor("document.querySelector('#coincheck').disabled && document.querySelector('#coincheck').textContent.includes('今天已签到')"));
ok('导航余额同步为 11', await waitFor("document.querySelector('nav a.coin-nav').textContent.includes('11')"));
ok('流水里出现「每日签到 +1」', await waitFor("document.querySelector('.coin-list').textContent.includes('每日签到')"));
await shot('coins-checked.png');

/* ---------- 4. 刷新后仍在 ---------- */
await sendS('Page.reload');
ok('刷新后余额仍是 11', await waitFor("!!document.querySelector('nav a.coin-nav') && document.querySelector('nav a.coin-nav').textContent.includes('11')"));
await go('#/coins');
ok('刷新后签到按钮仍是已签到', await waitFor("!!document.querySelector('#coincheck') && document.querySelector('#coincheck').disabled"));

/* ---------- 5. 广场带图发帖扣 1 ---------- */
// 直接改库补昵称（注册后没走准入，正常用户是资料页填的）
const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';
const sql = q => execSync(`"${WRANGLER}" d1 execute transgender-inlands --local --json --command "${q.replace(/"/g, '\\"')}"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
sql(`UPDATE users SET nickname = '金币UI${stamp}', reviewed = 1, status = 'active' WHERE id = '${me.id}'`);

await go('#/feed/med');
ok('广场编辑器带「带图 1 🍥」提示', await waitFor("!!document.querySelector('#post-cost') && document.querySelector('#post-cost').textContent.includes('1 🍥') && document.querySelector('#post-coins').textContent === '11'"),
  await evaluate("document.querySelector('#post-cost')?.textContent || ''"));
const patchPick = () => evaluate(`(() => {
  window.__pick = null;
  const orig = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__pick = this; return; } return orig.call(this); };
  return true;
})()`);
await patchPick();
await evaluate("document.querySelector('#post-img').click()");
ok('广场图片选择器打开', await waitFor("!!window.__pick"));
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 300; cv.height = 200;
  const g = cv.getContext('2d'); g.fillStyle = '#6ac'; g.fillRect(0, 0, 300, 200);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'coin.png', { type: 'image/png' }));
  const inp = window.__pick; inp.files = dt.files; inp.dispatchEvent(new Event('change'));
  return true;
})()`);
ok('广场图片预览出现', await waitFor("!!document.querySelector('#post-preview img')", 8000));
await evaluate(`(() => {
  const ta = document.querySelector('#post-text');
  ta.value = '金币UI测试：这张图花 1 个币';
  ta.dispatchEvent(new Event('input'));
  document.querySelector('#post-send').click();
  return true;
})()`);
ok('发帖成功并提示消耗 1 🍥', await waitFor("document.querySelector('#post-msg')?.textContent.includes('已发布，消耗 1 🍥')", 10000),
  await evaluate("document.querySelector('#post-msg')?.textContent || ''"));
ok('导航余额同步变 10', await waitFor("document.querySelector('nav a.coin-nav').textContent.includes('10')"));
const afterCoins = await (await fetch(BASE + '/api/me/coins', { headers: { cookie } })).json();
ok('接口余额 10 且有「带图发帖 -1」流水', afterCoins.coins === 10 && afterCoins.txns[0].reason === 'post_image' && afterCoins.txns[0].delta === -1, JSON.stringify(afterCoins.txns[0]));
await shot('coins-feed-cost.png');

/* ---------- 5b. 后台广场能看到配图 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#posts' });
ok('后台广场能看到配图缩略图', await waitFor(`(()=>{const c=[...document.querySelectorAll('.postadm')].find(x=>x.textContent.includes('金币UI测试'));return !!(c && c.querySelector('.admin-img img') && c.querySelector('.admin-img img').naturalWidth > 0)})()`, 12000),
  await evaluate("(document.querySelector('#app')?.textContent || '').slice(0,160)"));
await shot('coins-admin-post.png');

/* ---------- 6. 余额 0 时带图帖被拦（前端先拦） ---------- */
sql(`UPDATE users SET coins = 0 WHERE id = '${me.id}'`);
await sendS('Page.navigate', { url: BASE + '/#/' });
ok('刷新后导航余额是 0', await waitFor("!!document.querySelector('nav a.coin-nav') && document.querySelector('nav a.coin-nav').textContent.includes('0')"), await evaluate("document.querySelector('nav a.coin-nav')?.textContent"));
await go('#/feed/med');
await patchPick();
await evaluate("document.querySelector('#post-img').click()");
await waitFor("!!window.__pick");
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 120; cv.height = 90;
  const g = cv.getContext('2d'); g.fillStyle = '#c55'; g.fillRect(0, 0, 120, 90);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'poor.png', { type: 'image/png' }));
  const inp = window.__pick; inp.files = dt.files; inp.dispatchEvent(new Event('change'));
  return true;
})()`);
ok('余额不足时预览也能出现', await waitFor("!!document.querySelector('#post-preview img')", 8000));
await evaluate(`(() => {
  const ta = document.querySelector('#post-text');
  ta.value = '没钱还想发图';
  ta.dispatchEvent(new Event('input'));
  document.querySelector('#post-send').click();
  return true;
})()`);
ok('被拦下并提示「鱼板币不够」', await waitFor("document.querySelector('#post-msg')?.textContent.includes('鱼板币不够')", 5000),
  await evaluate("document.querySelector('#post-msg')?.textContent || ''"));
const noPost = await (await fetch(BASE + '/api/posts', { headers: { cookie } })).json();
ok('被拦的帖子没进时间线', !noPost.list.some(p => p.content === '没钱还想发图'));

/* ---------- 清理 ---------- */
await call('DELETE', '/api/me', undefined, cookie);

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));
await closeAll();
process.exit(badN ? 1 : 0);

