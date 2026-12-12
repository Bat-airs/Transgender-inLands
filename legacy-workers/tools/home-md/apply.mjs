#!/usr/bin/env node
// 把 tools/home-md/home.md 写进 site_config.home_md（首页「群岛」顶部展示的主页正文）。
// 用法：node tools/home-md/apply.mjs [--persist .wrangler-v031] [--dry]
// 走 wrangler d1 execute --file，避免命令行长度/转义把 Markdown 弄坏。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const pIdx = argv.indexOf('--persist');
const persist = pIdx >= 0 ? argv[pIdx + 1] : '';

const md = readFileSync(join(here, 'home.md'), 'utf8');
const WRANGLER = process.platform === 'win32' ? '.\\node_modules\\.bin\\wrangler.cmd' : './node_modules/.bin/wrangler';
const args = ['d1', 'execute', 'transgender-inlands', '--local'];
if (persist) args.push('--persist-to', persist);

// 用参数绑定的思路：SQLite 字面量里单引号翻倍
const lit = md.replace(/'/g, "''");
const sql = `INSERT INTO site_config (k, v, updated_by, updated_at)
VALUES ('home_md', '${lit}', 0, CAST(strftime('%s','now') AS INTEGER) * 1000)
ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at;`;

const tmp = mkdtempSync(join(tmpdir(), 'home-md-'));
const file = join(tmp, 'apply.sql');
writeFileSync(file, sql, 'utf8');

console.log(`Markdown ${md.length} 字符 → home_md（${persist || '默认持久化目录'}）`);
if (dry) {
  console.log('--- 预览 SQL 前 200 字 ---');
  console.log(sql.slice(0, 200));
  process.exit(0);
}

args.push('--file', file);
// Windows 上 wrangler 是 .cmd，execFile 不能直接跑，必须经 shell
const out = execFileSync(WRANGLER, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], shell: true });
console.log(out.trim().split('\n').slice(-6).join('\n'));
