import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 纪念墙照片真浏览器测试：后台选图/预览/保存缩略图 → 前台显示照片 + 点击放大 + 无照片回退首字
// 用法：node test/memorial-ui.mjs   需要本地 8787 的 wrangler dev（DEV_MODE=1）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rows, mint, mintAdmin, dropAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}

const stamp = Date.now();
const NAME = `纪念照片UI${stamp}`;

/* ---------- 起 Chrome ---------- */
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-chrome-mem-'));
const { chrome } = await launch("memorial-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
// 后台现在有独立账号（asid）：造一个测试管理员 + 会话，塞进浏览器（测完删掉）
const { cookie: adminCookie } = mintAdmin('memtest', 'memtest-pass-123');
await sendS('Network.enable');
await sendS('Network.setCookie', { name: 'asid', value: adminCookie.slice('asid='.length), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });

/* ---------- 1. 后台：选照片、预览、保存 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#memorials' });
ok('后台纪念墙页加载', await waitFor("!!document.querySelector('#mf') && !!document.querySelector('#mpick')"));

// 造一张 320x240 的图，塞进隐藏的 file input
await evaluate(`(() => {
  window.__pick = null;
  const orig = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__pick = this; return; } return orig.call(this); };
  return true;
})()`);
await evaluate("document.querySelector('#mpick').click()");
ok('照片选择器打开', await waitFor("!!window.__pick"));
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const g = cv.getContext('2d');
  g.fillStyle = '#8a6a7a'; g.fillRect(0, 0, 320, 240);
  g.fillStyle = '#f4e7d8'; g.beginPath(); g.arc(160, 110, 52, 0, Math.PI * 2); g.fill();
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'mem.png', { type: 'image/png' }));
  const inp = window.__pick; inp.files = dt.files; inp.dispatchEvent(new Event('change'));
  return true;
})()`);
ok('照片上传后预览显示', await waitFor("(()=>{const p=document.querySelector('#mprev');return p && !p.hidden && p.naturalWidth>0})()"));
ok('预览旁的「删除照片」按钮出现', await waitFor("(()=>{const b=document.querySelector('#mclear');return b && !b.hidden})()"));

await evaluate(`(() => {
  document.querySelector('#mn').value = ${JSON.stringify(NAME)};
  document.querySelector('#my').value = '1970年1月1日—2026年6月1日';
  document.querySelector('#mn').dispatchEvent(new Event('input'));
  document.querySelector('#mf').querySelector('button[type=submit]').click();
  return true;
})()`);
ok('保存后列表出现新条目缩略图', await waitFor(`(() => {
  const tr = [...document.querySelectorAll('.utable tbody tr')].find(x => x.textContent.includes(${JSON.stringify(NAME)}));
  return !!(tr && tr.querySelector('img.mem-thumb') && tr.querySelector('img.mem-thumb').naturalWidth > 0);
})()`), await evaluate("document.querySelector('#app').textContent.slice(0,200)"));
await shot('admin-memorials.png');

/* ---------- 2. 前台：照片、放大、无照片回退 ---------- */
await sendS('Page.navigate', { url: BASE + '/memorial.html' });
ok('前台卡片显示照片', await waitFor(`(() => {
  const c = [...document.querySelectorAll('.mem-card')].find(x => x.textContent.includes(${JSON.stringify(NAME)}));
  return !!(c && c.querySelector('.mem-av img') && c.querySelector('.mem-av img').naturalWidth > 0);
})()`));
ok('没照片的条目不显示破图、用首字占位', await evaluate(`(() => {
  const c = [...document.querySelectorAll('.mem-card')].find(x => x.textContent.includes('无名者'));
  return !!(c && c.querySelector('.mem-av.no') && c.querySelector('.mem-av.no .ini'));
})()`));
ok('照片外框可点击放大', await evaluate("!!document.querySelector('.mem-av[data-src]')"));
await evaluate("document.querySelector('.mem-av[data-src]').click()");
ok('点击后大图浮层打开', await waitFor("document.querySelector('#memview').classList.contains('on') && document.querySelector('#memview img').naturalWidth > 0"));
await shot('memorial.png');
await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
ok('Esc 关闭大图', await waitFor("!document.querySelector('#memview').classList.contains('on')"));

/* ---------- 清理 ---------- */
const AC = { cookie: adminCookie, 'content-type': 'application/json' };
const list = await (await fetch(BASE + '/admin/api/memorials', { headers: AC })).json();
const row = (list.items || []).find(x => x.name === NAME);
if (row) await fetch(BASE + '/admin/api/memorials/delete', { method: 'POST', headers: AC, body: JSON.stringify({ id: row.id }) });
const after = await (await fetch(BASE + '/api/memorials')).json();
ok('测试条目已清理', !(after.items || []).some(x => x.name === NAME));
dropAdmin('memtest');

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));
await closeAll();
process.exit(badN ? 1 : 0);

