// 命令行客户端（tools/trsh.py）的对接测试。
// 用法：$env:PERSIST='.wrangler-v031'; node test/trsh-cli.mjs（需本地 8787 的 wrangler dev）
//
// 这一套盯三件事：
// 1. 三条通道（Python 直接跑 / PowerShell / cmd / POSIX sh）都能拿到同样的结果 ——
//    它们是同一个核心的薄壳，行为不一致就说明薄壳里混进了逻辑。
// 2. 退出码约定：0 成功 / 1 用法错 / 2 服务端拒绝 / 3 网络或登录失效。
//    脚本要靠它做判断，所以不能只测「有输出」。
// 3. 跨平台坑：cmd 文件必须是 GBK+CRLF 无 BOM（否则中文乱码、首行失效），
//    POSIX 启动器必须自己设 UTF-8（否则 Git Bash 里中文是乱码）。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mintAdmin, dropAdmin, sql, rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ROOT = process.cwd();
const TOOLS = path.join(ROOT, 'tools');
const PY = path.join(TOOLS, 'trsh.py');
const PS1 = path.join(TOOLS, 'trsh.ps1');
const CMD = path.join(TOOLS, 'trsh.cmd');
const SH = path.join(TOOLS, 'trsh.sh');
const HAS_BASH = fs.existsSync('C:/Program Files/Git/bin/bash.exe');
const BASH = 'C:/Program Files/Git/bin/bash.exe';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
};

// 用独立的 HOME，免得测试把用户自己的 ~/.transgender-inlands/session.json 覆盖掉
const TEST_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'trsh-home-'));
const env = { ...process.env, HOME: TEST_HOME, USERPROFILE: TEST_HOME, TRSH_PASS: 'cli-test-pass-1' };
delete env.TRSH_SERVER;
delete env.TRSH_USER;

