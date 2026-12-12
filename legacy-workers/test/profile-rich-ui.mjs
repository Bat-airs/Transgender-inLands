import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 个人资料页 + 主页画布编辑器前端：真 Chrome 走一遍
// 用法：node test/profile-rich-ui.mjs（需本地 8787 的 wrangler dev）

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { QUIZ } = await import('../src/quiz.js');
const byId = new Map(QUIZ.map(q => [q.id, q]));
const IP = '192.0.2.' + (Math.floor(Math.random() * 200) + 1);

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}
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
const inv = await call('POST', '/admin/api/invites/create', { max_uses: 1, days: 1, note: 'profile-ui' });
const email = `prui-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code });
const sid = vc.cookie.split('=')[1];
const paper = await call('GET', '/api/quiz/gate', undefined, vc.cookie);
const bank = new Map(((await call('GET', '/admin/api/quiz?status=active')).d.questions || []).map(q => [q.id, q.answersText || []]));
const right = {};
for (const q of paper.d.questions) {
  const texts = bank.get(q.id) || (() => { const src = byId.get(q.id); return src ? [src.opts[src.a]] : []; })();
  right[q.id] = q.type === 'multi' ? texts : (texts[0] || '__unknown__');
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, vc.cookie);
const gateToken = good.d.token;
ok('测试账号注册并过准入', vc.status === 200 && !!gateToken);

const { chrome } = await launch("profile-rich-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const go = async url => { await sendS('Page.navigate', { url }); await sleep(900); };
const NICK = '前端资料甲' + String(Date.now()).slice(-4);

await sendS('Page.enable'); await sendS('Runtime.enable'); await sendS('Network.enable');
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });

/* 1. 资料页 */
await sendS('Page.addScriptToEvaluateOnNewDocument', {
  source: `try{sessionStorage.setItem('gateToken', ${JSON.stringify(gateToken)})}catch(e){}`,
});
await go(BASE + '/#/');
await waitFor("!!document.querySelector('.filters')");
const wrapW = await evaluate("Math.round(document.querySelector('main .wrap').getBoundingClientRect().width)");
ok('全站页面宽度铺开', wrapW > 1000, 'wrap=' + wrapW);
const cols = await evaluate("getComputedStyle(document.querySelector('.people') || document.createElement('div')).gridTemplateColumns");
ok('名录在宽屏多列', cols.split(' ').filter(Boolean).length >= 2, cols);
await shot('profile-rich-list.png');
await go(BASE + '/#/me/edit');
ok('资料页加载出卡片', await waitFor("document.querySelector('#pf') && document.body.textContent.includes('HRT 开始时间')"));
ok('普通用户看不到题库入口', await evaluate("!(document.querySelector('nav')?.textContent || '').includes('题库')"));
await go(BASE + '/#/quiz');
ok('普通用户直链题库被拦', await waitFor("document.body.textContent.includes('页面不存在')"));
await go(BASE + '/#/im');
// 私信现在是站内原生三栏（.chat-wrap + #chat-list + #chat-pane）
ok('私信页是站内原生多栏', await waitFor("!!document.querySelector('.chat-wrap #chat-list') && !!document.querySelector('#chat-pane')"));
await go(BASE + '/#/me/edit');
const cards = await evaluate("[...document.querySelectorAll('.pf-card')].map(x => x.textContent.replace(/\\s+/g,' ').slice(0,18))");
ok('包含头像/性别/相册/出生日期卡片', cards.some(t => t.includes('头像')) && cards.some(t => t.includes('性别'))
  && cards.some(t => t.includes('相册')) && cards.some(t => t.includes('出生日期')), JSON.stringify(cards));

// 填字段
await evaluate(`(() => {
  const v = (id, val) => { const el = document.querySelector('#' + id); el.value = val; };
  v('f-nickname', ${JSON.stringify(NICK)});
  v('f-gender', 'mtf');
  v('f-city', '浙江');
  v('f-bio', '喜欢音乐和摄影。');
  v('f-region', '杭州');
  v('f-district', '西湖');
  v('f-twitter', 'ui_test');
  v('f-contact', '10086');
  v('h-y', '2021'); v('h-m', '04');
  v('b-y', '1998'); v('b-m', '03'); v('b-d', '15');
  document.querySelector('#f-bio').dispatchEvent(new Event('input'));
  return true;
})()`);
ok('简介字数联动', await waitFor("document.querySelector('#bio-n').textContent === '8'"));
await evaluate("(() => { document.querySelector('[data-seg=album] button[data-v=public]').click(); document.querySelector('#contact-add').click(); const rows = document.querySelectorAll('.contact-row'); rows[1].querySelector('.c-type').value = 'wechat'; rows[1].querySelector('.c-val').value = 'wx_test'; return true; })()");
ok('相册可以点公开 + 联系方式加第二种', await evaluate("document.querySelector('[data-seg=album] button[data-v=public]').classList.contains('on') && document.querySelectorAll('.contact-row').length === 2"));
await evaluate("(() => { const r = document.querySelectorAll('.contact-row')[1]; const s = r.querySelector('.c-type'); s.value = '__custom'; s.dispatchEvent(new Event('change', { bubbles: true })); r.querySelector('.c-name').value = 'Discord'; r.querySelector('.c-val').value = 'ui_test_dc'; return true; })()");
ok('第二种联系方式可自定义平台名', await evaluate("(() => { const r = document.querySelectorAll('.contact-row')[1]; const n = r.querySelector('.c-name'); return !n.hidden && n.value === 'Discord'; })()"));
await evaluate("document.querySelector('#pfsave').click()");
ok('首次保存弹出确认框', await waitFor("document.querySelector('#site-dlg[open]')"));
await evaluate("document.querySelector('#site-dlg [data-ok]').click()");
ok('保存完成', await waitFor("document.querySelector('#pfmsg').textContent.includes('已保存')"));
const meA = await (await fetch(BASE + '/api/me', { headers: { cookie: `sid=${sid}` } })).json();
ok('资料落库（性别/生日/HRT/推特/市）', meA.gender === 'mtf' && meA.birthday === '1998-03-15' && meA.hrt_start === '2021-04'
  && meA.twitter === 'ui_test' && meA.region === '杭州' && meA.district === '西湖' && meA.contacts.length === 2 && meA.contacts[1].type === 'Discord', JSON.stringify(meA).slice(0, 260));

// 联系方式上限放开到 10 种
await evaluate("(() => { for (let i = 0; i < 8; i++) document.querySelector('#contact-add').click(); return true; })()");
ok('联系方式最多加到 10 种', await evaluate("document.querySelectorAll('.contact-row').length === 10"));
await evaluate("document.querySelector('#contact-add').click()");
ok('第 11 种被拦下并提示', await evaluate("document.querySelectorAll('.contact-row').length === 10 && document.querySelector('#pfmsg').textContent.includes('最多添加 10 种')"));

/* 2. 头像裁剪 + 相册上传 */
await evaluate(`(() => {
  window.__pick = null;
  const orig = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__pick = this; return; } return orig.call(this); };
  return true;
})()`);
await evaluate("document.querySelector('#avwrap').click()");
ok('点头像打开文件选择', await waitFor("!!window.__pick"));
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
  const g = cv.getContext('2d'); g.fillStyle = '#f06'; g.fillRect(0, 0, 64, 64);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'a.png', { type: 'image/png' }));
  const inp = window.__pick; inp.files = dt.files; inp.dispatchEvent(new Event('change'));
  return true;
})()`);
ok('裁剪框画布出现', await waitFor("!!document.querySelector('#cav')"));
await evaluate("document.querySelector('#cavok').click()");
ok('头像上传后显示图片', await waitFor("!!document.querySelector('#avwrap img')"));

