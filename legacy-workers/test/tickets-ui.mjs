import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// 工单系统 UI：真浏览器（Chrome headless + CDP）走一遍
// 前台 #/tickets 开单（带配图）→ 详情看消息 → 后台 #tickets 回复 → 用户看到未读/状态
// 用法：node test/tickets-ui.mjs（需本地 8787 的 wrangler dev）
import { QUIZ } from '../src/quiz.js';
import { mintAdmin, dropAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const PORT = 9335;
const byId = new Map(QUIZ.map(q => [q.id, q]));
const shots = [];
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 造账号（邀请码 → 准入党 → 资料） ---------- */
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
const inv = await call('POST', '/admin/api/invites/create', { max_uses: 1, days: 1, note: '工单 UI 测试' });
const email = `ticket-ui-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', {
  handle: 'u' + email.replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code,
});
const cookie = vc.cookie;
const sid = cookie.split('=')[1];
const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
const right = {};
for (const q of paper.d.questions) {
  const texts = bank.get(q.id) || (() => { const src = byId.get(q.id); return src ? [src.opts[src.a]] : []; })();
  right[q.id] = q.type === 'multi' ? texts : (texts[0] || '__unknown__');
}
const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, cookie);
const nick = '工单UI' + String(Date.now()).slice(-4);
const pr = await call('PUT', '/api/me/profile', { nickname: nick, city: '上海', contact_type: 'qq', contact_value: '1', consent: true, gate: good.d.token }, cookie);
if (!good.d.token || pr.status !== 200) { console.error('测试账号没建好', JSON.stringify({ gate: good.d.passed, pr: pr.status, pr: pr.d })); process.exit(2); }
console.log('测试账号：' + nick + '（' + email + '）');
const { cookie: asid } = mintAdmin('ticketuitest', 'ticket-uitest-123');

/* ---------- 起 Chrome ---------- */
const { chrome } = await launch("tickets-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });
// 后台页面：用一个真后台账号的会话 cookie（测试完 dropAdmin 清掉）
await sendS('Network.setCookie', { name: 'asid', value: asid.slice('asid='.length), url: BASE, httpOnly: true });
await sendS('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.__errs=[];window.addEventListener('error',e=>window.__errs.push(String(e.message)));window.addEventListener('unhandledrejection',e=>window.__errs.push(String(e.reason&&e.reason.message||e.reason)));`,
});

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/* ---------- 1. 前台开单（带配图） ---------- */
await sendS('Page.navigate', { url: BASE + '/#/tickets' });
ok('工单页渲染出来（h1「工单」）', await waitFor("document.querySelector('#app h1')?.textContent.trim() === '工单'"), await evaluate("document.querySelector('#app h1')?.textContent"));
ok('导航里有「工单」入口', await evaluate("!!document.querySelector('#nav a[href=\"#/tickets\"]')"));
ok('开单表单齐全（类别 / 标题 / 正文 / 配图 / 提交）',
  await evaluate("!!(document.querySelector('#tk-cat') && document.querySelector('#tk-title') && document.querySelector('#tk-body') && document.querySelector('#tk-pick') && document.querySelector('#tk-send'))"));
ok('类别下拉有 5 个选项', (await evaluate("document.querySelectorAll('#tk-cat option').length")) === 5, String(await evaluate("document.querySelectorAll('#tk-cat option').length")));

const title = 'UI 工单：广场发帖转圈 ' + String(Date.now()).slice(-4);
await evaluate(`(()=>{const t=document.querySelector('#tk-title');t.value=${JSON.stringify(title)};t.dispatchEvent(new Event('input'));
  const b=document.querySelector('#tk-body');b.value='点发布后一直转圈，刷新后帖子在，但没有成功提示。';b.dispatchEvent(new Event('input'));})()`);
ok('正文字数计数跟着走', (await evaluate("document.querySelector('#tk-count').textContent")) !== '0/2000', await evaluate("document.querySelector('#tk-count').textContent"));

