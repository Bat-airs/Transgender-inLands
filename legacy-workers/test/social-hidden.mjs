// 第三方登录「暂时下线」：SOCIAL_HIDDEN=x 时前后端都当它不存在。
// 三件事必须同时成立，缺一件就等于没下线：
//   1. /api/config 里 social.x 为 false，且 socialHidden 里有 'x'（前端据此不画按钮）
//   2. 前端登录页连灰按钮都不出现（不是 disabled，是没有）
//   3. 直接敲 /api/auth/x/start 被拒（503），/callback 也回 social_off（不给绕过留口子）
// 同时验证「只藏一个」不会连坐别的平台：GitHub 照常可用。
// 用法：node test/social-hidden.mjs
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import { launch, newPage, closeAll, ok as bok, summary as bsummary, sleep } from './_browser.mjs';

const PORT = 8796;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = '.wrangler-socialhidden';
const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};

/* ============ 1. 纯逻辑：只靠 import 就能验，不用起 worker ============ */
{
  const m = await import('../src/social.js');
  const env = { X_CLIENT_ID: 'x-id', GITHUB_CLIENT_ID: 'gh-id', SOCIAL_HIDDEN: 'x' };
  ok('下线的 X 不计入可用列表', m.socialEnabled(env).x === false, JSON.stringify(m.socialEnabled(env)));
  ok('没下线的 GitHub 仍然可用', m.socialEnabled(env).github === true, JSON.stringify(m.socialEnabled(env)));
  ok('socialHidden 原样透出', JSON.stringify(m.socialHidden(env)) === '["x"]', JSON.stringify(m.socialHidden(env)));
  const env2 = { ...env, SOCIAL_HIDDEN: ' x , ,GITHUB ' };
  ok('SOCIAL_HIDDEN 容错：空格 / 空项 / 大小写', JSON.stringify(m.socialHidden(env2)) === '["x","github"]', JSON.stringify(m.socialHidden(env2)));
  ok('点名后 GitHub 也被摘掉', m.socialEnabled(env2).github === false);
  ok('不设 SOCIAL_HIDDEN 时不影响任何平台', m.socialEnabled({ X_CLIENT_ID: 'a', GITHUB_CLIENT_ID: 'b' }).x === true);
}

/* ============ 2. 起一个只藏 X 的 worker ============ */
try { fs.rmSync(PERSIST, { recursive: true, force: true }); }
catch {
  console.log(`  !! ${PERSIST} 删不掉（多半是上次的 wrangler dev 还活着，占着 ${PORT}）。`);
  process.exit(1);
}
execSync(`"${WRANGLER}" d1 execute transgender-inlands --local --persist-to ${PERSIST} --file=schema.sql`,
  { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const dev = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1',
  '--persist-to', PERSIST,
  '--var', 'X_CLIENT_ID:x-test-client',
  '--var', 'X_CLIENT_SECRET:x-test-secret',
  '--var', 'SOCIAL_HIDDEN:x',
], { cwd: process.cwd(), stdio: ['ignore', 'ignore', 'pipe'], shell: process.platform === 'win32' });

let devErr = '';
dev.stderr.on('data', d => { devErr += d.toString(); });

function cleanup() {
  if (dev.pid) {
    try {
      if (process.platform === 'win32') execSync(`taskkill /PID ${dev.pid} /T /F`, { stdio: 'ignore' });
      else process.kill(-dev.pid, 'SIGKILL');
    } catch {}
  }
  try { dev.kill(); } catch {}
}
process.on('exit', cleanup);

let up = false;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) { up = true; break; } } catch {}
  await sleep(500);
}
if (!up) {
  console.log('  FAIL worker 没起来，跳过接口断言');
  console.log(devErr.slice(-2000));
  process.exit(1);
}

/* ============ 3. 接口层：藏住的平台连入口都不给 ============ */
{
  const cfg = await (await fetch(BASE + '/api/config')).json();
  ok('/api/config 里 X 不可用', cfg.social && cfg.social.x === false, JSON.stringify(cfg.social));
  ok('/api/config 透出 socialHidden', JSON.stringify(cfg.socialHidden) === '["x"]', JSON.stringify(cfg.socialHidden));
  ok('/api/config 里 GitHub 不受影响', cfg.social.github === true, JSON.stringify(cfg.social));

  const startX = await fetch(BASE + '/api/auth/x/start', { redirect: 'manual' });
  ok('直接敲 X 的 /start 被拒（503）', startX.status === 503, String(startX.status));

  const cbX = await fetch(BASE + '/api/auth/x/callback?code=abc&state=x', { redirect: 'manual' });
  const locX = cbX.headers.get('location') || '';
  ok('X 的 /callback 也回 social_off', cbX.status === 302 && locX.includes('login_error=social_off'), locX);

  const startGh = await fetch(BASE + '/api/auth/github/start', { redirect: 'manual' });
  const locGh = startGh.headers.get('location') || '';
  ok('GitHub 的 /start 照常跳到平台授权页', startGh.status === 302 && /^https:\/\/github\.com\/login\/oauth\/authorize/.test(locGh), locGh);
}

/* ============ 4. 前端：登录页没有 X 按钮（不是灰的，是没有） ============ */
{
  const { chrome, errors } = await launch('socialhidden');
  const p = await newPage();
  await p.sendS('Page.navigate', { url: BASE + '/#/login' });
  await sleep(2500);
  const keys = await p.ev("[...document.querySelectorAll('#app [data-social]')].map(b=>b.dataset.social).join(',')");
  ok('登录页不画 X（是没画，不是 disabled）', !keys.split(',').includes('x'), JSON.stringify(keys));
  ok('GitHub 仍画着', keys.split(',').includes('github'), JSON.stringify(keys));
  ok('占位文案里不再提 X', !(await p.ev("(document.querySelector('#app')||{}).innerText||''")).includes('GitHub / Google / X'));

  await p.sendS('Page.navigate', { url: BASE + '/#/' });
  await sleep(2500);
  const homeKeys = await p.ev("[...document.querySelectorAll('#homeLogin [data-social]')].map(b=>b.dataset.social).join(',')");
  ok('首页登录卡同样没有 X', !homeKeys.split(',').includes('x'), JSON.stringify(homeKeys));
  ok('前端没有未捕获异常', errors.length === 0, errors.join(' | '));
  await chrome.kill();
}

console.log(`\n第三方登录下线：${pass} 通过，${fail} 失败`);
cleanup();
await closeAll();
process.exit(fail ? 1 : 0);
