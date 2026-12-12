// 多标签卡死：真实成本探针。
//
// 前面的 liquid-glass-leak.mjs 已排除「SVG 滤镜泄漏」：滤镜数被几何缓存限住
// （实测 5 个 / 18 KB，不随路由切换增长），单个标签的开销不足以拖死浏览器。
//
// 换方向量四件事，看哪个随「第 N 个标签」线性放大：
//   1. DOM 节点数 —— app.js 换视图时若不清旧视图，单页 DOM 会无限长
//   2. JS 堆（performance.memory）—— 每个标签常驻多少
//   3. 仍在跑的定时器 —— 后台标签若不节流，N 个标签就是 N 倍请求
//   4. 长任务 —— 主线程被谁堵住
//
// 用法：node test/multi-tab-cost.mjs [标签数]
import { launch, newPage, ok, summary, closeAll, sleep } from './_browser.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const TABS = +(process.argv[2] || 4);

const PROBE = `(() => {
  const m = performance.memory || {};
  // 数一下当前页面的节点数，以及有多少元素真正在带滤镜/模糊
  const all = document.getElementsByTagName('*').length;
  const blur = [...document.querySelectorAll('*')].filter(el => {
    const bf = getComputedStyle(el).backdropFilter;
    return bf && bf !== 'none';
  }).length;
  const anim = document.getAnimations ? document.getAnimations().length : -1;
  return {
    nodes: all,
    blurEls: blur,
    anims: anim,
    heapMB: m.usedJSHeapSize ? +(m.usedJSHeapSize / 1048576).toFixed(1) : null,
    totalMB: m.totalJSHeapSize ? +(m.totalJSHeapSize / 1048576).toFixed(1) : null,
    hidden: document.hidden,
    hash: location.hash,
  };
})()`;

const { chrome } = await launch('multitab');
const tabs = [];

// 液态玻璃是用户实际会开的皮肤，先统一打开，否则量到的是最省的配置
for (let i = 0; i < TABS; i++) {
  const api = await newPage();
  await api.goto(BASE + '/', 700);
  if (i === 0) await api.evaluate(`localStorage.setItem('tr-skin','liquid')`);
  await api.goto(BASE + '/', 2200);
  // 每个标签停在不同的页面，模拟真实用法
  const h = ['#/home', '#/list', '#/me', '#/im', '#/meet', '#/themes'][i % 6];
  await api.evaluate(`location.hash = ${JSON.stringify(h)}`);
  await sleep(900);
  tabs.push(api);
  const st = await api.evaluate(PROBE);
  console.log(`  标签 ${i + 1} ${h}: ${JSON.stringify(st)}`);
}

const states = [];
for (const [i, api] of tabs.entries()) {
  const st = await api.evaluate(PROBE);
  states.push(st);
  console.log(`  稳态 标签 ${i + 1}: ${JSON.stringify(st)}`);
}

const maxNodes = Math.max(...states.map(s => s.nodes));
const sumHeap = states.reduce((a, s) => a + (s.heapMB || 0), 0);
const maxAnims = Math.max(...states.map(s => s.anims));

ok(`${TABS} 个标签里 DOM 节点最大的一个 ≤ 6000（实际 ${maxNodes}）`, maxNodes <= 6000, `max=${maxNodes}`);
ok(`合计 JS 堆 ≤ ${TABS * 60} MB（实际 ${sumHeap.toFixed(1)} MB）`, sumHeap <= TABS * 60, `sum=${sumHeap.toFixed(1)}`);
ok(`没有标签在后台留着动画（最大 ${maxAnims}）`, maxAnims <= 8, `maxAnims=${maxAnims}`);

// 主线程长任务：开一个 PerformanceObserver，切几轮路由看有没有 >50ms 的块
const longTasks = await tabs[0].evaluate(`(async () => {
  const out = [];
  const po = new PerformanceObserver(list => {
    for (const e of list.getEntries()) out.push(Math.round(e.duration));
  });
  try { po.observe({ entryTypes: ['longtask'] }); } catch (e) { return { unsupported: String(e) }; }
  for (const h of ['#/home','#/list','#/me','#/im','#/meet','#/themes','#/home']) {
    location.hash = h;
    await new Promise(r => setTimeout(r, 700));
  }
  await new Promise(r => setTimeout(r, 500));
  po.disconnect();
  return { count: out.length, longest: Math.max(0, ...out), top: out.sort((a,b)=>b-a).slice(0,5) };
})()`);
console.log('  长任务：', JSON.stringify(longTasks));
ok('路由切换最长任务 ≤ 400ms', !longTasks.count || longTasks.longest <= 400, JSON.stringify(longTasks.top));

await closeAll();
process.exit(summary());
