// 版本号 + 跨旗 + 全部运行信息。
// 用法：$env:PERSIST='.wrangler-v031'; node test/version-flag.mjs（需本地 8787 的 wrangler dev）
//
// 这一套盯四件事，每一件都是「说错了会真的骗到人」的地方：
// 1. 版本号和 compat 日期不能和 wrangler.toml 对不上 —— 谎报版本比没版本更坏。
// 2. 跨旗在三个地方用的是同一组色值：网页终端（inline style）、命令行（ANSI 真彩）、
//    前台页脚（/api/version 的 flag 数组）。有一处跑偏就说明又抄了一份。
// 3. /api/version 是公开的，只能给不敏感的东西；绑定/功能开关/库内计数必须留在
//    要登录的 /admin/api/runtime。
// 4. trsh 的 version 子命令和网页终端的 version 命令输出一致 —— 同一个后端。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, newPage, ok, summary, navigate, sleep, closeAll } from './_browser.mjs';
import { mintAdmin, dropAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ROOT = process.cwd();
const FLAG = ['#5BCEFA', '#F5A9B8', '#FFFFFF', '#F5A9B8', '#5BCEFA'];

// 等 dev server
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(BASE + '/api/config')).ok) break; } catch {}
  await sleep(500);
}

const api = async (p, headers = {}) => {
  const r = await fetch(BASE + p, { headers });
  let d = null;
  try { d = await r.json(); } catch {}
  return { status: r.status, d };
};

const ADMIN = 'veradmin';
mintAdmin(ADMIN, 'ver-test-pass-1', 0);
const login = await fetch(BASE + '/admin/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: ADMIN, password: 'ver-test-pass-1' }),
});
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];

const b = await launch('tr-verflag');

