// 并发探针：把「服务器扛不扛并发」和「浏览器渲染重不重」分开。
//
// 背景：多开几个本站标签来回切，整机浏览器卡死（标签条点不动），系统正常。
// 上一个探针在开第 4 个标签时 page.goto 直接 30s 超时——连 HTML 都等不到，
// 这更像是服务端被堵住，而不是浏览器 GPU 被打满。
//
// 本探针不放浏览器，只打 HTTP：
//   1. 串行打一轮各接口，记基线耗时
//   2. 并发打 N 路，看有没有请求挂在半空（>5s 不返回）
//   3. 专门压 /api/chat/conversations（私信页 2.5s 轮询打的就是它）
import { performance } from 'node:perf_hooks';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const CONC = +(process.argv[2] || 30);

async function hit(path, timeoutMs = 8000) {
  const t0 = performance.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(BASE + path, { signal: ac.signal, headers: { accept: 'application/json' } });
    const body = await r.text();
    return { path, ms: Math.round(performance.now() - t0), status: r.status, bytes: body.length };
  } catch (e) {
    return { path, ms: Math.round(performance.now() - t0), status: 0, err: e.name + ': ' + e.message };
  } finally { clearTimeout(timer); }
}

const PATHS = ['/', '/api/config', '/api/home', '/api/stats', '/api/home', '/api/stats'];

console.log('--- 串行基线 ---');
const base = [];
for (const p of PATHS) {
  const r = await hit(p);
  base.push(r);
  console.log(`  ${String(r.ms).padStart(5)}ms  ${r.status || r.err}  ${p}`);
}

console.log(`\n--- 并发 ${CONC} 路 ---`);
const t0 = performance.now();
const all = await Promise.all(Array.from({ length: CONC }, (_, i) => hit(PATHS[i % PATHS.length], 15000)));
const wall = Math.round(performance.now() - t0);

const bad = all.filter(r => r.status === 0 || r.status >= 500);
const slow = all.filter(r => r.ms > 3000);
const ms = all.map(r => r.ms).sort((a, b) => a - b);
const p50 = ms[Math.floor(ms.length * 0.5)];
const p95 = ms[Math.floor(ms.length * 0.95)] ?? ms.at(-1);

console.log(`  总墙钟 ${wall}ms   p50 ${p50}ms   p95 ${p95}ms   max ${ms.at(-1)}ms`);
console.log(`  失败 ${bad.length} / 慢(>3s) ${slow.length}`);
for (const r of bad.slice(0, 8)) console.log(`    FAIL ${r.ms}ms ${r.err || r.status} ${r.path}`);
for (const r of slow.slice(0, 8)) console.log(`    SLOW ${r.ms}ms ${r.status} ${r.path}`);

let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log(`  ok   ${name}`);
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};
check(`并发 ${CONC} 路无失败`, bad.length === 0, `${bad.length} 个失败`);
check('并发 p95 < 3000ms', p95 < 3000, `p95=${p95}ms`);
check('并发墙钟 < 10s', wall < 10000, `wall=${wall}ms`);

// 私信页轮询：每个标签 2.5s 打一次，5 个标签 ≈ 2 req/s，压 20 秒看会不会拖垮
console.log('\n--- 私信轮询压力（5 标签 × 8 轮，间隔 400ms）---');
const poll = [];
for (let round = 0; round < 8; round++) {
  const batch = await Promise.all(Array.from({ length: 5 }, () => hit('/api/chat/conversations', 10000)));
  poll.push(...batch);
  await new Promise(r => setTimeout(r, 400));
}
const pollBad = poll.filter(r => r.status === 0);
const pollSlow = poll.filter(r => r.ms > 2000);
console.log(`  ${poll.length} 次请求，失败 ${pollBad.length}，慢(>2s) ${pollSlow.length}，max ${Math.max(...poll.map(r => r.ms))}ms`);
check('私信轮询无挂起', pollBad.length === 0, `${pollBad.length} 个挂起`);

process.exit(fail ? 1 : 0);
