// BroadcastChannel 广播风暴探针 —— 多标签卡死的真因。
//
// 代码路径（public/theme.js）：
//   158 行  applyBg() 结尾：if (channel) channel.postMessage({ bg: 1 })   ← 无条件发
//   520 行  channel.onmessage：if (d.bg) applyBg(readBg() || {...}, false)  ← 收到就再调 applyBg
//   545 行  boot() 也调 applyBg(..., false)
//
// 三条合起来：A 发 → B 收到 → B 调 applyBg(save=false) → B 又发 → A 收到 → A 又发 …
// 无限对撞。N 个标签时每条消息广播给 N-1 个标签，量级按 (N-1)^k 放大。
//
// 本探针在 document start 注入计数器，数每个标签实际收发了多少条 BroadcastChannel 消息。
// 判定：稳定态下每秒消息数必须有界（< 50）。今天是每轮几十毫秒一条、无上界。
import { launch, newPage, ok, summary, closeAll, sleep } from './_browser.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const TABS = +(process.argv[2] || 2);

// 必须在页面脚本之前装上：patch BroadcastChannel 的 postMessage 与 onmessage
const INIT = `(() => {
  const S = window.__bcStats = { sent: 0, recv: 0, opened: 0 };
  const BC = window.BroadcastChannel;
  if (!BC) { S.unsupported = true; return; }
  const desc = Object.getOwnPropertyDescriptor(BC.prototype, 'onmessage');
  const op = BC.prototype.postMessage;
  BC.prototype.postMessage = function () { S.sent++; return op.apply(this, arguments); };
  if (desc && desc.set) {
    Object.defineProperty(BC.prototype, 'onmessage', {
      configurable: true,
      get() { return this.__wrapped || null; },
      set(fn) {
        const wrapped = fn ? function (e) {
          S.recv++;
          // 数满就断开，免得探针自己被风暴拖住
          if (S.recv < 200000) return fn.call(this, e);
        } : null;
        this.__wrapped = wrapped;
        desc.set.call(this, wrapped);
      },
    });
  }
})();`;

const { chrome, context } = await launch('bcstorm');
await context.addInitScript(INIT);

console.log(`开 ${TABS} 个标签，观察 4 秒…`);
const tabs = [];
for (let i = 0; i < TABS; i++) {
  const api = await newPage();
  await api.goto(BASE + '/', 1200);
  tabs.push(api);
  const s = await api.evaluate(`window.__bcStats || null`);
  console.log(`  标签 ${i + 1} 已开：${JSON.stringify(s)}`);
}

const at = async () => {
  const out = [];
  for (const api of tabs) {
    out.push(await api.evaluate(`({...window.__bcStats})`).catch(e => ({ err: String(e.message).slice(0, 60) })));
  }
  return out;
};

const t0 = await at();
await sleep(4000);
const t1 = await at();

console.log('\n--- 4 秒内增量 ---');
let totalSent = 0, totalRecv = 0, dead = 0;
for (const [i, a] of t1.entries()) {
  const b = t0[i] || { sent: 0, recv: 0 };
  if (a.err) { dead++; console.log(`  标签 ${i + 1}: 失联（${a.err}）`); continue; }
  const ds = a.sent - (b.sent || 0), dr = a.recv - (b.recv || 0);
  totalSent += ds; totalRecv += dr;
  console.log(`  标签 ${i + 1}: 发 ${ds}  收 ${dr}`);
}
const perSec = Math.round((totalSent + totalRecv) / 4);
console.log(`  合计 发 ${totalSent} / 收 ${totalRecv}，约 ${perSec} 条/秒`);

// 同时看主线程是不是被这套循环堵住：量一个空转 rAF 的帧率
const fps = await tabs[0].evaluate(`(async () => {
  let n = 0; const t = performance.now();
  await new Promise(res => {
    function tick() { n++; if (performance.now() - t > 1000) return res(); requestAnimationFrame(tick); }
    requestAnimationFrame(tick);
  });
  return n;
})()`).catch(() => -1);
console.log(`  标签 1 帧率：${fps} fps`);

console.log('\n--- 判定 ---');
let fail = 0;
const check = (n, c, e = '') => { if (c) console.log(`  ok   ${n}`); else { fail++; console.log(`  FAIL ${n} ${e}`); } };

check('BroadcastChannel 可用', !t1[0].unsupported, '页面没有 BroadcastChannel');
check(`稳定态每秒消息数 ≤ 50（实际 ${perSec}/s）`, perSec <= 50, `perSec=${perSec}`);
check('4 秒内没有标签失联', dead === 0, `${dead} 个标签失联`);
check(`帧率正常（实际 ${fps} fps）`, fps < 0 || fps >= 30, `fps=${fps}`);

await closeAll();
process.exit(fail ? 1 : 0);
