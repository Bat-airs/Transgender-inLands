import { launch, newPage, shot, closeAll } from './_browser.mjs';
// 背景晕点动效冒烟：玻璃三套显示、纸感隐藏、transform 真的在变（只动 transform）
// 用法：node test/ambient-ui.mjs（需本地 8787 的 wrangler dev）

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

const { chrome, errors } = await launch("ambient-ui");
const __p = await newPage();
const { sendS, ev } = __p;
const setSkin = async skin => {
  await ev(`localStorage.setItem('tr-skin', ${JSON.stringify(skin)})`);
  await sendS('Page.reload', { ignoreCache: true });
  await sleep(2200);
};

await sendS('Page.navigate', { url: BASE + '/' });
await sleep(2400);

/* ---------- 1. 液态玻璃：晕点层在、4 团、动画在跑 ---------- */
await setSkin('liquid');
ok('皮肤生效 data-skin=liquid', (await ev("document.documentElement.dataset.skin")) === 'liquid');
ok('晕点层已注入（4 团）', (await ev("document.querySelectorAll('.ambient > i').length")) === 4);
ok('液态玻璃下晕点可见', (await ev("getComputedStyle(document.querySelector('.ambient')).display")) === 'block');
ok('body 透明、底色挪到 html',
  (await ev("getComputedStyle(document.body).backgroundColor")) === 'rgba(0, 0, 0, 0)' &&
  (await ev("getComputedStyle(document.documentElement).backgroundImage")) !== 'none');
const anim = await ev(`(()=>{const i=document.querySelector('.ambient > i');const s=getComputedStyle(i);return {name:s.animationName,dur:s.animationDuration,iter:s.animationIterationCount,ease:s.animationTimingFunction};})()`);
ok('动画 = aura-a 12s 无限 alternate', !!anim && anim.name === 'aura-a' && anim.dur === '12s' && anim.iter === 'infinite',
  JSON.stringify(anim));
const durs = await ev(`[...document.querySelectorAll('.ambient > i')].map(i=>parseFloat(getComputedStyle(i).animationDuration))`);
ok('四团时长各不同且都 ≤ 20s', new Set(durs).size === 4 && durs.every(d => d <= 20), JSON.stringify(durs));
const t1 = await ev("getComputedStyle(document.querySelector('.ambient > i')).transform");
await sleep(4000);
const t2 = await ev("getComputedStyle(document.querySelector('.ambient > i')).transform");
ok('4 秒后 transform 变了（真的在动）', t1 !== t2, `${t1} -> ${t2}`);
const willChange = await ev("getComputedStyle(document.querySelector('.ambient > i')).willChange");
ok('只走合成层（will-change: transform）', willChange === 'transform', willChange);
await shot('ambient-liquid.png');

/* ---------- 2. 毛玻璃 / 亚克力也显示 ---------- */
await setSkin('glass');
ok('毛玻璃下晕点可见', (await ev("getComputedStyle(document.querySelector('.ambient')).display")) === 'block');
await setSkin('acrylic');
ok('亚克力下晕点可见', (await ev("getComputedStyle(document.querySelector('.ambient')).display")) === 'block');

/* ---------- 3. 纸感 / 扁平 / 霓虹这些不该有 ---------- */
await setSkin('paper');
ok('纸感下晕点隐藏', (await ev("getComputedStyle(document.querySelector('.ambient')).display")) === 'none');
ok('纸感下 body 底色恢复不透明', (await ev("getComputedStyle(document.body).backgroundColor")) !== 'rgba(0, 0, 0, 0)');

/* ---------- 4. 深色旗色 + 液态玻璃（后台那套画面）：截图留档 ---------- */
await ev("localStorage.setItem('tr-theme','mtf-night')");
await setSkin('liquid');
ok('深色主题下晕点仍可见', (await ev("getComputedStyle(document.querySelector('.ambient')).display")) === 'block');
await shot('ambient-night.png');

/* ---------- 5. 减少动效偏好时停住 ---------- */
await sendS('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await setSkin('liquid');
ok('prefers-reduced-motion 下不播动画', (await ev("getComputedStyle(document.querySelector('.ambient > i')).animationName")) === 'none');
await sendS('Emulation.setEmulatedMedia', { features: [] });

ok('无 JS 报错', errors.length === 0, errors.join(' | '));

console.log(`\n${pass} passed, ${fail} failed`);
await closeAll();
setTimeout(() => process.exit(fail ? 1 : 0), 400);