// 截住 createElement，拿到 pickFile 建的文件框；塞一张真 PNG 进去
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
await evaluate("document.querySelector('#tk-pick').click()");
ok('点「＋ 配图」会建出文件选择框', await waitFor("!!window.__pickedInput"), await evaluate("String(!!window.__pickedInput)"));
await evaluate(`(()=>{
  const inp = window.__pickedInput; if (!inp) return 'no input';
  const bytes = Uint8Array.from(atob(${JSON.stringify(PNG_B64)}), c => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change'));
  return 'ok';
})()`);
ok('配图出现在发帖区预览里', await waitFor("!!document.querySelector('#tk-imgs .tn-img img')"), await evaluate("document.querySelector('#tk-imgs')?.textContent || ''"));
await shot('tickets-new.png');
await evaluate("document.querySelector('#tk-send').click()");
ok('提交后跳到这张工单的详情', await waitFor("/^#\\/tickets\\/[a-f0-9]{32}$/.test(location.hash)"), await evaluate("location.hash"));
ok('详情标题就是刚写的标题', await waitFor(`document.querySelector('#app h1')?.textContent.trim() === ${JSON.stringify(title)}`), await evaluate("document.querySelector('#app h1')?.textContent"));
ok('消息流里有我发的内容', (await evaluate("document.querySelector('.tmsg.user .tm-body')?.textContent || ''")).includes('转圈'), await evaluate("document.querySelector('.tmsg.user .tm-body')?.textContent"));
ok('工单里能看到刚配的图且加载成功', await waitFor("document.querySelector('.tmsg.user .tm-imgs img')?.naturalWidth > 0"), await evaluate("String(document.querySelector('.tmsg.user .tm-imgs img')?.naturalWidth)"));
await shot('ticket-detail.png');
// 前台「关闭工单」也走站内确认框
await evaluate("document.querySelector('#tk-close').click()");
ok('前台关闭工单弹站内确认框（不是浏览器弹窗）', await waitFor("!!document.querySelector('#site-dlg[open]')"));
ok('确认框按钮是「取消 / 关闭」', (await evaluate("document.querySelector('#site-dlg [data-cancel]')?.textContent")) === '取消' && (await evaluate("document.querySelector('#site-dlg [data-ok]')?.textContent")) === '关闭');
await shot('tickets-confirm.png');
// 拖标题能移动窗口
const dpos = () => evaluate("(r=>JSON.stringify([Math.round(r.left),Math.round(r.top)]))(document.querySelector('#site-dlg').getBoundingClientRect())");
const pos0 = await dpos();
await evaluate(`(()=>{const d=document.querySelector('#site-dlg'),h=d.querySelector('h3'),r=d.getBoundingClientRect();
  h.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,clientX:r.left+30,clientY:r.top+10}));
  window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.left+150,clientY:r.top+80}));
  window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));})()`);
const pos1 = await dpos();
ok('按住标题能拖动窗口', pos0 !== pos1, `${pos0} -> ${pos1}`);
// 点空白处＝取消
await evaluate("document.querySelector('#site-dlg').dispatchEvent(new MouseEvent('click',{bubbles:false,clientX:2,clientY:2}))");
ok('点空白处会取消', await waitFor("!document.querySelector('#site-dlg').open"));
ok('点取消后工单仍是待处理', await waitFor("(document.querySelector('#app .mini')?.textContent || '').includes('待处理')"));

/* ---------- 2. 后台回复 ---------- */
await sendS('Page.navigate', { url: BASE + '/admin#tickets' });
ok('后台「工单」tab 存在且选中', await waitFor("[...document.querySelectorAll('#tabs a')].some(a=>a.textContent.includes('工单') && a.classList.contains('on'))"), await evaluate("[...document.querySelectorAll('#tabs a')].map(a=>a.textContent.trim()).join('|')"));
ok('后台待处理列表里有这张工单', await waitFor(`[...document.querySelectorAll('.postadm')].some(d=>d.textContent.includes(${JSON.stringify(title)}))`), await evaluate("(document.querySelector('#app')?.textContent||'').slice(0,120)"));
await evaluate(`(()=>{const d=[...document.querySelectorAll('.postadm')].find(x=>x.textContent.includes(${JSON.stringify(title)}));d.querySelector('[data-tk]').click();return true})()`);
ok('后台能打开工单详情', await waitFor(`document.querySelector('#app h1')?.textContent.trim() === ${JSON.stringify(title)}`), await evaluate("document.querySelector('#app h1')?.textContent"));
ok('后台详情能看到对话框和配图', await waitFor("document.querySelectorAll('.tmsg').length >= 1 && !!document.querySelector('.tmsg .tm-imgs img')"), await evaluate("String(document.querySelectorAll('.tmsg').length)"));
ok('回复框带「＋ 配图」', await evaluate("!!document.querySelector('#tkpick')"));
const reply = '收到，我这边复现一下；先确认你是 Chrome 还是别的浏览器。';
await evaluate(`(()=>{const t=document.querySelector('#tkr');t.value=${JSON.stringify(reply)};t.dispatchEvent(new Event('input'));return true})()`);
await evaluate("document.querySelector('#tksend').click()");
ok('回复出现在后台的对话里', await waitFor(`[...document.querySelectorAll('.tmsg.admin .tm-body')].some(x=>x.textContent.includes('复现一下'))`), await evaluate("document.querySelector('.tmsg.admin .tm-body')?.textContent"));
ok('回复后状态推进到「处理中」', await waitFor("document.body.textContent.includes('处理中')"), await evaluate("document.querySelector('#app')?.textContent.slice(0,80)"));
await shot('admin-tickets.png');

