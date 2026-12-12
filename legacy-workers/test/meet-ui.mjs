// 漂流瓶页面 + 群岛首页去掉地图/城市筛选的真 Chrome 冒烟
// 用法：node test/meet-ui.mjs（需本地 8787 的 wrangler dev）
//
// 这轮把「面基广场」改名成「漂流瓶」，地区从省级单级升级成省 + 市两级。
// 地图代码（echarts + china.json）留在仓库里没删，所以这里只断言「首页不再渲染它」，
// 不去碰 vendor 目录 —— 将来想恢复地图，这个套件会真的失败，提醒人改。
import { launch, newPage, closeAll } from './_browser.mjs';
import { mint, sql, rows } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL  ' + n + ' ' + x); } };

const me = mint('test1@example.com');

// 从「未加入」开始，才能测到安全提示那道闸
sql(`DELETE FROM meet_profiles WHERE user_id = '${me.uid}'`);
sql(`DELETE FROM meet_bottles WHERE user_id = '${me.uid}'`);
sql(`UPDATE users SET coins = 50 WHERE id = '${me.uid}'`);

const { errors } = await launch('meet-ui');
const __p = await newPage();
const { sendS, ev } = __p;
const go = async h => { await sendS('Page.navigate', { url: BASE + '/' + h }); await sleep(2200); };
const waitFor = async (expr, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await ev(expr).catch(() => false)) return true; await sleep(200); }
  return false;
};

/* ---------- 1. 群岛首页：地图和城市筛选都不在了 ---------- */
await go('#/');
ok('首页渲染出来了', await waitFor("!!document.querySelector('.people, .empty')"));
ok('没有地图容器', (await ev("!!document.getElementById('map')")) === false);
ok('没有城市下拉', (await ev("!!document.getElementById('citysel')")) === false);
ok('没有「看全国」按钮', (await ev("!!document.getElementById('allcity')")) === false);
ok('没有「正在看：某地」', !(await ev("document.body.innerText")).includes('正在看：'));
ok('群岛卡片还在（列表没被误删）', (await ev("document.querySelectorAll('.people .person').length")) > 0,
  await ev("document.querySelectorAll('.people .person').length"));
ok('安全提示还在', (await ev('document.body.innerText')).includes('见面请自行判断安全'));
ok('不再请求 /api/stats（地图是它唯一的使用方）', (await ev("performance.getEntriesByType('resource').filter(e=>e.name.includes('/api/stats')).length")) === 0,
  await ev("JSON.stringify(performance.getEntriesByType('resource').map(e=>e.name).filter(n=>n.includes('/api/')))"));
ok('不再请求 china.json', (await ev("performance.getEntriesByType('resource').filter(e=>e.name.includes('china.json')).length")) === 0);

/* ---------- 2. 导航里有漂流瓶入口 ---------- */
await sendS('Network.setCookie', { name: 'sid', value: me.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });
await sendS('Page.reload', { ignoreCache: true });
await sleep(2400);
ok('登录后导航有「漂流瓶」', await waitFor("!!document.querySelector('#nav a[href=\"#/meet\"]')"));
ok('它在「浏览」分组里，排在广场和文化作品之间',
  (await ev("[...document.querySelectorAll('#nav details[data-g=\"浏览\"] a')].map(a=>a.textContent.trim()).join('|')")) === '广场|漂流瓶|文化作品',
  await ev("[...document.querySelectorAll('#nav details[data-g=\"浏览\"] a')].map(a=>a.textContent.trim()).join('|')"));
ok('导航里不再有「面基广场」这个旧名',
  !(await ev("document.querySelector('#nav').innerText")).includes('面基广场'));

/* ---------- 3. 点进去：未加入时是安全提示闸门 ---------- */
await ev("document.querySelector('#nav a[href=\"#/meet\"]').click()");
ok('跳到 #/meet', await waitFor("location.hash === '#/meet'"));
ok('标题是「漂流瓶」', await waitFor("document.querySelector('h1') && document.querySelector('h1').textContent.includes('漂流瓶')"),
  await ev("document.querySelector('h1')?.textContent || ''"));

ok('未加入时先看到安全提示', await waitFor("!!document.querySelector('.safety-list')"));
const safetyN = await ev("document.querySelectorAll('.safety-list li').length");
ok('安全提示有实质内容（≥ 5 条）', Number(safetyN) >= 5, 'n=' + safetyN);
ok('提示里明确提到公共场所', (await ev("document.querySelector('.safety-list')?.innerText || ''")).includes('公共场所'));

