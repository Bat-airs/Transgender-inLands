// 定位多标签卡死到底是「服务端」还是「渲染进程」。
//
// multitab-ab.mjs 已排出液态玻璃：纸质皮肤（--surface-blur:0px、无折射）同样退化，
// 标签 1 用 4.8s、标签 3 用 27.7s、标签 4 30s 超时。
//
// 本探针每开一个标签，立刻从 Node 侧（完全绕过浏览器）量一次服务端延迟，并顺便
// 检查页面是否注册了 Service Worker —— SW 是少数「跨标签共享且会累积」的东西。
//
// 判据：
//   服务端延迟随标签数上涨 → 服务端（dev server / D1 锁）是瓶颈
//   服务端全程 <100ms 而页面加载越来越慢 → 浏览器渲染进程侧
import { launch, newPage, closeAll, sleep } from './_browser.mjs';
import { performance } from 'node:perf_hooks';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const TABS = +(process.argv[2] || 5);

async function serverLatency() {
  const out = {};
  for (const p of ['/', '/api/home']) {
    const t0 = performance.now();
    try {
      const r = await fetch(BASE + p, { signal: AbortSignal.timeout(8000) });
      await r.text();
      out[p] = Math.round(performance.now() - t0);
    } catch (e) { out[p] = 'ERR ' + e.name; }
  }
  return out;
}

console.log(`服务端基线（0 标签）：${JSON.stringify(await serverLatency())}`);

const { chrome } = await launch('locate');
const rows = [];

for (let i = 1; i <= TABS; i++) {
  const t0 = Date.now();
  let navMs = null, err = null, info = null;
  try {
    const api = await newPage();
    await api.goto(BASE + '/', 0);
    navMs = Date.now() - t0;
    if (i === 1) {
      info = await api.evaluate(`(async () => ({
        sw: 'serviceWorker' in navigator ? (await navigator.serviceWorker.getRegistrations()).length : -1,
        caches: typeof caches !== 'undefined' ? (await caches.keys()).length : -1,
      }))()`);
    }
  } catch (e) {
    err = String(e.message || e).split('\n')[0];
  }
  const srv = await serverLatency();
  const row = { tab: i, navMs: err ? null : navMs, srv: srv['/'], api: srv['/api/home'], err, info };
  rows.push(row);
  console.log(`  标签 ${i}: 导航 ${row.navMs ?? '—'}ms | 服务端 / ${row.srv}ms /api/home ${row.api}ms${err ? ' | ' + err : ''}${info ? ' | ' + JSON.stringify(info) : ''}`);
}

await closeAll();

console.log('\n=== 判定 ===');
const srvVals = rows.map(r => (typeof r.srv === 'number' ? r.srv : 99999));
const navVals = rows.filter(r => r.navMs).map(r => r.navMs);
const srvMax = Math.max(...srvVals);
const srvFirst = srvVals[0];
const navGrowth = navVals.length >= 2 ? navVals.at(-1) / Math.max(1, navVals[0]) : 1;

console.log(`  服务端延迟：首个 ${srvFirst}ms → 最大 ${srvMax}ms`);
console.log(`  导航耗时  ：${navVals.join('ms → ')}ms（增长 ${navGrowth.toFixed(1)}×）`);

if (srvMax < 300 && navGrowth > 3) {
  console.log('  → 服务端全程健康，瓶颈在浏览器渲染进程侧');
} else if (srvMax >= 300) {
  console.log('  → 服务端自己随标签数变慢，瓶颈在服务端');
} else {
  console.log('  → 两边都没明显退化，可能是测试环境噪声');
}

process.exit(0);
