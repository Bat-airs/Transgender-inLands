// 社交登录端到端（GitHub / Google / X）
// 自起一个假的身份提供方（mock IdP），再起一个隔离的 wrangler dev 指过去，
// 按真实 OAuth 2.0 授权码流程跑：授权跳转 → 回调换码 → 取资料 → 建档 / 直接登录。
// 这里不碰真账号、不出网，也不需要真凭据。
// 用法：node test/social-api.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const MOCK_PORT = 8792;
const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = '.wrangler-socialtest';
const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64url = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* ============ 假身份提供方 ============ */
// 每个平台一套场景数据，测试可以中途改（换邮箱、故意让换码失败等）
const mock = {
  // state -> { platform, challenge }
  pending: new Map(),
  x: { id: '90001', username: 'yuki_x', name: '雪', email: '', tokenFails: false },
  gh: { id: '4242', login: 'yuki-gh', name: '雪 GH', email: 'gh@example.com', emailVerified: true, tokenFails: false },
  gg: { sub: 'sub-777', name: '雪 GG', email: 'gg@example.com', emailVerified: true, tokenFails: false },
  // 记录最后一次授权请求的参数，供断言
  lastAuthorize: null,
};

const sendJson = (res, code, obj) => {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
};
const redirectTo = (res, url) => {
  res.writeHead(302, { location: url, 'content-length': 0 });
  res.end();
};
const readBody = req => new Promise(r => {
  let d = '';
  req.on('data', c => { d += c; });
  req.on('end', () => r(new URLSearchParams(d)));
});

const idp = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
  const path = u.pathname;

  // --- 授权端点：记下 challenge，把用户「带回」worker 的 callback ---
  if (path === '/x/authorize' || path === '/gh/authorize' || path === '/gg/authorize') {
    const platform = path.split('/')[1];
    mock.lastAuthorize = Object.fromEntries(u.searchParams);
    const state = u.searchParams.get('state') || '';
    mock.pending.set(state, { platform, challenge: u.searchParams.get('code_challenge') || '' });
    const back = new URL(u.searchParams.get('redirect_uri'));
    back.searchParams.set('code', 'code-' + platform + '-' + state.slice(0, 6));
    back.searchParams.set('state', state);
    return redirectTo(res, back.toString());
  }

  // --- 换码端点 ---
  if (path === '/x/token' || path === '/gh/token' || path === '/gg/token') {
    const platform = path.split('/')[1];
    const form = await readBody(req);
    const cfg = mock[platform];
    if (cfg.tokenFails) return sendJson(res, 400, { error: 'invalid_grant' });

    const state = (mock.lastAuthorize && mock.lastAuthorize.state) || '';
    const pend = mock.pending.get(state) || {};
    // 有 PKCE 的平台要能证明挑战是 verifier 的哈希
    if (pend.challenge) {
      const verifier = form.get('code_verifier') || '';
      const got = b64url(crypto.createHash('sha256').update(verifier).digest());
      mock.tokenCheck = { ok: got === pend.challenge, verifierLen: verifier.length };
      if (got !== pend.challenge) return sendJson(res, 400, { error: 'invalid_request', hint: 'pkce_mismatch' });
    } else {
      mock.tokenCheck = { ok: true, verifierLen: 0 };
    }
    if (platform === 'x') {
      // confidential client 必须用 Basic，且 body 里不该再带 client_id
      const auth = req.headers.authorization || '';
      mock.tokenBasic = auth.startsWith('Basic ');
      mock.tokenBodyHasClientId = form.has('client_id');
    }
    return sendJson(res, 200, { token_type: 'bearer', access_token: platform + '-access-token', expires_in: 7200 });
  }

  // --- 资料端点 ---
  if (path === '/x/userinfo') {
    const x = mock.x;
    return sendJson(res, 200, {
      data: {
        id: x.id, username: x.username, name: x.name,
        ...(x.email ? { confirmed_email: x.email } : {}),
      },
    });
  }
  if (path === '/gh/user') return sendJson(res, 200, { id: Number(mock.gh.id), login: mock.gh.login, name: mock.gh.name });
  if (path === '/gh/user/emails') {
    const g = mock.gh;
    return sendJson(res, 200, g.email ? [{ email: g.email, primary: true, verified: g.emailVerified }] : []);
  }
  if (path === '/gg/userinfo') {
    const g = mock.gg;
    return sendJson(res, 200, { sub: g.sub, email: g.email, email_verified: g.emailVerified, name: g.name });
  }

  res.writeHead(404, { 'content-length': 0 });
  res.end();
});

await new Promise(r => idp.listen(MOCK_PORT, '127.0.0.1', r));

