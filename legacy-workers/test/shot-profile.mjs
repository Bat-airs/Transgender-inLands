import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 演示 / 截图工具：给测试账户 test1 补一份完整资料（头像 + 相册 + 性别等），再截三张图
// 用法：node test/shot-profile.mjs
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OUT = path.resolve('test');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const EMAIL = 'test1@example.com';
const b64 = f => fs.readFileSync(path.join(OUT, 'demo-album', f)).toString('base64');

async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.251', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}

await (async () => {
  const rc = await call('POST', '/api/auth/request-code', { email: EMAIL });
  if (!rc.d.devCode) throw new Error('没拿到本地验证码：' + JSON.stringify(rc.d));
  const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(EMAIL).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email: EMAIL, code: rc.d.devCode });
  if (vc.status !== 200) throw new Error('登录失败：' + JSON.stringify(vc.d));
  const cookie = vc.cookie;
  const me = (await call('GET', '/api/me', undefined, cookie)).d;

  // 头像 + 三张相册（先清掉旧图，方便换配色后重拍）
  await call('DELETE', '/api/me/avatar', undefined, cookie);
  const oldAlb = (await call('GET', '/api/me', undefined, cookie)).d.album || [];
  for (const a of oldAlb) await call('DELETE', '/api/me/album/img/' + a.id, undefined, cookie);
  await call('POST', '/api/me/avatar', { type: 'image/png', data: b64('a1.png') }, cookie);
  for (const f of ['a1.png', 'a2.png', 'a3.png']) {
    await call('POST', '/api/me/album/img', { type: 'image/png', data: b64(f) }, cookie);
  }
  const now = (await call('GET', '/api/me', undefined, cookie)).d;
  const put = await call('PUT', '/api/me/profile', {
    nickname: now.nickname, city: now.city,
    region: now.region || '朝阳', district: now.district || '朝阳区',
    gender: now.gender || 'mtf', gender_vis: 'public',
    bio: now.bio || '做前端的，周末想找人一起逛展。',
    hrt_start: now.hrt_start || '2022-03', hrt_vis: 'public',
    birthday: now.birthday || '', birthday_vis: now.birthday_vis || 'hidden',
    twitter: now.twitter || 'xiaolu', twitter_vis: 'public',
    album_vis: 'public',
    contact_type: now.contact_type, contact_value: now.contact_value, contact_visibility: now.contact_visibility,
    intent: now.intent,
  }, cookie);
  console.log('资料保存', put.status, JSON.stringify(put.d));
  await call('POST', '/admin/api/user', { id: me.id, action: 'approve' });
  console.log('账号', me.id, '已通过审核');

  // 截图
  const { chrome } = await launch("shot-profile");
  const __p = await newPage();
  const { sendS } = __p;
  const go = async url => { await sendS('Page.navigate', { url }); await sleep(1000); };
  await sendS('Page.enable'); await sendS('Runtime.enable');
  await sendS('Network.enable');
  await sendS('Network.setCookie', { name: 'sid', value: cookie.split('=')[1], domain: '127.0.0.1', path: '/' });

  await go(BASE + '/#/me/edit');
  await waitFor("!!document.querySelector('#pf') && document.querySelector('#album').children.length >= 3");
  await shot('profile-demo-me.png');

  await go(BASE + '/#/me/home');
  await waitFor("!!document.querySelector('#edboard')");
  await sleep(600);
  await shot('profile-demo-editor.png');

  await go(BASE + '/#/u/' + me.id);
  await waitFor("!!document.querySelector('.pub-hero')");
  await waitFor("!!document.querySelector('.home-md')");
  await sleep(1200);
  await shot('profile-demo-public.png');

  await closeAll();
  process.exit(0);
})();