/* ---------- 3. 用户侧看到未读和回复 ---------- */
await sendS('Page.navigate', { url: BASE + '/#/tickets' });
ok('用户列表里这张工单带未读角标', await waitFor(`[...document.querySelectorAll('.ticket-row')].some(r=>r.textContent.includes(${JSON.stringify(title)}) && r.querySelector('.badge'))`), await evaluate("[...document.querySelectorAll('.ticket-row')].map(r=>r.textContent.trim()).join('|')"));
await evaluate(`(()=>{const r=[...document.querySelectorAll('.ticket-row')].find(x=>x.textContent.includes(${JSON.stringify(title)}));r.click();return true})()`);
ok('详情里能看到管理员回复', await waitFor(`[...document.querySelectorAll('.tmsg.admin .tm-body')].some(x=>x.textContent.includes('复现一下'))`));
ok('导航「工单」角标在打开详情后消失', await waitFor("!document.querySelector('#nav a[href=\"#/tickets\"] .badge')"), await evaluate("document.querySelector('#nav a[href=\"#/tickets\"]')?.outerHTML || ''"));

/* ---------- 4. 拉黑 / 恢复（7 天） ---------- */
// 后台详情页点「禁止该用户再发工单」；headless 里 confirm 默认不弹，直接放行
await sendS('Page.navigate', { url: BASE + '/admin#tickets' });
ok('后台能切到「全部」筛选', await waitFor("!!document.querySelector('[data-tkst=\"all\"]')"));
await evaluate("document.querySelector('[data-tkst=\"all\"]').click()");
await waitFor(`[...document.querySelectorAll('.postadm')].some(d=>d.textContent.includes(${JSON.stringify(title)}))`);
await evaluate(`(()=>{const d=[...document.querySelectorAll('.postadm')].find(x=>x.textContent.includes(${JSON.stringify(title)}));const b=d&&d.querySelector('[data-tk]');if(b)b.click();return !!b})()`);
ok('后台详情有拉黑控件', await waitFor("!!document.querySelector('#tkblock') && !!document.querySelector('#tkblockdays')"));
await evaluate("document.querySelector('#tkblockdays').value = '7'");
await evaluate("document.querySelector('#tkblock').click()");
ok('拉黑前弹的是站内确认框', await waitFor("!!document.querySelector('#site-dlg[open]')"), await evaluate("document.querySelector('#site-dlg')?.outerHTML.slice(0,80) || 'no #site-dlg'"));
ok('站内确认框的主按钮是「禁止」', (await evaluate("document.querySelector('#site-dlg [data-ok]')?.textContent || ''")) === '禁止', await evaluate("document.querySelector('#site-dlg [data-ok]')?.textContent"));
await shot('admin-ticket-block-confirm.png');
await evaluate("document.querySelector('#site-dlg [data-ok]').click()");
ok('拉黑后详情显示「已禁止」', await waitFor("(document.querySelector('#app .mini')?.textContent || '').includes('已禁止') || (document.body.textContent.includes('已禁止'))"), await evaluate("(document.querySelector('#app')?.textContent || '').slice(0,160)"));
ok('拉黑后出现「恢复接收工单」按钮', await waitFor("!!document.querySelector('#tkunblock')"));
await sendS('Page.navigate', { url: BASE + '/#/tickets' });
ok('被拉黑后用户看到关闭提示、开单表单收起', await waitFor("(document.querySelector('#app .callout.bad')?.textContent || '').includes('关闭') && !document.querySelector('#tk-title')"), await evaluate("document.querySelector('#app .callout')?.textContent || ''"));
await shot('tickets-blocked.png');
await sendS('Page.navigate', { url: BASE + '/admin#tickets' });
await waitFor("!!document.querySelector('[data-tkst=\"all\"]')");
await evaluate("document.querySelector('[data-tkst=\"all\"]').click()");
ok('后台列表标出「已禁工单」', await waitFor("(document.querySelector('#app')?.textContent || '').includes('已禁工单')"), await evaluate("(document.querySelector('#app')?.textContent || '').slice(0,160)"));
await evaluate(`(()=>{const d=[...document.querySelectorAll('.postadm')].find(x=>x.textContent.includes(${JSON.stringify(title)}));d.querySelector('[data-tk]').click();return true})()`);
ok('被禁的工单详情带「恢复接收工单」', await waitFor("!!document.querySelector('#tkunblock')"));
await evaluate("document.querySelector('#tkunblock').click()");
ok('恢复也走站内确认框', await waitFor("!!document.querySelector('#site-dlg[open]')"));
await evaluate("document.querySelector('#site-dlg [data-ok]').click()");
ok('恢复后权限显示正常', await waitFor("(document.querySelector('#app')?.textContent || '').includes('正常（可提交 / 回复）')"), await evaluate("(document.querySelector('#app')?.textContent || '').slice(0,160)"));
await sendS('Page.navigate', { url: BASE + '/#/tickets' });
ok('恢复后开单表单回来', await waitFor("!!document.querySelector('#tk-title')"));

await sleep(300);
const errs = await evaluate("JSON.stringify(window.__errs || [])");
ok('全程没有未捕获异常', errs === '[]', errs);

console.log(`\n== ${okN} passed, ${badN} failed`);
console.log('截图: ' + shots.join(', '));
dropAdmin('ticketuitest');
await closeAll();
process.exit(badN ? 1 : 0);
