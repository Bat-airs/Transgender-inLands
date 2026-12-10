// 多标签卡死回归套件。
//
// 症状：同时开几个本站标签、来回切换，整个浏览器卡死——标签条点不动、页面点不动，
//       但系统其他程序正常。关掉多余标签后自己就好了。
//
// 真因（2026-12-10 定位）：public/theme.js 的 applyBg() 结尾无条件广播 {bg:1}，
//   而 BroadcastChannel.onmessage 收到 bg 后又调 applyBg(..., false)，save=false
//   当时并没有拦住广播 ⇒ A 发→B 收→B 发→A 收 无限对撞。
//   实测 2 个标签稳定态 11832 条/秒；标签越多，每条消息还要广播给 N-1 个接收方，
//   浏览器消息泵被占满，于是标签条和页面都点不动。
//
// 修复：只在 save !== false（用户自己改背景）时广播，与 apply() / applySkin() 对齐。
//
// 本套件依次跑四段，任何一段失败都说明回归了：
//   1. 风暴：N 个标签静置，消息必须趋近 0
//   2. 同步：跨标签改背景 / 皮肤仍然生效（别用「删功能」冒充修 bug）
//   3. 反向同步：B 清背景，A 跟着清
//   4. 多标签导航：连开 6 个标签，导航耗时不许随标签数增长
import { execFileSync } from 'node:child_process';

const PERSIST = process.env.PERSIST ? ` --persist-to ${process.env.PERSIST}` : '';
const env = { ...process.env };
const run = (file, args = []) => {
  try {
    const out = execFileSync(process.execPath, [file, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
    process.stdout.write(out);
    return 0;
  } catch (e) {
    process.stdout.write(String(e.stdout || ''));
    process.stderr.write(String(e.stderr || ''));
    return e.status ?? 1;
  }
};

let fail = 0;
const step = (name, file, args) => {
  console.log(`\n########## ${name} ##########`);
  const rc = run(file, args);
  if (rc !== 0) { fail++; console.log(`  ✗ ${name} 失败（退出码 ${rc}）`); }
  else console.log(`  ✓ ${name} 通过`);
};

step('1/4 广播风暴', 'test/bc-storm.mjs', ['3']);
step('2/4 跨标签同步', 'test/bc-sync.mjs');
step('3/4 多标签导航', 'test/locate-bottleneck.mjs', ['6']);
step('4/4 主题套件回归', 'test/theme.mjs');

console.log(`\n=========== ${fail ? fail + ' 段失败' : '全部通过'} ===========`);
process.exit(fail ? 1 : 0);
