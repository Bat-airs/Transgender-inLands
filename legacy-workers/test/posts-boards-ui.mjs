import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 广场板块版 UI：真浏览器（Chrome headless + CDP）走一遍
// 板块条 8 个（全部 + 7 板块）→ 点板块切 URL/标题 → 发帖必须选板块 → 帖子带板块标签 → 标签能跳转 → 无效板块归一到全部
// 用法：node test/posts-boards-ui.mjs（需本地 8787 的 wrangler dev）

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 造一个能发帖的账号（API 走完：邀请码 → 准入党 → 资料） ---------- */
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}
const bank = new Map(((await call('GET', '/admin/api/quiz?status=active')).d.questions || []).map(q => [q.id, q.answersText || []]));
const inv = await call('POST', '/admin/api/invites/create', { max_uses: 1, days: 1, note: '板块 UI 测试' });
const email = `board-ui-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', {
  handle: 'u' + email.replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code,
});
const cookie = vc.cookie;
const sid = cookie.split('=')[1];
const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
const right = {};
for (const q of paper.d.questions) {
  const texts = bank.get(q.id) || [];
  right[q.id] = q.type === 'multi' ? texts : (texts[0] || '__unknown__');
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, cookie);
const nick = '板块甲' + String(Date.now()).slice(-4);
const pr = await call('PUT', '/api/me/profile', { nickname: nick, city: '上海', contact_type: 'qq', contact_value: '1', consent: true, gate: good.d.token }, cookie);
if (!good.d.token || pr.status !== 200) { console.error('测试账号没建好', JSON.stringify({ gate: good.d.passed, pr: pr.status, pr: pr.d })); process.exit(2); }
console.log('测试账号：' + nick + '（' + email + '）');

/* ---------- 起 Chrome ---------- */
const { chrome } = await launch("posts-boards-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });

/* ---------- 1. 板块条 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/feed' });
ok('广场页出现板块条', await waitFor("!!document.querySelector('.board-bar')"));
ok('板块条是「全部 + 8 个板块」', (await evaluate("document.querySelectorAll('.board-bar .board-tab').length")) === 9, String(await evaluate("document.querySelectorAll('.board-bar .board-tab').length")));
const barText = await evaluate("document.querySelector('.board-bar').textContent");
for (const name of ['紧急求助', '医疗', '交友', '化妆', '今天也很可爱呢', '游戏', '小说岛', '网站运营']) {
  ok(`板块条里有「${name}」`, barText.includes(name));
}
ok('默认停在「全部」', (await evaluate("location.hash")) === '#/feed' && (await evaluate("document.querySelector('.board-tab.on')?.textContent || ''")).includes('全部'));
ok('板块 tab 有帖子数角标', (await evaluate("!!document.querySelector('.board-tab .n')")));
ok('发帖区有 8 个板块 chip', (await evaluate("document.querySelectorAll('.board-chip').length")) === 8);
ok('默认没选板块（chip 全不亮）', (await evaluate("document.querySelectorAll('.board-chip.on').length")) === 0);
ok('发帖区提示「选一个岛」', (await evaluate("document.querySelector('.board-pick-hint')?.textContent || ''")).includes('选一个岛'));
await shot('feed-boards.png');

/* ---------- 2. 点板块切 URL 和标题 ---------- */
await evaluate("document.querySelector('.board-tab[href=\"#/feed/game\"]').click()");
ok('点「游戏」后 URL 是 #/feed/game', await waitFor("location.hash === '#/feed/game'"));
ok('标题变成「广场 · 游戏」', await waitFor("document.querySelector('.feed-head h1').textContent.includes('游戏')"), await evaluate("document.querySelector('.feed-head h1').textContent"));
ok('游戏 tab 高亮', (await evaluate("document.querySelector('.board-tab.on')?.textContent || ''")).includes('游戏'));
ok('composer 默认选中当前板块', (await evaluate("document.querySelector('.board-chip.on')?.dataset.board || ''")) === 'game');
const emptyText = await evaluate("document.querySelector('#feed .empty')?.textContent || document.querySelector('#feed').textContent");
ok('空板块有自己的空态文案', emptyText.includes('游戏') || (await evaluate("document.querySelectorAll('#feed .post').length")) > 0, emptyText.slice(0, 60));

/* ---------- 3. 在「游戏」版发一条 ---------- */
const body = '板块 UI 测试帖 ' + Date.now();
await evaluate(`(()=>{const ta=document.querySelector('#post-text');ta.value=${JSON.stringify(body)};ta.dispatchEvent(new Event('input'));})()`);
await evaluate("document.querySelector('#composer').requestSubmit()");
const postSel = `[...document.querySelectorAll('#feed .post')].find(x=>x.querySelector('.post-body').textContent.includes(${JSON.stringify(body)}))`;
ok('发帖成功后出现在「游戏」版', await waitFor(`!!(${postSel})`, 10000));
ok('帖子头上的板块标签是「游戏」', (await evaluate(`(${postSel})?.querySelector('.post-board')?.textContent.trim() || ''`)) === '游戏');
ok('帖子正文就是刚发的内容', await evaluate(`!!(${postSel})`));
ok('游戏板块计数跟着 +1（>=1）', Number(await evaluate("document.querySelector('.board-tab[href=\"#/feed/game\"] .n')?.textContent || '0'")) >= 1);
await shot('feed-board-post.png');

/* ---------- 4. 标签跳转 / 不选板块发不出去 / 无效板块归一 ---------- */
await evaluate(`(${postSel}).querySelector('.post-board').click()`);
ok('点帖子上的板块标签还停在游戏版', await waitFor("location.hash === '#/feed/game'"));
await evaluate(`(()=>{const ta=document.querySelector('#post-text');ta.value=${JSON.stringify(body + '-2')};ta.dispatchEvent(new Event('input'));})()`);
// 取消选中，模拟不选板块
await evaluate("document.querySelectorAll('.board-chip.on').forEach(c=>c.click())");
await evaluate("document.querySelector('#composer').requestSubmit()");
ok('没选板块时发不出去并提示', await waitFor("document.querySelector('#post-msg').textContent.includes('岛')", 4000), await evaluate("document.querySelector('#post-msg').textContent"));
/* ---------- 4.5 岛：1000 字 + 附件 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/feed/novel' });
ok('岛字数上限是 1000', await waitFor("document.querySelector('#post-count')?.textContent === '0/1000'"), await evaluate("document.querySelector('#post-count')?.textContent"));
ok('岛有「＋ 附件」按钮', (await evaluate("!document.querySelector('#post-file-btn').hidden")));
const fileHint = await evaluate("document.querySelector('#post-file-hint')?.textContent || ''");
ok('附件规则写清 4MB / 10MB', fileHint.includes('4MB') && fileHint.includes('10MB'), fileHint);
await evaluate("document.querySelector('.board-chip[data-board=\"med\"]').click()");
ok('切到医疗后上限变 500', (await evaluate("document.querySelector('#post-text').maxLength")) === 500);
ok('切到医疗后附件按钮收起', (await evaluate("document.querySelector('#post-file-btn').hidden")) === true);
await evaluate("document.querySelector('.board-chip[data-board=\"novel\"]').click()");
ok('切回岛附件按钮又出现', (await evaluate("!document.querySelector('#post-file-btn').hidden")));

await sendS('DOM.enable');
// 不弹真实文件选择框：截住 createElement，拿到 pickFile 建的那个 input，
// 再用 DataTransfer 塞一个真 File 并触发 change —— 走的是和用户选文件同一条路。
await evaluate(`(()=>{
  window.__pickedInput = null;
  const orig = document.createElement.bind(document);
  document.createElement = function(tag, ...rest){
    const el = orig(tag, ...rest);
    if (String(tag).toLowerCase() === 'input') window.__pickedInput = el;
    return el;
  };
  return true;
})()`);
await evaluate("document.querySelector('#post-file-btn').click()");
ok('点「＋ 附件」会建出文件选择框', await waitFor("!!window.__pickedInput"), await evaluate("String(!!window.__pickedInput)"));
const attachName = 'ui-test.md';
await evaluate(`(()=>{
  const inp = window.__pickedInput; if (!inp) return 'no input';
  const dt = new DataTransfer();
  dt.items.add(new File(['# 测试\\n\\n第一章：她说走吧。\\n'], ${JSON.stringify(attachName)}, { type: 'text/markdown' }));
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change'));
  return 'ok';
})()`);
ok('选中的附件出现在发帖区', await waitFor("!!document.querySelector('#post-picked .file-chip')"), await evaluate("document.querySelector('#post-picked')?.textContent || ''"));
const novelBody = '岛 UI 带附件 ' + Date.now();
await evaluate(`(()=>{const ta=document.querySelector('#post-text');ta.value=${JSON.stringify(novelBody)};ta.dispatchEvent(new Event('input'));})()`);
await sleep(3300);
await evaluate("document.querySelector('#composer').requestSubmit()");
ok('带附件的帖子发出去并显示', await waitFor(`[...document.querySelectorAll('#feed .post')].some(p=>p.querySelector('.post-body').textContent.includes(${JSON.stringify(novelBody)}) && p.querySelector('.file-chip'))`, 12000), await evaluate("document.querySelector('#post-msg').textContent"));
const chipInfo = await evaluate(`(()=>{const p=[...document.querySelectorAll('#feed .post')].find(x=>x.querySelector('.post-body').textContent.includes(${JSON.stringify(novelBody)}));const f=p&&p.querySelector('.file-chip');return f?{name:f.querySelector('.file-name').textContent,size:f.querySelector('.file-size').textContent,href:f.querySelector('.file-dl')?.getAttribute('href')||'',own:f.dataset.own,view:!!f.querySelector('[data-view]'),dl:f.querySelector('.file-dl')?.textContent||''}:null})()`);
ok('帖子里附件显示文件名和大小', !!chipInfo && chipInfo.name.endsWith('.md') && /KB|B/.test(chipInfo.size), JSON.stringify(chipInfo));
ok('下载链接指向下载接口', !!chipInfo && /^\/api\/posts\/file\/[a-f0-9]{32}$/.test(chipInfo.href), chipInfo?.href);
ok('自己的附件能在线看、下载免费', !!chipInfo && chipInfo.view === true && chipInfo.own === '1' && chipInfo.dl === '下载', JSON.stringify(chipInfo));
const dlRes = chipInfo ? await evaluate(`fetch(${JSON.stringify(chipInfo.href)}).then(async r=>({status:r.status, cost:r.headers.get('x-coin-cost')}))`) : null;
ok('作者下载自己的附件免费（200 / cost 0）', !!dlRes && dlRes.status === 200 && dlRes.cost === '0', JSON.stringify(dlRes));

// 在线看：点文件名弹出阅读窗，markdown 渲染成标题 + 正文，预览免费
await evaluate(`[...document.querySelectorAll('#feed .post .file-chip')].find(f=>f.dataset.name==='ui-test.md')?.querySelector('[data-view]').click()`);
ok('md 附件点开有在线预览弹窗', await waitFor("document.querySelector('#dlg[open] .preview-body')"), await evaluate("!!document.querySelector('#dlg[open] .preview-body')"));
const pvHtml = await evaluate("document.querySelector('#dlg .preview-body').innerHTML");
ok('markdown 标题渲染成 <h1>', pvHtml.includes('<h1>测试</h1>'), pvHtml.slice(0, 140));
ok('正文在，并写明在线看免费', pvHtml.includes('她说走吧') && (await evaluate("document.querySelector('#dlg .preview-meta').textContent")).includes('在线看免费'));
await shot('feed-file-preview.png');
await evaluate("document.querySelector('#dlg [data-close]').click()");

// 把自己附件伪装成「别人的」：点下载应先弹确认（花 1 🍥），取消后不该跳走
await evaluate(`(()=>{const f=[...document.querySelectorAll('#feed .post .file-chip')].find(x=>x.dataset.name==='ui-test.md');f.dataset.own='0';bindFileChips(document);return true})()`);
await evaluate(`[...document.querySelectorAll('#feed .post .file-chip')].find(f=>f.dataset.name==='ui-test.md').querySelector('.file-dl').click()`);
ok('别人下载要先确认花 1 🍥', await waitFor("(document.querySelector('#site-dlg[open]')?.textContent||'').includes('花 1 个 🍥')"), await evaluate("(document.querySelector('#site-dlg')?.textContent||'').slice(0,80)"));
await evaluate("document.querySelector('#site-dlg [data-cancel]').click()");
await shot('feed-novel-files.png');

/* ---------- 5. 医疗版筛选：只显示医疗帖子（帖子里带标签就是医疗） ---------- */await sendS('Page.navigate', { url: BASE + '/#/feed/med' });
ok('直接进 #/feed/med 标题是医疗', await waitFor("document.querySelector('.feed-head h1')?.textContent.includes('医疗')"), await evaluate("document.querySelector('.feed-head h1')?.textContent"));
const medBad = await evaluate("JSON.stringify([...document.querySelectorAll('#feed .post .post-board')].map(e=>e.textContent.trim()).filter(t=>t!=='医疗'))");
ok('医疗版里没有别的板块帖子', medBad === '[]', medBad);

/* ---------- 5.5 紧急求助版：资源卡 + 私密提示 + 发一条 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/feed/sos' });
ok('紧急求助版有资源卡', await waitFor("!!document.querySelector('.crisis-card')"));
const cardText = await evaluate("document.querySelector('.crisis-card').textContent");
ok('资源卡给 12356', cardText.includes('12356'));
ok('资源卡给北京危机干预中心', cardText.includes('010-82951332'));
ok('资源卡给希望24热线', cardText.includes('400-161-9995'));
ok('资源卡写明只有本人和管理员可见', cardText.includes('只有你和管理员能看到'));
ok('求助版 chip 默认选中', (await evaluate("document.querySelector('.board-chip.on')?.dataset.board || ''")) === 'sos');
ok('求助版 tab 是红色样式', (await evaluate("!!document.querySelector('.board-tab.sos')")));
await shot('feed-crisis.png');
await sleep(3300);
const sosBody = '求助版 UI 测试：我有点撑不住 ' + Date.now();
await evaluate(`(()=>{const ta=document.querySelector('#post-text');ta.value=${JSON.stringify(sosBody)};ta.dispatchEvent(new Event('input'));})()`);
await evaluate("document.querySelector('#composer').requestSubmit()");
ok('求助帖发出去并显示', await waitFor(`document.querySelector('#feed .post .post-body')?.textContent.includes(${JSON.stringify(sosBody)})`, 10000));
ok('求助帖标签是「紧急求助」且红色', (await evaluate("document.querySelector('#feed .post .post-board')?.textContent || ''")).trim() === '紧急求助' && (await evaluate("!!document.querySelector('#feed .post-board.sos')")));
ok('发完提示里带热线', (await evaluate("document.querySelector('#post-msg')?.textContent || ''")).includes('12356'), await evaluate("document.querySelector('#post-msg')?.textContent"));
await shot('feed-crisis-post.png');

/* ---------- 6. 无效板块 URL 归一到全部 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/feed/nope' });
ok('无效板块归一成 #/feed', await waitFor("location.hash === '#/feed'"), await evaluate("location.hash"));
ok('全部时间线能看到不同板块的帖子', await waitFor("document.querySelectorAll('#feed .post .post-board').length > 0"));
await shot('feed-all.png');

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));
await closeAll();
process.exit(badN ? 1 : 0);