/* ============ 隔离的 worker ============ */
// 上次异常退出可能留下 worker 占着目录，删不掉就报一句人话，别丢一堆栈
try {
  fs.rmSync(PERSIST, { recursive: true, force: true });
} catch {
  console.log(`  !! ${PERSIST} 删不掉（多半是上次的 wrangler dev 还活着，占用的端口 ${PORT}）。`);
  console.log(`     先结束它再跑：Get-NetTCPConnection -LocalPort ${PORT} -State Listen | % { Stop-Process -Id $_.OwningProcess -Force }`);
  process.exit(1);
}
execSync(`"${WRANGLER}" d1 execute transgender-inlands --local --persist-to ${PERSIST} --file=schema.sql`,
  { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// 邀请码直接写库（invite_required 默认为 1，注册要用）
const sql = q => execSync(
  `"${WRANGLER}" d1 execute transgender-inlands --local --persist-to ${PERSIST} --json --command "${q.replace(/\s+/g, ' ').replace(/"/g, '\\"')}"`,
  { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const t0 = Math.floor(Date.now() / 1000);
sql(`INSERT OR REPLACE INTO invites (code, note, max_uses, uses, expires_at, disabled, created_by, created_at) VALUES ('SOCIALTEST', 'social-api', 50, 0, NULL, 0, 'test', ${t0})`);

const dev = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1',
  '--persist-to', PERSIST,
  // wrangler.toml 里 SOCIAL_HIDDEN = "x"（线上先把 X 挂着），这里覆盖成哨兵值 none
  // （没有任何 provider 叫这个名字，等于「一个都不藏」），否则测的就是下线状态，
  // X 全开的那条通路根本没被覆盖到。
  '--var', 'SOCIAL_HIDDEN:none',
  '--var', `X_CLIENT_ID:x-test-client`,
  '--var', `X_CLIENT_SECRET:x-test-secret`,
  '--var', `X_AUTHORIZE_URL:http://127.0.0.1:${MOCK_PORT}/x/authorize`,
  '--var', `X_TOKEN_URL:http://127.0.0.1:${MOCK_PORT}/x/token`,
  '--var', `X_USERINFO_URL:http://127.0.0.1:${MOCK_PORT}/x/userinfo`,
  '--var', `GITHUB_AUTHORIZE_URL:http://127.0.0.1:${MOCK_PORT}/gh/authorize`,
  '--var', `GITHUB_TOKEN_URL:http://127.0.0.1:${MOCK_PORT}/gh/token`,
  '--var', `GITHUB_USERINFO_URL:http://127.0.0.1:${MOCK_PORT}/gh`,
  '--var', `GOOGLE_AUTHORIZE_URL:http://127.0.0.1:${MOCK_PORT}/gg/authorize`,
  '--var', `GOOGLE_TOKEN_URL:http://127.0.0.1:${MOCK_PORT}/gg/token`,
  '--var', `GOOGLE_USERINFO_URL:http://127.0.0.1:${MOCK_PORT}/gg/userinfo`,
], { cwd: process.cwd(), stdio: ['ignore', 'ignore', 'pipe'], shell: process.platform === 'win32' });

let devErr = '';
dev.stderr.on('data', d => { devErr += d.toString(); });

function cleanup() {
  // wrangler dev 会再 fork 出 workerd，只 kill 外壳会留下子进程占着端口和目录；按进程树杀。
  if (dev.pid) {
    try {
      if (process.platform === 'win32') execSync(`taskkill /PID ${dev.pid} /T /F`, { stdio: 'ignore' });
      else process.kill(-dev.pid, 'SIGKILL');
    } catch {}
  }
  try { dev.kill(); } catch {}
  try { idp.close(); } catch {}
}
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });

let up = false;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) { up = true; break; } } catch {}
  await sleep(500);
}
if (!up) {
  console.log('  FAIL worker 没起来，跳过全部');
  console.log(devErr.slice(-2000));
  process.exit(1);
}

/* ============ 流程工具 ============ */
const get = (p, cookie = '') => fetch(BASE + p, { redirect: 'manual', headers: cookie ? { cookie } : {} });
const post = async (p, body, cookie = '') => {
  const r = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body), redirect: 'manual',
  });
  let data = null; try { data = await r.json(); } catch {}
  const sc = r.headers.get('set-cookie');
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : '', location: r.headers.get('location') };
};