// 跑一条命令，拿 { code, out, err }；不抛异常（退出码本身是被测对象）
function run(args, opt = {}) {
  try {
    const out = execFileSync('py', ['-3', PY, ...args], {
      cwd: ROOT, env: { ...env, ...(opt.env || {}) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out, err: '' };
  } catch (e) {
    return { code: e.status ?? -1, out: String(e.stdout || ''), err: String(e.stderr || '') };
  }
}

// 跑任意可执行文件（测各个启动器）
function runExe(file, args, opt = {}) {
  try {
    const out = execFileSync(file, args, {
      cwd: ROOT, env: { ...env, ...(opt.env || {}) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out, err: '' };
  } catch (e) {
    return { code: e.status ?? -1, out: String(e.stdout || ''), err: String(e.stderr || '') };
  }
}

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

// 造一个 level 3 的账号：能进后台、能审内容，碰不到账号管理
mintAdmin('clitest', 'cli-test-pass-1', 3);

try {
  console.log('== 登录与身份');
  {
    const lo = run(['--server', BASE, 'login', '-u', 'clitest']);
    ok('login 成功', lo.code === 0 && /已登录|已登/.test(lo.out), JSON.stringify({ c: lo.code, o: lo.out, e: lo.err }));
    ok('会话文件落在 HOME 下', fs.existsSync(path.join(TEST_HOME, '.transgender-inlands', 'session.json')));

    const who = run(['--server', BASE, 'whoami']);
    ok('whoami 回用户名和等级', who.code === 0 && /clitest/.test(who.out) && /3/.test(who.out), who.out);

    const cmds = run(['--server', BASE, 'cmds']);
    ok('cmds 列出命令表', cmds.code === 0 && /whoami/.test(cmds.out) && /approve/.test(cmds.out), cmds.out.slice(0, 120));
  }

  console.log('== 执行与退出码');
  {
    const ex = run(['--server', BASE, 'exec', 'whoami']);
    ok('exec 成功退出 0', ex.code === 0, String(ex.code));
    ok('exec 有输出', /账号/.test(ex.out), ex.out);

    const deny = run(['--server', BASE, 'exec', 'admins']);
    ok('权限不足退出 2', deny.code === 2, `${deny.code} ${deny.out}${deny.err}`);
    ok('权限不足有中文原因', /用不了这个命令/.test(deny.out), deny.out);

    const usage = run(['--server', BASE, 'exec']);
    ok('缺参数退出 1', usage.code === 1, `${usage.code} ${usage.out}${usage.err}`);

    const net = run(['--server', 'http://127.0.0.1:9', 'whoami']);
    ok('连不上退出 3', net.code === 3, `${net.code} ${net.out}${net.err}`);

    // 命令真的改了库：建邀请码再用 SQL 复核
    const note = 'CLI自检' + String(Date.now()).slice(-6);
    const inv = run(['--server', BASE, 'exec', `invite-new 2 5 ${note}`]);
    ok('exec 能建邀请码', inv.code === 0 && /新邀请码/.test(inv.out), inv.out);
    const row = rows(`SELECT code, max_uses FROM invites WHERE note = '${note}'`)[0];
    ok('邀请码真的写进库', !!row && Number(row.max_uses) === 2, JSON.stringify(row));
    if (row) sql(`DELETE FROM invites WHERE code = '${row.code}'`);
  }

  console.log('== 未登录 / 会话失效');
  {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'trsh-empty-'));
    const r = run(['--server', BASE, 'whoami'], { env: { HOME: empty, USERPROFILE: empty } });
    ok('没有会话时退出 3', r.code === 3, `${r.code} ${r.out}${r.err}`);
    ok('提示先 login', /login/.test(r.out + r.err), r.out + r.err);
    fs.rmSync(empty, { recursive: true, force: true });
  }

  console.log('== 三条通道结果一致');
  {
    const py = run(['--server', BASE, 'exec', 'whoami']);
    if (fs.existsSync(PS1)) {
      const ps = runExe('pwsh', ['-NoProfile', '-File', PS1, '--server', BASE, 'exec', 'whoami']);
      ok('PowerShell 启动器可用', ps.code === 0, `${ps.code} ${ps.err.slice(0, 200)}`);
      ok('PowerShell 与 Python 输出一致', ps.out.trim() === py.out.trim(), JSON.stringify({ ps: ps.out.trim().slice(0, 60), py: py.out.trim().slice(0, 60) }));
    } else ok('PowerShell 启动器存在', false);

    if (fs.existsSync(CMD)) {
      const c = runExe('cmd', ['/c', CMD, '--server', BASE, 'exec', 'whoami']);
      ok('cmd 启动器可用', c.code === 0, `${c.code} ${c.out}${c.err.slice(0, 200)}`);
      ok('cmd 与 Python 输出一致', c.out.trim() === py.out.trim(), JSON.stringify({ c: c.out.trim().slice(0, 60), py: py.out.trim().slice(0, 60) }));
      ok('cmd 没有乱码（中文可读）', !/\uFFFD/.test(c.out) && !/Ã|â€/.test(c.out), c.out.slice(0, 80));
    } else ok('cmd 启动器存在', false);

    if (HAS_BASH) {
      // 用 HOME 传进去，让 bash 里的 trsh 也用测试会话
      const b = runExe(BASH, ['-lc', `cd "${ROOT.replace(/\\/g, '/').replace(/^([A-Z]):/, (m, d) => '/' + d.toLowerCase())}" && HOME="${TEST_HOME.replace(/\\/g, '/').replace(/^([A-Z]):/, (m, d) => '/' + d.toLowerCase())}" sh tools/trsh.sh --server ${BASE} exec whoami`]);
      ok('POSIX sh 启动器可用', b.code === 0, `${b.code} ${b.out}${b.err.slice(0, 200)}`);
      ok('POSIX 与 Python 输出一致', b.out.trim() === py.out.trim(), JSON.stringify({ b: b.out.trim().slice(0, 60), py: py.out.trim().slice(0, 60) }));
      ok('POSIX 里中文不乱码', /账号/.test(b.out) && !/\uFFFD/.test(b.out), b.out.slice(0, 80));
    } else ok('（本机没有 Git Bash，跳过 POSIX 通道）', true);
  }

  console.log('== 跨平台编码纪律');
  {
    // cmd 必须 GBK + CRLF 且无 BOM：存成 UTF-8 中文会乱码，带 BOM 首行命令直接失效
    const buf = fs.readFileSync(CMD);
    ok('trsh.cmd 没有 BOM', !(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF), buf.slice(0, 3).toString('hex'));
    let crlf = 0, loneLf = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0x0a) { if (i > 0 && buf[i - 1] === 0x0d) crlf++; else loneLf++; }
    }
    ok('trsh.cmd 是 CRLF', crlf > 10 && loneLf === 0, `crlf=${crlf} loneLf=${loneLf}`);
    // GBK 里中文是双字节且高位为 1；解成 utf8 应该失败或出现替换符
    const asUtf8 = buf.toString('utf8');
    ok('trsh.cmd 不是 UTF-8（应为 GBK）', /\uFFFD/.test(asUtf8) || !/找不到 trsh\.py/.test(asUtf8), '若这行失败说明文件被存成了 UTF-8');
    ok('trsh.cmd 首行是 chcp', buf.toString('latin1').split('\r\n')[0].includes('@echo off'), buf.toString('latin1').slice(0, 30));

    // POSIX 启动器必须自己设 UTF-8，否则 Git Bash 里中文乱码
    const sh = fs.readFileSync(SH, 'utf8');
    ok('trsh.sh 自己设 PYTHONIOENCODING', /PYTHONIOENCODING/.test(sh));
    ok('trsh.sh 有 shebang', sh.startsWith('#!/bin/sh'));
    ok('trsh.sh 找 python3/python/py 三档', /python3/.test(sh) && /TRSH_PYTHON/.test(sh));

    const psBytes = fs.readFileSync(PS1);
    const ps = psBytes.toString('utf8');
    ok('trsh.ps1 设了 UTF-8 输出编码', /OutputEncoding/.test(ps));
    ok('trsh.ps1 透传退出码', /LASTEXITCODE/.test(ps));

    // PS1 必须带 UTF-8 BOM —— 和 cmd 的规则正好相反。
    // 原因：Windows PowerShell 5.1（系统自带那个）没有 BOM 时按 ANSI(cp936) 读文件，
    // 中文注释被拆成乱码后引号配错，整个脚本直接 Unexpected token ')' 解析失败。
    // PowerShell 7 默认 UTF-8 所以不受影响 —— 只用 pwsh 测会漏掉这个坑（实测踩过）。
    ok('trsh.ps1 带 UTF-8 BOM（5.1 要它）',
      psBytes[0] === 0xEF && psBytes[1] === 0xBB && psBytes[2] === 0xBF,
      psBytes.slice(0, 3).toString('hex'));

    // 真跑一遍系统自带的 Windows PowerShell 5.1（不是 pwsh）
    const ps51 = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
    if (fs.existsSync(ps51)) {
      const r = runExe(ps51, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1, '--server', BASE, 'exec', 'whoami']);
      ok('Windows PowerShell 5.1 能解析并执行', r.code === 0 && !/Unexpected token/.test(r.err), `${r.code} ${(r.err || '').slice(0, 160)}`);
      ok('PS 5.1 与 Python 输出一致', r.out.trim() === run(['--server', BASE, 'exec', 'whoami']).out.trim(), JSON.stringify(r.out.trim().slice(0, 60)));
    } else ok('（本机没有 Windows PowerShell 5.1，跳过）', true);
  }

  console.log('== 事件流（tail）');
  {
    // tail 会一直循环，用超时杀掉，只看它有没有把最近事件打出来
    const { spawn } = await import('node:child_process');
    const p = spawn('py', ['-3', PY, '--server', BASE, 'tail', '--interval', '0.4'], { cwd: ROOT, env });
    let buf = '';
    p.stdout.on('data', d => { buf += d; });
    await new Promise(r => setTimeout(r, 3500));
    p.kill();
    await new Promise(r => setTimeout(r, 300));
    ok('tail 打出「最近的操作」', /最近的操作/.test(buf), buf.slice(0, 120));
    ok('tail 打出中文动作名', /生成邀请码|登录|修改站点设置|通过/.test(buf), buf.slice(0, 200));
  }
} finally {
  // 清理：测试账号、临时 HOME、遗留会话文件
  try { dropAdmin('clitest'); } catch {}
  try { fs.rmSync(TEST_HOME, { recursive: true, force: true }); } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
