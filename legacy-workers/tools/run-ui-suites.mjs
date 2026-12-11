// 批量跑 UI 套件并汇总：node tools/run-ui-suites.mjs [文件名...]
// 默认跑所有已迁移到 _browser.mjs 的 UI 套件。
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const explicit = process.argv.slice(2).filter(a => a.endsWith('.mjs'));
// 这两个是命令行小工具（要传参才有意义），不是自检套件，批量回归不该收
const NOT_SUITES = new Set(['shot-page.mjs', 'im-shot.mjs']);
const files = explicit.length ? explicit : fs.readdirSync('test')
  .filter(f => f.endsWith('.mjs') && !f.startsWith('_') && !NOT_SUITES.has(f))
  .filter(f => fs.readFileSync('test/' + f, 'utf8').includes("./_browser.mjs"));

const results = [];
for (const f of files) {
  const t0 = Date.now();
  const out = await new Promise(res => {
    const c = spawn(process.execPath, ['test/' + f], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
    let s = '';
    c.stdout.on('data', d => { s += d; });
    c.stderr.on('data', d => { s += d; });
    c.on('close', code => res({ code, s }));
    setTimeout(() => { try { c.kill(); } catch {} }, 300000);
  });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const m = out.s.match(/(\d+)\s*(?:passed|通过)[^\d]*(\d+)?/i);
  // 统一抓「N passed, M failed」或「N 通过，M 失败」
  let pass = null, fail = null;
  const m1 = out.s.match(/(\d+)\s*passed,\s*(\d+)\s*failed/i);
  const m2 = out.s.match(/(\d+)\s*通过，\s*(\d+)\s*失败/);
  if (m1) { pass = +m1[1]; fail = +m1[2]; }
  else if (m2) { pass = +m2[1]; fail = +m2[2]; }
  const status = out.code === 0 ? 'PASS' : 'FAIL';
  results.push({ f, pass, fail, code: out.code, secs, status });
  const tail = out.s.split('\n').filter(l => /FAIL|Error|错误|Cannot|is not/.test(l))[0] || '';
  console.log(`[${status}] ${f.padEnd(26)} ${String(pass ?? '?').padStart(3)}/${String(fail ?? '?').padEnd(3)} ${secs.padStart(6)}s  ${tail.slice(0, 90)}`);
}

const bad = results.filter(r => r.status !== 'PASS');
console.log(`\n合计 ${results.length} 个套件：${results.length - bad.length} 通过，${bad.length} 失败`);
if (bad.length) console.log('失败: ' + bad.map(b => b.f).join(', '));