await evaluate(`(async () => {
  const mk = async c => { const cv = document.createElement('canvas'); cv.width = 80; cv.height = 80;
    const g = cv.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 80, 80);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png')); return new File([blob], 'x.png', { type: 'image/png' }); };
  const dt = new DataTransfer(); dt.items.add(await mk('#0af')); dt.items.add(await mk('#0f0'));
  const inp = document.querySelector('#alb-file'); inp.files = dt.files; inp.dispatchEvent(new Event('change'));
  return true;
})()`);
ok('相册上传 2 张', await waitFor("document.querySelector('#alb-count').textContent.startsWith('2 / 9')"));
const meImgs = await (await fetch(BASE + '/api/me', { headers: { cookie: `sid=${sid}` } })).json();
ok('/api/me 里头像和相册都在', !!meImgs.avatar_url && meImgs.album.length === 2, JSON.stringify({ a: !!meImgs.avatar_url, n: meImgs.album.length }));
await shot('profile-rich-me.png');

/* 3. GrapesJS 可视化编辑器 */
await evaluate("location.hash = '#/me/home';");
ok('GrapesJS 编辑器加载', await waitFor("!!document.querySelector('#gjs') && !!document.querySelector('.gjs-block')", 15000));
const canvasMetrics = await evaluate(`(() => {
  try {
    const f = document.querySelector('#gjs iframe');
    if (!f) return { frame: 0, inner: 0 };
    const page = f.contentDocument && f.contentDocument.querySelector('.ui-page');
    return { frame: Math.round(f.getBoundingClientRect().width), inner: page ? Math.round(page.getBoundingClientRect().width) : 0 };
  } catch (e) { return { error: String(e), frame: 0, inner: 0 }; }
})()`);
ok('画布铺满编辑器', canvasMetrics.frame > 700, JSON.stringify(canvasMetrics));
ok('画布里不再限宽', canvasMetrics.inner > canvasMetrics.frame * 0.85, JSON.stringify(canvasMetrics));
const gjsZh = await evaluate(`(() => {
  try {
    const ed = window._gjsEditor;
    ed.select(ed.getWrapper().components().at(0));
    const t = document.querySelector('#gjs-styles').textContent;
    return { names: ed.StyleManager.getSectors().map(s => s.get('name')), text: t };
  } catch (e) { return { error: String(e) }; }
})()`);
ok('样式面板分类汉化', await waitFor("document.querySelector('#gjs-styles').textContent.includes('通用')"));
const zhText = await evaluate("document.querySelector('#gjs-styles').textContent");
ok('样式属性汉化', zhText.includes('背景色') && zhText.includes('不透明度'), zhText.slice(0, 240));
await evaluate("[...document.querySelectorAll('.gjs-block')].find(b => b.textContent.includes('大标题')).click()");
ok('点组件加入画布', await waitFor("window._gjsEditor && window._gjsEditor.getHtml().includes('在这里写标题')"));
await evaluate("[...document.querySelectorAll('.gjs-block')].find(b => b.textContent.includes('正文')).click()");
ok('正文组件加入', await waitFor("window._gjsEditor.getHtml().includes('双击编辑这段文字')"));

