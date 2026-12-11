// 用现成的测试会话截图私信页：node test/im-shot.mjs <输出文件> [threadId]
import { execSync } from 'node:child_process';
import { launch, newPage, closeAll } from './_browser.mjs';
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const out = process.argv[2] || 'test/im-final.png';
const tid = process.argv[3] || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';
const sql = q => execSync(`"${WRANGLER}" d1 execute transgender-inlands --local --json --command "${q.replace(/"/g, '\\"')}"`,
  { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const rows = q => JSON.parse(sql(q))[0].results || [];

const u = rows(`SELECT id FROM users WHERE email = 'test8@example.com'`)[0];
if (!u) throw new Error('没有 test8 账号');
const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
const h = crypto.createHash('sha256').update(token).digest('hex');
const t = Math.floor(Date.now() / 1000);
sql(`INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ('${h}','${u.id}',${t + 30 * 86400},${t},${t})`);

const { chrome } = await launch("im-shot");
const __p = await newPage();
const { sendS } = __p;
await sendS('Network.setCookie', { name: 'sid', value: token, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true });
await sendS('Page.navigate', { url: BASE + '/#/im' + (tid ? '/' + tid : '') });
await sleep(3000);
const { data } = await sendS('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(data, 'base64'));
console.log('saved ' + out + ' (' + fs.statSync(out).size + ' bytes)');
await closeAll();
setTimeout(() => process.exit(0), 400);