ok('有「加入漂流瓶」按钮', await waitFor("!!document.querySelector('#join-go')"));
ok('加入表单有省下拉', await waitFor("!!document.querySelector('#join-prov')"));
ok('加入表单有市下拉', await waitFor("!!document.querySelector('#join-city')"));
const provOpts = await ev("[...document.querySelectorAll('#join-prov option')].map(o=>o.value).filter(Boolean)");
ok('省下拉有 31+ 个选项', provOpts.length >= 31, String(provOpts.length));
ok('省下拉里有北京、广东、浙江', ['北京', '广东', '浙江'].every(p => provOpts.includes(p)), provOpts.slice(0, 6).join(','));

/* 省 → 市联动 */
await ev("(() => { const s = document.querySelector('#join-prov'); s.value = '浙江'; s.dispatchEvent(new Event('change')); })()");
ok('选了省之后市下拉填上该省的市', await waitFor("document.querySelectorAll('#join-city option').length > 3"));
const zjCities = await ev("[...document.querySelectorAll('#join-city option')].map(o=>o.value).filter(Boolean)");
ok('浙江的市里有杭州', zjCities.includes('杭州'), zjCities.join(','));
ok('浙江的市里没有石家庄（没有串省）', !zjCities.includes('石家庄'), zjCities.join(','));

// 切回北京
await ev("(() => { const s = document.querySelector('#join-prov'); s.value = '北京'; s.dispatchEvent(new Event('change')); })()");
await sleep(700);
const bjCities = await ev("[...document.querySelectorAll('#join-city option')].map(o=>o.value).filter(Boolean)");
ok('切到北京后市下拉只剩北京', bjCities.includes('北京') && !bjCities.includes('杭州'), bjCities.join(','));

ok('没勾同意前不能加入（点了给提示，不发请求）', await (async () => {
  await ev("document.querySelector('#join-go').click()");
  await sleep(400);
  const t = await ev("document.querySelector('#join-msg')?.textContent || ''");
  return t.includes('勾');
})());
ok('加入前不显示扔瓶子表单', (await ev("!!document.querySelector('#toss')")) === false);

/* 勾上并加入（北京 · 北京） */
await ev("document.querySelector('#join-ack').checked = true");
await ev("(() => { const c = document.querySelector('#join-city'); c.value = '北京'; })()");
await ev("document.querySelector('#join-go').click()");
ok('勾了同意后能加入，页面切到广场', await waitFor("!!document.querySelector('#toss')"));
const joined = rows(`SELECT province, city FROM meet_profiles WHERE user_id = '${me.uid}'`);
ok('加入后省市落库', joined.length === 1 && joined[0].province === '北京' && joined[0].city === '北京', JSON.stringify(joined));

/* ---------- 4. 扔瓶子 ---------- */
ok('标题带出所在地区', await waitFor("document.querySelector('h1')?.textContent.includes('北京')"),
  await ev("document.querySelector('h1')?.textContent || ''"));
await ev(`document.querySelector('#toss-text').value = 'UI 测试：周末想去公园走走'`);
await ev("document.querySelector('#toss').dispatchEvent(new Event('submit', {cancelable:true, bubbles:true}))");
await sleep(1800);
const hasBottle = await ev("document.body.innerText.includes('UI 测试：周末想去公园走走')");
ok('扔出去的瓶子出现在列表里', hasBottle === true);

/* 两种瓶子的切换 */
ok('有「位置瓶子 / 普通瓶子」切换', await waitFor("document.querySelectorAll('#toss-kind button').length === 2"));
const kindLabels = await ev("[...document.querySelectorAll('#toss-kind button')].map(b=>b.textContent.trim()).join('|')");
ok('类型按钮写的是「位置瓶子」（不再叫同城瓶子）', kindLabels.includes('位置瓶子') && !kindLabels.includes('同城瓶子'), kindLabels);
ok('有四个 tab（全部/位置/普通/我扔的）', (await ev("document.querySelectorAll('#meet-tabs button').length")) === 4,
  await ev("[...document.querySelectorAll('#meet-tabs button')].map(b=>b.textContent.trim()).join('|')"));
const localHint = await ev("document.querySelector('#toss-local-hint')?.textContent || ''");
ok('显示了位置瓶子剩余额度', localHint.includes('位置瓶子还能扔'), localHint);

