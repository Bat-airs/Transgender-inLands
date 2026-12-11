import './dev-admin.mjs';
// 二次验证（TOTP）接口测试：node test/totp-api.mjs（需本地 8787 的 wrangler dev）
import crypto from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let cookie = '';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);   // 测试专用假 IP，避免本机发码配额

async function call(method, path, body, opt = {}) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie && !opt.noCookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && !opt.noCookie) cookie = sc.split(';')[0];
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const admin = (method, path, body) => call(method, '/admin/api' + path, body, { noCookie: true });

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  const out = [];
  let bits = 0, value = 0;
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
const stepOf = ms => Math.floor(ms / 1000 / 30);
function totp(secret, step) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 2 ** 32), 0);
  buf.writeUInt32BE(step % 2 ** 32, 4);
  const mac = crypto.createHmac('sha1', b32decode(secret)).update(buf).digest();
  const off = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(off) & 0x7fffffff) % 1e6).padStart(6, '0');
}

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

console.log('== 注册一个账号');
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: '2FA 测试' });
const email = `totp-${Date.now()}@example.com`;
const t0 = Date.now();
const rc = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.data.devCode, invite: inv.data.code });
ok('注册登录成功', vc.status === 200 && cookie.startsWith('sid='), JSON.stringify(vc.data));

console.log('== 绑定');
const st0 = await call('GET', '/api/me/2fa');
ok('默认没绑定', st0.data?.enabled === false, JSON.stringify(st0.data));
const setup = await call('POST', '/api/me/2fa/setup');
ok('生成密钥和 otpauth 链接', setup.status === 200 && /^[A-Z2-7]{16,}$/.test(setup.data.secret) && setup.data.uri.startsWith('otpauth://totp/'), JSON.stringify(setup.data).slice(0, 160));
const step = stepOf(Date.now());
const code0 = totp(setup.data.secret, step);
const badEnable = await call('POST', '/api/me/2fa/enable', { code: '000000' });
ok('错误验证码不能绑定', badEnable.status === 400, JSON.stringify(badEnable.data));
const enable = await call('POST', '/api/me/2fa/enable', { code: code0 });
ok('正确验证码绑定成功', enable.status === 200 && enable.data.ok === true, JSON.stringify(enable.data));
const st1 = await call('GET', '/api/me/2fa');
ok('状态变成已绑定', st1.data?.enabled === true);
const reSetup = await call('POST', '/api/me/2fa/setup');
ok('已绑定后不能再生成新密钥', reSetup.status === 400, JSON.stringify(reSetup.data));

console.log('== 登录要二次验证码');
await call('POST', '/api/auth/logout');
cookie = '';
ok('已退出', !cookie);
// 同一邮箱两次发码要隔 60 秒；等过第一次发码的时间点再继续
await sleep(Math.max(0, 61000 - (Date.now() - t0)));
const code1 = totp(setup.data.secret, step + 1);
const rc2 = await call('POST', '/api/auth/request-code', { email }, { noCookie: true });
const noTotp = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc2.data.devCode });
ok('只输邮箱码不能登录', noTotp.status === 401 && noTotp.data?.needTotp === true, JSON.stringify(noTotp.data));
const wrongTotp = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc2.data.devCode, totp: '123456' });
ok('错验证器码不能登录', wrongTotp.status === 401 && wrongTotp.data?.needTotp === true, JSON.stringify(wrongTotp.data));
const withTotp = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc2.data.devCode, totp: code1 });
ok('邮箱码 + 验证器码登录成功（邮箱码没被错码烧掉）', withTotp.status === 200 && cookie.startsWith('sid='), JSON.stringify(withTotp.data));

console.log('== 关闭');
const badDisable = await call('POST', '/api/me/2fa/disable', { code: '000000' });
ok('错误验证码不能关闭', badDisable.status === 400, JSON.stringify(badDisable.data));
const disable = await call('POST', '/api/me/2fa/disable', { code: code1 });
ok('正确验证码关闭成功', disable.status === 200, JSON.stringify(disable.data));
const st2 = await call('GET', '/api/me/2fa');
ok('关闭后状态为未绑定', st2.data?.enabled === false);

await admin('POST', '/invites/disable', { code: inv.data.code });
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

