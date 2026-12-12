// 二次验证绑定要出二维码：真 Chrome 打开对话框 → 解二维码 → 内容必须等于 otpauth 链接
// 用法：node test/totp-qr-ui.mjs（需本地 8787 的 wrangler dev）
import crypto from 'node:crypto';
import { launch, newPage, closeAll } from './_browser.mjs';
import fs from 'node:fs';
import { mint } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

/* TOTP：和 totp-api.mjs 同一套算法 */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  const out = []; let bits = 0, value = 0;
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, step = Math.floor(Date.now() / 1000 / 30)) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 2 ** 32), 0);
  buf.writeUInt32BE(step % 2 ** 32, 4);
  const mac = crypto.createHmac('sha1', b32decode(secret)).update(buf).digest();
  const off = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(off) & 0x7fffffff) % 1e6).padStart(6, '0');
}

const me = mint('test1@example.com');

/* ---------- 起 Chrome ---------- */
const { chrome, errors } = await launch("totp-qr-ui");
const __p = await newPage();
const { sendS, ev } = __p;
const go = async h => { await sendS('Page.navigate', { url: BASE + '/' + h }); await sleep(2500); };
const click = async sel => { await ev(`document.querySelector(${JSON.stringify(sel)})?.click()`); await sleep(700); };
await sendS('Network.setCookie', { name: 'sid', value: me.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });

console.log('== 打开「我的」，点绑定验证器');
await go('#/me/edit');
await sleep(800);
await click('#tfbtn');
await sleep(1200);

const box = await ev(`(() => {
  const b = document.querySelector('#dlg #qrbox');
  const svg = b && b.querySelector('svg');
  return {
    hasBox: !!b,
    hasSvg: !!svg,
    svgAttrs: svg ? { w: svg.getAttribute('width'), h: svg.getAttribute('height'), viewBox: svg.getAttribute('viewBox') } : null,
    paths: svg ? svg.querySelectorAll('path,rect').length : 0,
    secret: (document.querySelector('#dlg code.secret') || {}).textContent || '',
    uri: (Array.from(document.querySelectorAll('#dlg .mini.muted')).find(p => p.textContent.startsWith('otpauth://')) || {}).textContent || '',
    failText: (b && b.classList.contains('qr-fail')) ? b.textContent : ''
  };
})()`);
ok('对话框里有二维码容器', box.hasBox, JSON.stringify(box).slice(0, 200));
ok('渲染出了 SVG 二维码', box.hasSvg && box.paths > 0, JSON.stringify(box.svgAttrs) + ' paths=' + box.paths);
ok('手动密钥和 otpauth 链接仍保留在 <details> 里', /^[A-Z2-7]{16,}$/.test(box.secret.trim()) && box.uri.startsWith('otpauth://totp/'), box.secret + ' | ' + box.uri.slice(0, 60));

console.log('== 解二维码，内容必须是 otpauth 链接');
const src = fs.readFileSync('test/vendor/jsQR.js', 'utf8');
await ev(`(() => { const s = document.createElement('script'); s.textContent = ${JSON.stringify(src)}; document.head.appendChild(s); return typeof window.jsQR; })()`);
const decoded = await ev(`(async () => {
  const svg = document.querySelector('#dlg #qrbox svg');
  const str = new XMLSerializer().serializeToString(svg);
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(str);
  const img = new Image();
  img.width = 400; img.height = 400;
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg 转图片失败')); img.src = url; });
  const cv = document.createElement('canvas'); cv.width = 400; cv.height = 400;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, 400, 400);
  cx.drawImage(img, 0, 0, 400, 400);
  const data = cx.getImageData(0, 0, 400, 400);
  const r = window.jsQR(data.data, 400, 400);
  return r ? r.data : null;
})()`);
ok('二维码能被解码器读出内容', !!decoded, String(decoded).slice(0, 80));
ok('二维码内容 = 对话框里给的 otpauth 链接', decoded === box.uri, String(decoded) + ' vs ' + box.uri);

console.log('== 扫完填码绑定');
const code = totp(box.secret.trim());
await ev(`(() => { const i = document.querySelector('#dlg #ecode'); i.value = ${JSON.stringify(code)}; return i.value; })()`);
await click('#dlg #eok');
await sleep(1200);
const state = await ev(`(document.querySelector('#twofa #tfstate') || {}).textContent || ''`);
ok('填对码后绑定成功（状态文案变了）', /已绑定/.test(state), state);

const apiState = await (await fetch(BASE + '/api/me/2fa', { headers: { cookie: me.cookie } })).json();
ok('接口状态也是已绑定', apiState.enabled === true, JSON.stringify(apiState));
await fetch(BASE + '/api/me/2fa/disable', { method: 'POST', headers: { 'content-type': 'application/json', cookie: me.cookie }, body: JSON.stringify({ code: totp(box.secret.trim()) }) });

ok('全程没有 JS 异常', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(`\n== ${pass} passed, ${fail} failed`);
await closeAll();
process.exit(fail ? 1 : 0);

