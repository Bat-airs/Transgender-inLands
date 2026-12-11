import './dev-admin.mjs';
// 鱼板币（🍥）接口测试：初始 10 个 / 注册流水 / 每日签到 +1 / 不能重复签到 / 带图发帖扣 1
// 用法：node test/coins-api.mjs（需本地 8787 的 wrangler dev，DEV_MODE=1）
import { execSync } from 'node:child_process';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';
const sql = q => execSync(`"${WRANGLER}" d1 execute transgender-inlands --local --json --command "${q.replace(/"/g, '\\"')}"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

async function call(method, path, body, cookie = '') {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : '' };
}
const admin = (method, path, body) => call(method, '/admin/api' + path, body);

const stamp = Date.now();
const email = `coin-${stamp}@example.com`;

console.log('== 未登录');
let r = await call('GET', '/api/me/coins');
ok('未登录看不了鱼板币', r.status === 401, JSON.stringify(r.data));

console.log('== 注册即送 10 个');
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'coins-api' });
const rc = await call('POST', '/api/auth/request-code', { email });
const reg = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
ok('注册成功并拿到会话', reg.status === 200 && !!reg.cookie, JSON.stringify(reg.data));
const cookie = reg.cookie;

r = await call('GET', '/api/me/coins', undefined, cookie);
ok('新用户余额 10', r.data.coins === 10, JSON.stringify(r.data));
ok('币名叫鱼板币、初始 10', r.data.name === '鱼板币' && r.data.start === 10, JSON.stringify(r.data));
ok('注册流水记了一笔 +10', r.data.txns.length === 1 && r.data.txns[0].delta === 10 && r.data.txns[0].label === '注册赠送', JSON.stringify(r.data.txns));
ok('今天还没签到', r.data.checked === false);

console.log('== 每日签到');
r = await call('POST', '/api/me/coins/checkin', {}, cookie);
ok('签到成功 +1', r.status === 200 && r.data.coins === 11 && r.data.gained === 1, JSON.stringify(r.data));
r = await call('POST', '/api/me/coins/checkin', {}, cookie);
ok('同一天不能重复签到', r.status === 400, JSON.stringify(r.data));
r = await call('GET', '/api/me/coins', undefined, cookie);
ok('签到后余额 11、流水 2 条', r.data.coins === 11 && r.data.txns.length === 2, JSON.stringify(r.data));
ok('签到流水是「每日签到 +1」', r.data.txns[0].delta === 1 && r.data.txns[0].label === '每日签到', JSON.stringify(r.data.txns[0]));
ok('当天已签到标记为 true', r.data.checked === true);
ok('流水余额与顺序正确', r.data.txns[0].balance === 11 && r.data.txns[1].balance === 10, JSON.stringify(r.data.txns));

console.log('== /api/me 也带余额');
r = await call('GET', '/api/me', undefined, cookie);
ok('个人资料接口返回 coins', r.data.coins === 11, JSON.stringify(r.data.coins));

console.log('== 广场发帖：纯文字免费，带图扣 1（直接改库准备好昵称）');
const meId = r.data.id;
sql(`UPDATE users SET nickname = '金币帖${stamp}', reviewed = 1, status = 'active' WHERE id = '${meId}'`);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// 2026-12 起发帖必须带岛（src/posts.js 校验 BOARD_KEYS），这里固定发在「交友」岛
const BOARD = 'friend';
r = await call('POST', '/api/posts', { content: '纯文字帖不扣币', board: BOARD }, cookie);
ok('纯文字发帖成功', r.status === 200 && !!r.data.id, JSON.stringify(r.data));
ok('纯文字帖子不返回扣币新余额', r.data.coins === undefined, JSON.stringify(r.data.coins));
let coins = await call('GET', '/api/me/coins', undefined, cookie);
ok('纯文字发帖后余额仍是 11、无新增流水', coins.data.coins === 11 && coins.data.txns.length === 2, JSON.stringify(coins.data));

await sleep(3200);
r = await call('POST', '/api/posts', { content: '这张带图，要花 1 个币', board: BOARD, images: [{ type: 'image/png', data: PNG }] }, cookie);
ok('带图发帖成功并扣 1，返回余额 10', r.status === 200 && r.data.images.length === 1 && r.data.coins === 10, JSON.stringify(r.data));
coins = await call('GET', '/api/me/coins', undefined, cookie);
ok('余额 10，流水最新是「带图发帖 -1」', coins.data.coins === 10 && coins.data.txns[0].reason === 'post_image' && coins.data.txns[0].delta === -1 && coins.data.txns[0].label === '带图发帖' && coins.data.txns[0].balance === 10,
  JSON.stringify(coins.data.txns[0]));

await sleep(3200);
r = await call('POST', '/api/posts', { content: '坏图不扣币', board: BOARD, images: [{ type: 'image/png', data: 'AAAA' }] }, cookie);
ok('坏图片被拒（400）', r.status === 400, JSON.stringify(r.data));
coins = await call('GET', '/api/me/coins', undefined, cookie);
ok('坏图片被拒后余额仍是 10', coins.data.coins === 10, JSON.stringify(coins.data.coins));

console.log('== 余额不足时不能发带图帖');
sql(`UPDATE users SET coins = 0 WHERE id = '${meId}'`);
await sleep(3200);
r = await call('POST', '/api/posts', { content: '没钱还想发图', board: BOARD, images: [{ type: 'image/png', data: PNG }] }, cookie);
ok('余额 0 发起带图帖被拒 403', r.status === 403 && r.data.error.includes('鱼板币不够'), JSON.stringify(r.data));
const after = await call('GET', '/api/posts', undefined, cookie);
ok('被拒的帖子没有进时间线', !after.data.list.some(p => p.content === '没钱还想发图'), JSON.stringify(after.data.list.map(p => p.content)));
coins = await call('GET', '/api/me/coins', undefined, cookie);
ok('余额仍是 0、没有扣款流水', coins.data.coins === 0 && coins.data.txns.filter(t => t.reason === 'post_image').length === 1, JSON.stringify(coins.data.txns.slice(0, 3)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

