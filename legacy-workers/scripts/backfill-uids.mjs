// 给老用户回填 8 位数字 UID（只补 uid 为空的，不动已有的）
// 用法：node scripts/backfill-uids.mjs   （需本地 wrangler dev 或至少建过库）
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';
const BASE = `"${WRANGLER}" d1 execute transgender-inlands --local`;
const exec = args => execSync(`${BASE} ${args}`, { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const rows = q => JSON.parse(exec(`--json --command "${q.replace(/"/g, '\\"')}"`))[0].results || [];

const gen = () => String(crypto.randomInt(1, 10)) + Array.from({ length: 7 }, () => crypto.randomInt(0, 10)).join('');

const missing = rows("SELECT id FROM users WHERE uid IS NULL OR uid = ''").map(r => r.id);
const used = new Set(rows('SELECT uid FROM users WHERE uid IS NOT NULL').map(r => r.uid));
console.log(`待分配 ${missing.length} 个用户，已有 UID ${used.size} 个`);

if (!missing.length) { console.log('全部用户都有 UID 了。'); process.exit(0); }

const lines = [];
for (const id of missing) {
  let u;
  do { u = gen(); } while (used.has(u));
  used.add(u);
  lines.push(`UPDATE users SET uid = '${u}' WHERE id = '${id}' AND (uid IS NULL OR uid = '');`);
}
const tmp = path.join(os.tmpdir(), `transgender-inlands-uids-${Date.now()}.sql`);
fs.writeFileSync(tmp, lines.join('\n'), 'utf8');
try { exec(`--file "${tmp}"`); } finally { fs.rmSync(tmp, { force: true }); }

const left = rows("SELECT COUNT(*) n FROM users WHERE uid IS NULL OR uid = ''")[0].n;
const bad = rows("SELECT COUNT(*) n FROM users WHERE uid IS NOT NULL AND (length(uid) <> 8 OR uid GLOB '*[^0-9]*')")[0].n;
console.log(`完成：仍缺 UID ${left} 个，格式异常 ${bad} 个`);
process.exit(left || bad ? 1 : 0);