// 走完一轮第三方授权：拿 start 的跳转 → 交给 mock 授权端点 → 落到本站 callback
async function authorize(provider) {
  const start = await get(`/api/auth/${provider}/start`);
  const loc = start.headers.get('location') || '';
  if (!loc) return { error: 'no_authorize_redirect', status: start.status };
  const authUrl = new URL(loc);
  const idpRes = await fetch(authUrl.toString(), { redirect: 'manual' });
  const cbUrl = idpRes.headers.get('location');
  if (!cbUrl) return { error: 'no_callback_redirect' };
  const cb = await fetch(cbUrl, { redirect: 'manual' });
  const sc = cb.headers.get('set-cookie');
  return {
    authUrl,
    status: cb.status,
    location: cb.headers.get('location') || '',
    cookie: sc ? sc.split(';')[0] : '',
  };
}
const ticketOf = loc => {
  const m = /[?&]social_signup=([^&]+)/.exec(loc || '');
  return m ? decodeURIComponent(m[1]) : '';
};

/* ============ 1. 配置可见性 ============ */
{
  const r = await fetch(BASE + '/api/config');
  const cfg = await r.json();
  ok('X 已在第三方登录列表里显示为可用', cfg.social && cfg.social.x === true, JSON.stringify(cfg.social));
  ok('GitHub / Google 也仍然可用', cfg.social.github === true && cfg.social.google === true, JSON.stringify(cfg.social));
}

/* ============ 2. 授权跳转的参数 ============ */
{
  const start = await get('/api/auth/x/start');
  const a = new URL(start.headers.get('location'));
  ok('X 授权跳到自定义的授权端点', a.origin + a.pathname === `http://127.0.0.1:${MOCK_PORT}/x/authorize`, a.toString());
  ok('带上了 client_id', a.searchParams.get('client_id') === 'x-test-client', a.searchParams.get('client_id'));
  ok('带上了 state', !!a.searchParams.get('state'));
  ok('scope 默认只读资料', a.searchParams.get('scope') === 'users.read', a.searchParams.get('scope'));
  ok('走 PKCE（S256）', a.searchParams.get('code_challenge_method') === 'S256' && !!a.searchParams.get('code_challenge'));
  ok('回调地址指向本站', (a.searchParams.get('redirect_uri') || '').endsWith('/api/auth/x/callback'), a.searchParams.get('redirect_uri'));
}

/* ============ 3. 新用户：授权 → 继续注册 → 建档 ============ */
let xTicket = '';
let xCookie = '';
{
  const run = await authorize('x');
  ok('X 新用户授权后落到继续注册页', run.location.includes('social_signup='), run.location);
  xTicket = ticketOf(run.location);
  ok('拿到了继续注册的 ticket', !!xTicket);
  ok('换码时用了 PKCE 且校验一致', mock.tokenCheck && mock.tokenCheck.ok, JSON.stringify(mock.tokenCheck));
  ok('换码用的是 Basic 认证', mock.tokenBasic === true);
  ok('Basic 认证时 body 里不再重复 client_id', mock.tokenBodyHasClientId === false);

  const info = await (await fetch(BASE + '/api/auth/social/signup-info?ticket=' + xTicket)).json();
  ok('继续注册页认出平台是 X', info.provider === 'x' && info.label === 'X', JSON.stringify(info));
  ok('拿到 X 的昵称', info.name === '雪', info.name);
  ok('X 没开邮箱权限时不带邮箱', info.email === '' && info.emailVerified === false, JSON.stringify(info));
  ok('默认要邀请码', info.inviteRequired === true);

  const done = await post('/api/auth/social/signup', { ticket: xTicket, handle: 'yukix1', invite: 'SOCIALTEST' });
  ok('提交继续注册后建号并登录', done.status === 200 && done.data && done.data.ok === true, JSON.stringify(done.data));
  ok('发下了本站会话 cookie', done.cookie.startsWith('sid='), done.cookie);
  xCookie = done.cookie;

  const me = await (await fetch(BASE + '/api/me', { headers: { cookie: xCookie } })).json();
  ok('新账号的登录方式里有 X', (me.logins || []).includes('x'), JSON.stringify(me.logins));
  ok('新账号用户名已生效', me.handle === 'yukix1', me.handle);
}

/* ============ 4. 老用户：再授权一次直接登录 ============ */
{
  const run = await authorize('x');
  ok('X 老用户再授权直接登录，不再问注册', run.status === 302 && run.location === '/' && run.cookie.startsWith('sid='), run.location + ' / ' + run.cookie);
  const me = await (await fetch(BASE + '/api/me', { headers: { cookie: run.cookie } })).json();
  ok('登进来的还是同一个账号', me.handle === 'yukix1', me.handle);
}

