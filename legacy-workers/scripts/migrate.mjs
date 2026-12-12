// 把 migrations/*.sql 按序号跑进指定的本地 D1 库，跑过的记在 d1_migrations 里。
//
// 为什么需要它：本地库是 --persist-to <目录> 建出来的，一个目录一个库。
// 以前靠手动 wrangler d1 execute 一条条灌，结果就是 .wrangler-v031 停在了 026，
// 027 的 weight 列、031 的 meet_bottles.kind/vis 都没进去，而代码早就按新结构写了——
// 表现为「后台保存题目 500」「新库跑 schema.sql 建 idx_meet_bottles_kind 失败」。
//
// 用法：
//   node scripts/migrate.mjs                     # 默认 .wrangler（wrangler dev 不传 --persist-to 时用）
//   node scripts/migrate.mjs --persist .wrangler-v031
//   node scripts/migrate.mjs --persist .wrangler-v031 --dry    # 只列出没跑过的
//
// 迁移文件必须是可重复执行安全的（IF NOT EXISTS / 先查再加列）。
// ALTER TABLE ADD COLUMN 在 SQLite 里没有 IF NOT EXISTS，所以这里在执行前
// 先按 pragma_table_info 跳过已存在的列。

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIG_DIR = path.join(ROOT, 'migrations');

const argv = process.argv.slice(2);
const getArg = (name, dflt = '') => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const persist = getArg('--persist', '.wrangler');
const dry = argv.includes('--dry');

/* ---------- 找到这个 persist 目录下的 D1 sqlite ---------- */

function findDb(dir) {
  const base = path.join(ROOT, persist);
  const d1 = path.join(base, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const stateD1 = path.join(base, 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject');
  for (const d of [d1, stateD1]) {
    if (!fs.existsSync(d)) continue;
    const files = fs.readdirSync(d)
      .filter(f => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
      .map(f => ({ f, p: path.join(d, f), size: fs.statSync(path.join(d, f)).size }))
      .filter(x => x.size > 0)
      .sort((a, b) => b.size - a.size);
    if (files.length) return files[0].p;
  }
  return null;
}

const dbFile = findDb(persist);
if (!dbFile) {
  console.error(`找不到 ${persist} 下的 D1 库文件。先跑一次 wrangler dev 建库，或检查 --persist 路径。`);
  process.exit(2);
}

/* ---------- sqlite3 封装 ---------- */

// 用 node:sqlite（Node 22+）更稳，但本机 Node 版本不保证；统一走 sqlite3.exe。
// sqlite3.exe 不在 PATH 时可用 SQLITE3 环境变量指定。
const SQLITE = process.env.SQLITE3 || 'sqlite3';

function run(sql, { json = false } = {}) {
  const args = [dbFile];
  if (json) args.push('-json');
  args.push(sql);
  const out = execFileSync(SQLITE, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.trim();
}

function all(sql) {
  const out = run(sql, { json: true });
  if (!out) return [];
  return JSON.parse(out);
}

function exec(sql) {
  // 多语句：走 stdin，避免命令行长度限制与引号问题
  execFileSync(SQLITE, [dbFile], { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/* ---------- 迁移台账 ---------- */

exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  checksum   TEXT NOT NULL DEFAULT ''
);`);

const applied = new Map(all("SELECT name, checksum FROM d1_migrations").map(r => [r.name, r.checksum]));

/* ---------- 预处理：SQLite 没有 ADD COLUMN IF NOT EXISTS ---------- */

// ALTER TABLE x ADD COLUMN c ... → 已存在就整条丢掉。
// 顺带识别「CREATE INDEX ... ON 表(新列)」，但那种情况交给迁移自己用 IF NOT EXISTS 保证。
function stripExistingAddColumn(sql) {
  const out = [];
  const lines = sql.split('\n');
  for (const line of lines) {
    const m = line.match(/^\s*ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)\b/i);
    if (m) {
      const [, table, col] = m;
      const has = all(`SELECT 1 AS x FROM pragma_table_info('${table}') WHERE name = '${col}'`).length > 0;
      if (has) {
        out.push(`-- [skip] ${table}.${col} 已存在`);
        continue;
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

/* ---------- 主流程 ---------- */

const files = fs.readdirSync(MIG_DIR).filter(f => f.endsWith('.sql')).sort();
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

console.log(`库文件： ${path.relative(ROOT, dbFile)}`);
console.log(`迁移数： ${files.length}，已记录： ${applied.size}\n`);

const todo = [];
for (const f of files) {
  const sql = fs.readFileSync(path.join(MIG_DIR, f), 'utf8');
  const sum = sha(sql);
  if (applied.has(f)) {
    if (applied.get(f) && applied.get(f) !== sum) {
      console.log(`  ! ${f} 内容已变（跑过的是 ${applied.get(f)}，现在是 ${sum}）——跳过，别二次改线上结构`);
    }
    continue;
  }
  todo.push({ f, sql, sum });
}

if (!todo.length) {
  console.log('没有待执行的迁移。');
  process.exit(0);
}

for (const t of todo) console.log(`  + ${t.f}`);
if (dry) {
  console.log('\n--dry：只列出，不执行。');
  process.exit(0);
}

console.log('');
let failed = 0;
for (const t of todo) {
  const prepared = stripExistingAddColumn(t.sql);
  try {
    exec(prepared);
    exec(`INSERT INTO d1_migrations (name, applied_at, checksum) VALUES ('${t.f}', ${Math.floor(Date.now() / 1000)}, '${t.sum}');`);
    console.log(`  ok  ${t.f}`);
  } catch (e) {
    failed++;
    console.error(`  FAIL ${t.f}`);
    console.error(String(e.stderr || e.message).trim().split('\n').slice(0, 6).join('\n'));
  }
}

console.log(`\n完成：成功 ${todo.length - failed} 条，失败 ${failed} 条。`);
process.exit(failed ? 1 : 0);
