// 液态玻璃滤镜泄漏探针。
//
// 现象：同时开几个本站标签、来回切换，整个浏览器卡死（标签条都点不动），系统正常。
// 假设：liquid-glass 每给一个元素做折射就 makeFilter() 一次，往共享 <defs> 里追加
//       一个 <filter>，且每个 filter 内嵌一张 feImage 的 data:image/png。
//       apply() 只增不减，尺寸一变 key 就变，旧 filter 永远留在 DOM 里；
//       而每个元素身上的 backdrop-filter: url(#id) 会让 Chromium 每帧
//       重跑一遍 feGaussianBlur + feDisplacementMap + feColorMatrix。
//
// 本探针量化三件事：
//   1. 路由来回切换后 <defs> 里残留多少个 <filter>
//   2. 这些 filter 内嵌的 data URL 合计多少字符（→ 内存）
//   3. 同一页面上同时挂着 backdrop-filter: url() 的元素有多少个（→ 每帧成本）
import { launch, newPage, ok, summary, closeAll, sleep } from './_browser.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';

const PROBE = `(() => {
  const filters = [...document.querySelectorAll('svg defs filter')];
  let dataChars = 0, imgs = 0;
  for (const f of filters) {
    for (const img of f.querySelectorAll('feImage')) {
      imgs++;
      const href = img.getAttribute('href') || '';
      dataChars += href.length;
    }
  }
  const refr = [...document.querySelectorAll('[data-lg-refract]')];
  const live = refr.filter(el => {
    const bf = el.style.backdropFilter || el.style.webkitBackdropFilter || '';
    return bf.includes('url(');
  }).length;
  const cs = [...document.querySelectorAll('*')].filter(el => {
    const bf = getComputedStyle(el).backdropFilter;
    return bf && bf.includes('url(');
  }).length;
  return {
    filters: filters.length, imgs, dataKB: Math.round(dataChars / 1024),
    refractEls: refr.length, refractLive: live, computedUrlEls: cs,
    skin: document.documentElement.getAttribute('data-skin'),
    glass: document.documentElement.getAttribute('data-glass'),
    refractFlag: document.documentElement.getAttribute('data-glass-refract'),
  };
})()`;

const { chrome } = await launch('lgleak');
const api = await newPage();

// 液态玻璃是非默认皮肤（默认 paper）。泄漏只在开了它的用户身上发作，
// 所以必须先把它设进去再刷新，否则探针测的是个空壳。
await api.goto(BASE + '/', 800);
await api.evaluate(`localStorage.setItem('tr-skin', 'liquid')`);
await api.goto(BASE + '/', 1800);

// 确认液态玻璃在这个页面真的开着，否则测的是个空壳
let st = await api.evaluate(PROBE);
console.log('  初始：', JSON.stringify(st));
ok('液态玻璃已启用（skin=liquid）', st.skin === 'liquid', `skin=${st.skin}`);
ok('折射层已挂上（data-glass-refract=on）', st.refractFlag === 'on', `flag=${st.refractFlag}`);
ok('初始确实有元素带 url() 滤镜', st.computedUrlEls > 0, `computedUrlEls=${st.computedUrlEls}`);

const routes = ['#/home', '#/list', '#/me', '#/im', '#/meet', '#/themes', '#/rules', '#/home', '#/list'];
for (const r of routes) {
  await api.evaluate(`location.hash = ${JSON.stringify(r)}`);
  await sleep(600);           // 让 schedule() 的 180ms 防抖烧完、apply() 跑掉
}
await sleep(1200);
const after = await api.evaluate(PROBE);
console.log('  切 9 次路由后：', JSON.stringify(after));

ok(`滤镜数量有界（实际 ${after.filters}，上限 3×页面最大元素数不是界，这里取 60）`,
  after.filters <= 60, `filters=${after.filters}`);
ok(`data URL 合计 < 2 MB（实际 ${after.dataKB} KB）`, after.dataKB < 2048, `dataKB=${after.dataKB}`);
ok('同一时刻挂着的 url() 元素不多于 40', after.computedUrlEls <= 40, `computedUrlEls=${after.computedUrlEls}`);

// 再切很多次，看它是不是随次数线性涨（这才是「越开越卡」的机制）
for (let i = 0; i < 12; i++) {
  await api.evaluate(`location.hash = ${JSON.stringify(routes[i % routes.length])}`);
  await sleep(320);
}
await sleep(1000);
const grown = await api.evaluate(PROBE);
console.log('  再切 12 次后：', JSON.stringify(grown));
ok(`反复切换后滤镜数不随次数增长（${after.filters} → ${grown.filters}）`,
  grown.filters <= after.filters + 8, `${after.filters} -> ${grown.filters}`);
console.log(`\n  结论数字：filter=${grown.filters} 个，内嵌 PNG ${grown.imgs} 张，合计 ${grown.dataKB} KB`);

await closeAll();
process.exit(summary());