await evaluate("document.querySelector('#gj-img').click()");
ok('上传图片选择器打开', await waitFor("!!window.__pick"));
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 120; cv.height = 90;
  const g = cv.getContext('2d'); g.fillStyle = '#6ac'; g.fillRect(0, 0, 120, 90);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'pic.png', { type: 'image/png' }));
  const inp = window.__pick; inp.files = dt.files; inp.dispatchEvent(new Event('change'));
  return true;
})()`);
ok('图片上传并加进画布', await waitFor("window._gjsEditor.getHtml().includes('/api/u/')", 12000));
await evaluate("window._gjsEditor.runCommand('open-assets'); true");
ok('图片选择弹窗已汉化', await waitFor("document.body.textContent.includes('选择图片') && !document.body.textContent.includes('Select Image') && !document.body.textContent.includes('Drop files here')", 8000));
await evaluate("window._gjsEditor.Modal.close(); true");
await evaluate("document.querySelector('#gj-save').click()");
ok('可视化保存后直接发布', await waitFor("fetch('/api/me/home', { credentials: 'include' }).then(r => r.json()).then(d => !!d.home.html)", 15000));
const homeA = await (await fetch(BASE + '/api/me/home', { headers: { cookie: `sid=${sid}` } })).json();
ok('API 存下 html/css/project', !!homeA.home.html && homeA.home.html.includes('在这里写标题') && !!homeA.home.project,
  JSON.stringify({ h: (homeA.home.html || '').slice(0, 80), c: (homeA.home.css || '').length, p: (homeA.home.project || '').length }));
ok('脚本被剥掉', !/<script/i.test(homeA.home.html || ''));
await shot('profile-rich-home-edit.png');

/* 4. 审核通过后公开页渲染 */
await fetch(BASE + '/admin/api/user', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: meA.id, action: 'approve' }) });

/* 4. 广场发帖（X 风格） */
await evaluate("location.hash = '#/feed';");
ok('广场编辑器加载', await waitFor("!!document.querySelector('#composer #post-text')"));
await evaluate("document.querySelector('#post-img').click()");
ok('广场图片选择器打开', await waitFor("!!window.__pick"));
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 2400; cv.height = 1600;
  const g = cv.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 2400, 1600);
  grad.addColorStop(0, '#8a6'); grad.addColorStop(1, '#c56');
  g.fillStyle = grad; g.fillRect(0, 0, 2400, 1600);
  for (let i = 0; i < 900; i++) { g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(Math.random() * 2400, Math.random() * 1600, 18, 18); }
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'feed.png', { type: 'image/png' }));
  const inp = window.__pick; inp.files = dt.files; inp.dispatchEvent(new Event('change'));
  return true;
})()`);
ok('广场图片预览出现', await waitFor("!!document.querySelector('#post-preview img')", 8000));
await evaluate(`(() => {
  const ta = document.querySelector('#post-text');
  ta.value = '今天出来走走。@${NICK} 一起吗？';
  ta.dispatchEvent(new Event('input'));
  const chip = [...document.querySelectorAll('.board-chip')].find(b => !b.classList.contains('sos'));
  if (chip) chip.click();
  return true;
})()`);
await evaluate("document.querySelector('#post-send').click()");
ok('发帖后出现在时间线', await waitFor("document.querySelector('#feed') && document.querySelector('#feed').textContent.includes('今天出来走走')", 10000));
const dbgPost = await evaluate("fetch('/api/posts', { credentials: 'include' }).then(r => r.json()).then(d => JSON.stringify({ c: d.list[0] && d.list[0].content, m: d.list[0] && d.list[0].mentions, a: d.list[0] && d.list[0].author.id }))");
console.log('DBG feed:', dbgPost);
const mentionHref = await evaluate("(() => { const p = [...document.querySelectorAll('#feed .post')].find(x => x.textContent.includes('今天出来走走')); return p && p.querySelector('.mention') ? p.querySelector('.mention').getAttribute('href') : ''; })()");
ok('@ 变成主页链接', mentionHref === (meA.handle ? '#/' + meA.handle : '#/Number/' + meA.id), mentionHref);
ok('帖子带图', await evaluate("!!document.querySelector('#feed .post-imgs img')"));
const imgBytes = await evaluate("fetch(document.querySelector('#feed .post-imgs img').src, { credentials: 'include' }).then(r => r.arrayBuffer()).then(b => b.byteLength)");
ok('上传图片已压缩到 500KB 内', imgBytes > 0 && imgBytes <= 500 * 1024, String(imgBytes));
// 等图片真的解码完再量尺寸：刚插入的 <img> naturalWidth 还是 0 时量出来是 2×2
await evaluate("document.querySelector('#feed .post-imgs img').scrollIntoView({block:'center'})");
await waitFor("(()=>{const im=document.querySelector('#feed .post-imgs img');return !!im && im.complete && im.naturalWidth>0})()", 10000);
const imgBox = await evaluate(`(() => { const im = document.querySelector('#feed .post-imgs img'); const r = im.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), nw: im.naturalWidth, nh: im.naturalHeight }; })()`);
ok('单图保持比例、不被拉宽裁切', imgBox.w <= 560 && Math.abs(imgBox.w / imgBox.h - imgBox.nw / imgBox.nh) < 0.1, JSON.stringify(imgBox));
await shot('profile-rich-feed.png');