/* 扔瓶子弹窗里切省 → 市下拉跟着换（旅游场景） */
await ev("(() => { const s = document.querySelector('#toss-prov'); s.value = '安徽'; s.dispatchEvent(new Event('change')); })()");
ok('扔瓶时切到安徽，市下拉换成安徽的市', await waitFor("document.querySelectorAll('#toss-city option').length > 3"));
const ahCities = await ev("[...document.querySelectorAll('#toss-city option')].map(o=>o.value).filter(Boolean)");
ok('安徽的市里有合肥', ahCities.includes('合肥'), ahCities.join(','));
ok('安徽的市里没有北京（没串成自己那个省）', !ahCities.includes('北京'), ahCities.join(','));
// 切回北京，别影响后面的断言
await ev("(() => { const s = document.querySelector('#toss-prov'); s.value = '北京'; s.dispatchEvent(new Event('change')); })()");
await sleep(600);

/* 普通瓶子不带位置行 */
await ev("[...document.querySelectorAll('#toss-kind button')].find(b=>b.dataset.v==='general').click()");
await sleep(300);
ok('选普通瓶子时位置行隐藏', await ev("document.querySelector('#toss-locrow').hidden === true"));
await ev("[...document.querySelectorAll('#toss-kind button')].find(b=>b.dataset.v==='local').click()");
await sleep(300);
ok('切回位置瓶子时位置行出现', await ev("document.querySelector('#toss-locrow').hidden === false"));

/* ---------- 5. 我扔的：能撤下 ---------- */
await ev("[...document.querySelectorAll('#meet-tabs button')].find(b=>b.dataset.tab==='mine').click()");
await sleep(600);
ok('「我扔的」里能看到自己的瓶子', (await ev("document.querySelectorAll('#meet-list .bottle').length")) >= 1,
  await ev("document.querySelectorAll('#meet-list .bottle').length"));
ok('「我扔的」里有撤下按钮', await waitFor("!!document.querySelector('#meet-list [data-del]')"));

/* ---------- 6. 我的资料页：谁看过我的联系方式 ----------
 * 注意是 #/me/edit（viewMe），不是 #/me —— 后者是 viewUserHome，别人的视角。 */
await go('#/me/edit');
ok('资料页有「谁看过我的联系方式」卡片', await waitFor("document.body.innerText.includes('谁看过我的联系方式')"));
ok('卡片给出本周汇总文案', await waitFor("/这一周/.test(document.querySelector('#cvstate')?.textContent||'')"),
  await ev("document.querySelector('#cvstate')?.textContent || ''"));

/* ---------- 7. 直接输地址也能进（深链接） ---------- */
await go('#/meet');
ok('直接打开 #/meet 也能渲染', await waitFor("document.querySelector('h1')?.textContent.includes('漂流瓶')"));

/* ---------- 8. 游客看到的是登录提示，不是白屏 ----------
 * 两个坑叠在一起，缺一个都测不到游客视角：
 * 1. 只改 hash 不会重建 state.me —— SPA 里还留着登录态，必须真重载。
 * 2. 但导航到「和当前完全相同的 URL」浏览器当同文档 hash 跳转，也不重载。
 *    第 7 步刚去过 #/meet，所以这里必须带一个变化的查询串强制重新加载文档。 */
await sendS('Network.clearBrowserCookies');
await sendS('Page.navigate', { url: BASE + '/?guest=' + Date.now() + '#/meet' });
await sleep(2400);
ok('游客打开漂流瓶页有登录提示', await waitFor("document.body.innerText.includes('登录后可以来捞瓶子')"),
  (await ev('document.body.innerText')).slice(0, 120));
ok('游客首页也没有地图', await (async () => { await go('#/'); return (await ev("!!document.getElementById('map')")) === false; })());
// 游客导航里没有「浏览」组，漂流瓶要登录才能用，所以游客看不到这个入口是对的。
// 但深链接必须仍然可用 —— 直接打开 #/meet 该给登录提示，而不是 404 或白屏。
ok('游客导航里没有漂流瓶入口（要登录才用）',
  !(await ev("!!document.querySelector('#nav a[href=\"#/meet\"]')")),
  await ev("[...document.querySelectorAll('#nav a')].map(a=>a.textContent.trim()).join('|')"));
ok('游客导航仍然正常工作（首页 / 文化作品 / 登录注册都在）',
  await ev("[...document.querySelectorAll('#nav a')].some(a=>a.textContent.trim()==='群岛')")
  && await ev("document.querySelector('#nav').innerText.includes('文化作品')")
  && await ev("document.querySelector('#nav').innerText.includes('登录')"));

ok('页面没有 JS 报错', errors.length === 0, errors.slice(0, 5).join(' | '));

// 收尾
sql(`DELETE FROM meet_bottles WHERE user_id = '${me.uid}'`);
sql(`DELETE FROM meet_profiles WHERE user_id = '${me.uid}'`);

await closeAll();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