/* ============ 5. X 开了邮箱权限：邮箱自动带入（邀请码照旧，本站是邀请制） ============ */
{
  const start = await get('/api/auth/x/start');
  const a = new URL(start.headers.get('location'));
  ok('默认 scope 下不会多要邮箱权限', a.searchParams.get('scope') === 'users.read', a.searchParams.get('scope'));

  mock.x = { id: '90002', username: 'yuki_x2', name: '雪二号', email: 'x2@example.com', tokenFails: false };
  const run = await authorize('x');
  const ticket = ticketOf(run.location);
  const info = await (await fetch(BASE + '/api/auth/social/signup-info?ticket=' + ticket)).json();
  ok('X 返回 confirmed_email 时被认成已验证邮箱', info.email === 'x2@example.com' && info.emailVerified === true, JSON.stringify(info));
  ok('有已验证邮箱也要邀请码（本站邀请制）', info.inviteRequired === true, JSON.stringify(info));

  const noInvite = await post('/api/auth/social/signup', { ticket, handle: 'yukix2' });
  ok('不填邀请码会被拦住', noInvite.status >= 400, JSON.stringify(noInvite.data));

  const done = await post('/api/auth/social/signup', { ticket, handle: 'yukix2', invite: 'SOCIALTEST' });
  ok('带上邀请码就能建号', done.status === 200 && done.data && done.data.ok === true, JSON.stringify(done.data));
  const me = await (await fetch(BASE + '/api/me', { headers: { cookie: done.cookie } })).json();
  ok('平台返回的已验证邮箱落到了账号上', me.email === 'x2@example.com', me.email);
}

/* ============ 6. X 的已验证邮箱合并到已有邮箱账号 ============ */
{
  // 先直接造一个「邮箱注册的老账号」
  sql(`INSERT OR REPLACE INTO users (id, uid, email, handle, email_verified_at, status, nickname, created_at) VALUES ('oldmail000000000000000000000001','30000001','old@example.com','oldmailuser',${t0},'active','',${t0})`);
  mock.x = { id: '90003', username: 'yuki_x3', name: '雪三号', email: 'old@example.com', tokenFails: false };
  const run = await authorize('x');
  ok('同邮箱的 X 身份直接并进老账号，不再走注册', run.location === '/' && run.cookie.startsWith('sid='), run.location);
  const me = await (await fetch(BASE + '/api/me', { headers: { cookie: run.cookie } })).json();
  ok('并进来的是那个老账号', me.handle === 'oldmailuser', me.handle);
  ok('登录方式里同时有邮箱和 X', (me.logins || []).includes('email') && (me.logins || []).includes('x'), JSON.stringify(me.logins));
}

/* ============ 7. 失败路径 ============ */
{
  // 伪造 state
  const bad = await fetch(`${BASE}/api/auth/x/callback?code=abc&state=not-a-real-state`, { redirect: 'manual' });
  ok('state 对不上时回登录页报错', (bad.headers.get('location') || '').includes('login_error='), bad.headers.get('location'));

  // 用户取消授权
  const denied = await fetch(`${BASE}/api/auth/x/callback?error=access_denied&state=x`, { redirect: 'manual' });
  ok('用户取消授权时报 social_denied', (denied.headers.get('location') || '').includes('login_error=social_denied'), denied.headers.get('location'));

  // 换码失败
  mock.x = { id: '90004', username: 'yuki_x4', name: '雪四号', email: '', tokenFails: true };
  const run = await authorize('x');
  ok('平台换码失败时报 social_token', run.location.includes('login_error=social_token'), run.location);
  mock.x.tokenFails = false;
}

/* ============ 8. GitHub 走同一条通路（防重构回归） ============ */
{
  const run = await authorize('github');
  ok('GitHub 仍能走通并落到继续注册', run.location.includes('social_signup='), run.location);
  const info = await (await fetch(BASE + '/api/auth/social/signup-info?ticket=' + ticketOf(run.location))).json();
  ok('GitHub 的已验证邮箱被识别', info.provider === 'github' && info.email === 'gh@example.com' && info.emailVerified === true, JSON.stringify(info));
}

/* ============ 9. Google 走同一条通路 ============ */
{
  const run = await authorize('google');
  ok('Google 仍能走通并落到继续注册', run.location.includes('social_signup='), run.location);
  const info = await (await fetch(BASE + '/api/auth/social/signup-info?ticket=' + ticketOf(run.location))).json();
  ok('Google 的邮箱被识别', info.provider === 'google' && info.email === 'gg@example.com' && info.emailVerified === true, JSON.stringify(info));
}

console.log(`\n社交登录：${pass} 通过，${fail} 失败`);
cleanup();
process.exit(fail ? 1 : 0);