/* 5. 资料页展示帖子 + 删帖 */
await evaluate(`location.hash = '#/u/${meA.id}';`);
ok('资料页出现我的帖子', await waitFor("!!document.querySelector('#user-posts h2') && document.querySelector('#user-posts').textContent.includes('今天出来走走')", 10000));
await evaluate("location.hash = '#/feed';");
await waitFor("!!document.querySelector('#feed .post-del')");
await evaluate("document.querySelector('#feed .post-del').click()");
ok('删帖弹出确认框', await waitFor("document.querySelector('#site-dlg[open]')"));
await evaluate("document.querySelector('#site-dlg [data-ok]').click()");
ok('删帖后自己的帖子消失', await waitFor("!document.body.textContent.includes('今天出来走走')", 8000));

/* 6. 审核通过后公开页渲染 */
await evaluate(`location.hash = '#/u/${meA.id}';`);
ok('公开页出现可视化页面 iframe', await waitFor("!!document.querySelector('.home-md .home-site-frame')"));
const frameDoc = await evaluate("document.querySelector('.home-site-frame').getAttribute('srcdoc')");
ok('iframe 里是保存的页面内容', frameDoc.includes('在这里写标题') && frameDoc.includes('双击编辑这段文字'), frameDoc.slice(0, 140));
const frameSandbox = await evaluate("document.querySelector('.home-site-frame').getAttribute('sandbox')");
ok('iframe 沙盒限制', /allow-scripts/.test(frameSandbox) && !/allow-same-origin/.test(frameSandbox), frameSandbox);
const frameW = await evaluate("Math.round(document.querySelector('.home-site-frame').getBoundingClientRect().width)");
ok('公开页主页铺满', frameW > 700, 'frame=' + frameW);
const hasHero = await evaluate("!!document.querySelector('.pub-hero') && !!document.querySelector('.pub-hero img')");
ok('公开页主页排在帖子上面', await evaluate("(() => { const h = document.querySelector('.home-md'); const p = document.querySelector('#user-posts'); return !!(h && p && (h.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING)); })()"));
ok('公开页头部有头像', hasHero);
await shot('profile-rich-public.png');

await closeAll();
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

