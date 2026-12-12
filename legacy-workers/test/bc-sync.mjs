// 修完之后必须证明两件事同时成立：
//   1. 不再有广播风暴（bc-storm.mjs 已经量到 0 条/秒）
//   2. 跨标签同步仍然有效 —— 否则就是「把功能删了」冒充修 bug
//
// 本探针做真实同步：标签 A 改背景图，标签 B 必须跟上；A 改皮肤，B 必须跟上。
// 同时数消息量，确认同步是「每次用户操作一条」，不是回声。
import { launch, newPage, ok, summary, closeAll, sleep } from './_browser.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';

const INIT = `(() => {
  const S = window.__bcStats = { sent: 0, recv: 0 };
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
        const w = fn ? function (e) { S.recv++; if (S.recv < 100000) return fn.call(this, e); } : null;
        this.__wrapped = w; desc.set.call(this, w);
      },
    });
  }
})();`;

const { chrome, context } = await launch('bcsync');
await context.addInitScript(INIT);

const a = await newPage();
await a.goto(BASE + '/', 1500);
const b = await newPage();
await b.goto(BASE + '/', 1500);

// 先清干净，避免上一轮遗留的 localStorage 干扰
for (const p of [a, b]) {
  await p.evaluate(`localStorage.removeItem('tr-bg'); localStorage.setItem('tr-skin','paper')`);
}
await a.goto(BASE + '/', 1200);
await b.goto(BASE + '/', 1200);

const stats = async () => ({
  a: await a.evaluate(`({...window.__bcStats})`),
  b: await b.evaluate(`({...window.__bcStats})`),
});
const s0 = await stats();

// --- 同步 1：A 换皮肤，B 应该跟上 ---
await a.evaluate(`window.TR_applySkin('flat')`);
await sleep(900);
const bSkin = await b.evaluate(`document.documentElement.getAttribute('data-skin')`);
const aSkin = await a.evaluate(`document.documentElement.getAttribute('data-skin')`);
ok('A 换皮肤生效', aSkin === 'flat', `a=${aSkin}`);
ok('B 跟着换了皮肤（跨标签同步仍有效）', bSkin === 'flat', `b=${bSkin}`);

// --- 同步 2：A 设背景，B 应该跟上 ---
// 用极小的内联图，避免真的解码大图
const tiny = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
await a.evaluate(`window.TR_setBg({src:${JSON.stringify(tiny)},dim:0.3})`);
await sleep(900);
const bBg = await b.evaluate(`document.documentElement.getAttribute('data-bg')`);
const aBg = await a.evaluate(`document.documentElement.getAttribute('data-bg')`);
ok('A 设背景生效', aBg === 'on', `a=${aBg}`);
ok('B 跟着有了背景（跨标签同步仍有效）', bBg === 'on', `b=${bBg}`);

// --- 同步 3：B 清背景，A 应该跟上（反向验证，排除单向写死）---
await b.evaluate(`window.TR_clearBg()`);
await sleep(900);
const aBg2 = await a.evaluate(`document.documentElement.getAttribute('data-bg')`);
ok('B 清背景后 A 也跟着清（反向同步有效）', aBg2 !== 'on', `a=${aBg2}`);

// --- 消息量：整个过程中应该是个位数到几十，不是上万 ---
await sleep(1500);
const s1 = await stats();
const ds = (s1.a.sent - s0.a.sent) + (s1.b.sent - s0.b.sent);
const dr = (s1.a.recv - s0.a.recv) + (s1.b.recv - s0.b.recv);
console.log(`\n  全程消息：发 ${ds} / 收 ${dr}`);
ok(`消息量有界（发 ${ds}，上限 40）`, ds <= 40, `sent=${ds}`);
ok(`没有回声放大（收 ${dr} ≤ 发 ${ds} × 3）`, dr <= Math.max(4, ds * 3), `recv=${dr} sent=${ds}`);

await closeAll();
process.exit(summary());
