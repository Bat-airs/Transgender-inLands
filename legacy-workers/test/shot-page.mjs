// 通用截图小工具：node test/shot-page.mjs <url> <out.png> [宽] [高]
import fs from 'node:fs';
import { launch, newPage, sleep, closeAll } from './_browser.mjs';

const [url, out = 'shot.png', w = '1180', h = '950'] = process.argv.slice(2);
if (!url) { console.error('用法: node test/shot-page.mjs <url> <out.png> [宽] [高]'); process.exit(1); }

const { chrome } = await launch('shot-page', {
  context: { viewport: { width: +w, height: +h } },
});
const __p = await newPage();
const { sendS } = __p;
await sendS('Page.navigate', { url });
await sleep(2500);
const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(data, 'base64'));
console.log('saved ' + out + ' (' + fs.statSync(out).size + ' bytes)');
await closeAll();
process.exit(0);