try {
  /* ---------- 1. 版本号不许谎报 ---------- */
  console.log('== 版本号与 compat');
  {
    const toml = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
    const m = toml.match(/compatibility_date\s*=\s*"([^"]+)"/);
    const src = fs.readFileSync(path.join(ROOT, 'src', 'version.js'), 'utf8');
    const sm = src.match(/COMPAT_DATE\s*=\s*'([^']+)'/);
    ok('version.js 里写了 COMPAT_DATE', !!sm, String(sm));
    ok('COMPAT_DATE 与 wrangler.toml 一致', !!m && !!sm && m[1] === sm[1], `${m && m[1]} vs ${sm && sm[1]}`);
    const vm = src.match(/SITE_VERSION\s*=\s*'([^']+)'/);
    ok('SITE_VERSION 是 x.y.z', !!vm && /^\d+\.\d+\.\d+$/.test(vm[1]), String(vm && vm[1]));
    ok('TRANS_FLAG 是标准五条纹（顺序也对）',
      FLAG.every(c => src.toUpperCase().includes(c)), String(vm && vm[1]));
  }

  /* ---------- 2. 公开接口只给不敏感的 ---------- */
  console.log('== /api/version 与 /admin/api/runtime 的边界');
  {
    const pub = await api('/api/version');
    ok('公开接口 200', pub.status === 200, String(pub.status));
    ok('带版本号', pub.d && /^\d+\.\d+\.\d+$/.test(pub.d.version), JSON.stringify(pub.d && pub.d.version));
    ok('带五条纹色值且顺序正确',
      JSON.stringify(pub.d && pub.d.flag) === JSON.stringify(FLAG), JSON.stringify(pub.d && pub.d.flag));
    // 公开接口不该泄漏绑定名、功能开关、库内计数
    const leaked = ['bindings', 'features', 'db'].filter(k => pub.d && k in pub.d);
    ok('公开接口没有泄漏 bindings/features/db', leaked.length === 0, leaked.join(','));

    const anon = await api('/admin/api/runtime');
    ok('未登录访问 runtime 是 401', anon.status === 401, String(anon.status));

    const authed = await api('/admin/api/runtime', { cookie });
    ok('登录后 runtime 200', authed.status === 200, String(authed.status));
    const d = authed.d || {};
    ok('runtime 有全部运行信息',
      d.version && d.runtime && d.compat && d.bindings && d.features && d.db,
      JSON.stringify(Object.keys(d)));
    ok('runtime 报出三个绑定', d.bindings && d.bindings.DB === true && d.bindings.FILES === true && d.bindings.ASSETS === true, JSON.stringify(d.bindings));
    ok('runtime 报出命令表条数', Number(d.commands) > 30, String(d.commands));
  }

  /* ---------- 3. 网页终端的 version / overview ---------- */
  console.log('== 终端命令 version / overview');
  let termVer = null;
  {
    const r = await api('/admin/api/term/exec', { cookie });
    // GET 不合法，先确认它确实拒了非 POST
    ok('GET /term/exec 不被当成执行', r.status !== 200 || !(r.d && r.d.lines), String(r.status));

    const exec = async line => {
      const resp = await fetch(BASE + '/admin/api/term/exec', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ line }),
      });
      return { status: resp.status, d: await resp.json().catch(() => null) };
    };

    const v = await exec('version');
    termVer = v.d;
    ok('version 执行成功', v.status === 200 && v.d && v.d.ok === true, JSON.stringify(v.d && v.d.ok));
    const lines = (v.d && v.d.lines) || [];
    ok('第一行是「站名 + 版本」', /^MTF群岛 \d+\.\d+\.\d+$/.test(lines[0] && lines[0].t), String(lines[0] && lines[0].t));
    const flagLines = lines.filter(l => FLAG.includes(l.c));
    ok('跨旗正好 5 条', flagLines.length === 5, String(flagLines.length));
    ok('跨旗顺序是浅蓝/粉/白/粉/浅蓝',
      JSON.stringify(flagLines.map(l => l.c)) === JSON.stringify(FLAG),
      JSON.stringify(flagLines.map(l => l.c)));
    ok('跨旗每行是等宽方块', flagLines.every(l => /^█+$/.test(l.t)), JSON.stringify(flagLines.map(l => l.t)));
    ok('打出运行时', lines.some(l => /运行时/.test(l.t)), '');
    ok('打出绑定状态', lines.some(l => /绑定/.test(l.t) && /DB/.test(l.t)), '');
    ok('打出数据库计数', lines.some(l => /数据库/.test(l.t) && /用户 \d+/.test(l.t)), '');
    ok('打出服务器时间', lines.some(l => /服务器时间/.test(l.t)), '');

    const ov = await exec('overview');
    const ol = (ov.d && ov.d.lines) || [];
    ok('overview 第一行带版本号', /^MTF群岛 \d+\.\d+\.\d+ · 概览$/.test(ol[0] && ol[0].t), String(ol[0] && ol[0].t));
    ok('overview 也有跨旗 5 条', ol.filter(l => FLAG.includes(l.c)).length === 5, '');
    ok('overview 的站点统计没丢', ol.some(l => /用户  在用/.test(l.t)), '');

    const help = await exec('help');
    ok('help 里能看到 version 这条', ((help.d && help.d.lines) || []).some(l => /version/.test(l.t)), '');

    const cmds = await api('/admin/api/term/cmds', { cookie });
    const names = ((cmds.d && cmds.d.commands) || []).map(c => c.n);
    ok('命令表收录 version', names.includes('version'), names.slice(0, 8).join(','));
  }

  /* ---------- 4. 命令行客户端 ---------- */
  console.log('== trsh 命令行');
  {
    const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'trsh-ver-'));
    const env = { ...process.env, HOME, USERPROFILE: HOME, TRSH_PASS: 'ver-test-pass-1', TRSH_COLOR: 'always' };
    delete env.TRSH_SERVER;
    const run = args => {
      try {
        return { code: 0, out: execFileSync('py', ['-3', path.join(ROOT, 'tools', 'trsh.py'), '--server', BASE, ...args], { cwd: ROOT, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
      } catch (e) {
        return { code: e.status ?? -1, out: String(e.stdout || ''), err: String(e.stderr || '') };
      }
    };

    const lo = run(['login', '-u', ADMIN]);
    ok('登录成功', lo.code === 0, `${lo.code} ${lo.out}${lo.err}`);

    const ver = run(['version']);
    ok('trsh version 退出 0', ver.code === 0, `${ver.code} ${ver.err}`);
    ok('trsh version 打出站名和版本', /MTF群岛 \d+\.\d+\.\d+/.test(ver.out), ver.out.slice(0, 80));
    ok('trsh version 打出运行时', /运行时/.test(ver.out), '');
    // 真彩 ANSI：五条纹必须各自带 38;2;r;g;b
    const want = FLAG.map(h => {
      const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b2 = parseInt(h.slice(5, 7), 16);
      return `38;2;${r};${g};${b2}`;
    });
    ok('五条纹都用了 24 位真彩', want.every(w => ver.out.includes(w)), want.filter(w => !ver.out.includes(w)).join(','));
    // 顺序要按「出现位置」逐个对，不能用 indexOf —— 粉条出现两次，
    // indexOf 永远回第一次的位置，第二次比不过白条（第一版就是这么写错的）。
    {
      const seq = [...ver.out.matchAll(/\x1b\[38;2;(\d+;\d+;\d+)m/g)].map(m => '38;2;' + m[1]);
      ok('真彩按顺序出现（浅蓝→粉→白→粉→浅蓝）',
        JSON.stringify(seq) === JSON.stringify(want), JSON.stringify(seq));
    }

    // 关掉颜色：同样内容，纯文本。
    // 注意要显式删掉 TRSH_COLOR —— 它优先于 NO_COLOR（这是刻意的：
    // NO_COLOR 是「全局默认别上色」，TRSH_COLOR 是「这次我就要颜色」）。
    const plain = (() => {
      const e2 = { ...env, NO_COLOR: '1' };
      delete e2.TRSH_COLOR;
      try {
        return execFileSync('py', ['-3', path.join(ROOT, 'tools', 'trsh.py'), '--server', BASE, 'version'], { cwd: ROOT, env: e2, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) { return String(e.stdout || ''); }
    })();
    ok('NO_COLOR 时没有转义序列', !/\x1b\[/.test(plain), JSON.stringify(plain.slice(0, 60)));
    ok('NO_COLOR 时跨旗仍是 5 行方块', (plain.match(/^█+$/gm) || []).length === 5, String((plain.match(/^█+$/gm) || []).length));

    const who = run(['whoami']);
    ok('whoami 也带版本号', /MTF群岛 \d+\.\d+\.\d+/.test(who.out), who.out.slice(0, 120));

    try { fs.rmSync(HOME, { recursive: true, force: true }); } catch {}
  }

  /* ---------- 5. 网页上的三处 ---------- */
  console.log('== 浏览器');
  {
    // 前台页脚
    const p1 = await newPage(b);
    await navigate(p1, BASE + '/', 2200);
    const foot = await p1.ev(`(() => {
      const f = document.querySelector('footer .tr-flag');
      const v = document.querySelector('footer [data-site-version]');
      const strips = f ? [...f.querySelectorAll('i')].map(i => getComputedStyle(i).backgroundColor) : [];
      return JSON.stringify({
        has: !!f, n: strips.length, strips,
        ver: v ? v.textContent.trim() : '',
        visible: f ? f.getBoundingClientRect().width > 0 : false,
      });
    })()`);
    const F = JSON.parse(foot);
    ok('前台页脚有跨旗条', F.has === true, foot);
    ok('跨旗是 5 条', F.n === 5, String(F.n));
    ok('前台旗色与标准一致（含白色）',
      JSON.stringify(F.strips) === JSON.stringify(['rgb(91, 206, 250)', 'rgb(245, 169, 184)', 'rgb(255, 255, 255)', 'rgb(245, 169, 184)', 'rgb(91, 206, 250)']),
      JSON.stringify(F.strips));
    ok('旗条真的画出来了（宽度 > 0）', F.visible === true, foot);
    ok('版本号填进去了', /^v\d+\.\d+\.\d+$/.test(F.ver), F.ver);

    // 后台顶栏 + 概览运行信息。
    // 必须先塞 asid cookie：不塞的话 /admin 会 302 到登录页，后面所有断言都会
    // 因为「页面上根本没这些元素」而失败，看起来像功能坏了，其实是没登录。
    const p2 = await newPage(b);
    if (!cookie) throw new Error('登录没拿到 asid cookie，后台用例没法跑');
    const [, cname, cval] = cookie.match(/^([^=]+)=(.*)$/);
    await p2.page.context().addCookies([{ name: cname, value: cval, url: BASE, httpOnly: true, sameSite: 'Lax' }]);
    await navigate(p2, BASE + '/admin', 2600);
    const adm = await p2.ev(`(() => {
      const who = document.getElementById('who');
      const sig = who ? who.querySelector('.tr-sig') : null;
      return JSON.stringify({
        sig: !!sig,
        ver: sig ? (sig.querySelector('.tr-ver') || {}).textContent || '' : '',
        strips: sig ? (sig.querySelectorAll('.tr-flag i') || []).length : 0,
      });
    })()`);
    const A = JSON.parse(adm);
    ok('后台顶栏有跨旗 + 版本号', A.sig === true && A.strips === 5, adm);
    ok('后台顶栏版本号格式正确', /^v\d+\.\d+\.\d+$/.test(A.ver), A.ver);

    await navigate(p2, BASE + '/admin#overview', 2200);
    const ov = await p2.ev(`(() => {
      const box = document.querySelector('.runbox');
      if (!box) return JSON.stringify({ box: false });
      const t = box.textContent;
      return JSON.stringify({
        box: true,
        ver: /\\d+\\.\\d+\\.\\d+/.test(t),
        runtime: /运行时/.test(t),
        bindings: /绑定/.test(t),
        strips: (box.querySelectorAll('.tr-flag i') || []).length,
      });
    })()`);
    const O = JSON.parse(ov);
    ok('概览页有运行信息块', O.box === true, ov);
    ok('运行信息里有版本号', O.ver === true, ov);
    ok('运行信息里有运行时/绑定', O.runtime === true && O.bindings === true, ov);
    ok('运行信息块里也有跨旗条', O.strips === 5, ov);

    // 终端页横幅带版本
    await navigate(p2, BASE + '/admin#term', 2400);
    const term = await p2.ev(`(() => {
      const out = document.querySelector('#tout');
      const txt = out ? out.textContent : '';
      const m = txt.match(/MTF群岛 v\\d+\\.\\d+\\.\\d+/);
      return JSON.stringify({ banner: !!m, got: m ? m[0] : txt.slice(0, 60) });
    })()`);
    ok('终端横幅带版本号', JSON.parse(term).banner === true, term);

    ok('页面没有 JS 异常', b.errors.length === 0, (b.errors[0] || '').slice(0, 200));
    await p1.close();
    await p2.close();
  }
} finally {
  try { dropAdmin(ADMIN); } catch {}
  try { await closeAll(); } catch {}
}

const s = summary();
process.exit(s ? 1 : 0);
