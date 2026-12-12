// 边框贪吃蛇单测：直接打开 examples/home-snake.html，验证只在页面外圈活动、画布透明、能接管方向键
// 用法：node test/snake-band.mjs
import fs from 'node:fs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
import os from 'node:os';
import path from 'node:path';

const FILE = 'file:///' + path.resolve('examples/home-snake.html').replace(/\\/g, '/');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { chrome } = await launch("snake-band");
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Page.navigate', { url: FILE });
ok('页面加载并开始移动', await waitFor('Array.isArray(window.__cells) && window.__cells.length > 0'));

const geo = await evaluate(`(()=>{const cv=document.getElementById('c');const s=getComputedStyle(cv);
  return {w:innerWidth,h:innerHeight,pos:s.position,pe:s.pointerEvents,
    cw:cv.getBoundingClientRect().width,ch:cv.getBoundingClientRect().height};})()`);
ok('画布 fixed 铺满视口、不吃鼠标', geo.pos === 'fixed' && geo.pe === 'none' && Math.abs(geo.cw - geo.w) <= 1 && Math.abs(geo.ch - geo.h) <= 1, JSON.stringify(geo));

const VW = geo.w, VH = geo.h, CELL = 22;
const COLS = Math.max(14, Math.floor(VW / CELL)), ROWS = Math.max(9, Math.floor(VH / CELL));
const BAND = Math.max(2, Math.min(4, Math.round(Math.min(COLS, ROWS) * 0.12)));
const inBand = (x, y) => x < BAND || y < BAND || x >= COLS - BAND || y >= ROWS - BAND;

let samples = 0, outside = 0, moved = 0, prev = null, spread = { x0: 999, x1: -1, y0: 999, y1: -1 };
const t0 = Date.now();
while (Date.now() - t0 < 4500) {
  const cells = await evaluate('window.__cells || []');
  if (cells && cells.length) {
    samples++;
    for (const [x, y] of cells) if (!inBand(x, y)) outside++;
    const head = cells[0];
    spread.x0 = Math.min(spread.x0, head[0]); spread.x1 = Math.max(spread.x1, head[0]);
    spread.y0 = Math.min(spread.y0, head[1]); spread.y1 = Math.max(spread.y1, head[1]);
    if (prev && (prev[0] !== head[0] || prev[1] !== head[1])) moved++;
    prev = head;
  }
  await sleep(120);
}
ok('全程只在外圈活动（' + samples + ' 次采样）', samples > 5 && outside === 0, 'outside=' + outside);
ok('确实在移动', moved > 3, 'moved=' + moved);
ok('活动范围覆盖到两个方向', (spread.x1 - spread.x0) >= 10 || (spread.y1 - spread.y0) >= 8, JSON.stringify(spread));

const alpha = await evaluate(`(()=>{const cv=document.getElementById('c'),c=cv.getContext('2d');
  const d=c.getImageData(0,0,cv.width,cv.height).data;let a=0,n=0;
  for(let y=0;y<cv.height;y+=40)for(let x=0;x<cv.width;x+=40){a+=d[(y*cv.width+x)*4+3];n++}
  return a/n;})()`);
ok('画布大部分是透明的（不压住正文）', alpha < 60, 'avgAlpha=' + alpha.toFixed(1));

// 方向键接管：按住左键后应提示手动
await evaluate("window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}));1");
await sleep(500);
ok('方向键可以接管', await evaluate("document.getElementById('hint').textContent.includes('手动')"));

const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(os.tmpdir(), 'snake-band.png'), Buffer.from(data, 'base64'));

await closeAll();
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
