import './dev-admin.mjs';
import { launch, newPage, waitFor, shot, closeAll } from './_browser.mjs';
// GrapesJS 样式面板汉化：真 Chrome 打开 #/me/home，检查标签 / 下拉 / 单选 / 占位符，
// 并确认改中文显示后写进 CSS 的仍是英文取值。
// 用法：node test/gjs-zh.mjs（需本地 8787 的 wrangler dev）

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);

for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {} await sleep(500); }

async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}
const admin = (m, p, b) => call(m, '/admin/api' + p, b);
const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'gjs-zh' });
const email = `gjszh-${Date.now()}@example.com`;
const rc = await call('POST', '/api/auth/request-code', { email });
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code });
ok('测试账号登录', vc.status === 200 && vc.cookie.startsWith('sid='));
const cookie = vc.cookie;
const sid = cookie.split('=')[1];
await call('PUT', '/api/me/profile', { nickname: '汉化甲', city: '四川', contact_type: 'qq', contact_value: '1', consent: true }, cookie);
const me = (await call('GET', '/api/me', undefined, cookie)).d;
await admin('POST', '/user', { id: me.id, action: 'approve' });

const { chrome } = await launch("gjs-zh");
const __p = await newPage();
const { sendS, evaluate } = __p;
const rowText = async id => evaluate(`(()=>{const r=document.querySelector('#gjs-styles .gjs-sm-property__${id}');return r?r.textContent.replace(/\\s+/g,' ').trim():''})()`);
const optTexts = async id => evaluate(`[...document.querySelectorAll('#gjs-styles .gjs-sm-property__${id} select option')].map(o=>o.textContent.trim())`);
const optVals = async id => evaluate(`[...document.querySelectorAll('#gjs-styles .gjs-sm-property__${id} select option')].map(o=>o.value)`);
const radioLabs = async id => evaluate(`[...document.querySelectorAll('#gjs-styles .gjs-sm-property__${id} .gjs-radio-item-label')].map(l=>l.textContent.trim())`);

await sendS('Page.enable'); await sendS('Runtime.enable');
await sendS('Network.setCookie', { name: 'sid', value: sid, domain: '127.0.0.1', path: '/' });
await sendS('Page.navigate', { url: BASE + '/#/me/home' }); await sleep(1200);
ok('主页编辑器加载', await waitFor("!!document.querySelector('.gjs-frame')", 20000));
await sleep(1500);
ok('选中组件并打开样式抽屉', await evaluate("(()=>{const ed=window._gjsEditor;if(!ed)return false;const c=ed.getWrapper().components().at(0);ed.select(c);document.querySelector('#drawer-styles').hidden=false;ed.refresh();return true})()"));
await sleep(500);
// 展开所有分区（默认是折叠的，展开后才能看到全部属性行）
await evaluate("(()=>{const sm=window._gjsEditor.StyleManager;sm.getSectors().forEach(s=>s.set('open',true));sm.render();return sm.getSectors().length})()");
ok('样式分区渲染出属性行', await waitFor("document.querySelectorAll('#gjs-styles .gjs-sm-property').length >= 20", 10000));
ok('下拉取值已汉化（显示块级）', await waitFor("document.querySelector('#gjs-styles .gjs-sm-property__display').textContent.includes('块级')"));

console.log('== 标签');
const txt = await evaluate("document.querySelector('#gjs-styles').textContent");
for (const w of ['显示', '浮动', '定位', '上', '右', '左', '下', '字体', '变换']) ok('标签：' + w, txt.includes(w));

console.log('== 取值');
const disp = await optTexts('display');
ok('显示取值中文', JSON.stringify(disp) === JSON.stringify(['块级', '行内', '行内块', '弹性', '无']), JSON.stringify(disp));
ok('显示取值 CSS 值不变', JSON.stringify(await optVals('display')) === JSON.stringify(['block', 'inline', 'inline-block', 'flex', 'none']));
const flt = await radioLabs('float');
ok('浮动：无/左浮动/右浮动', JSON.stringify(flt) === JSON.stringify(['无', '左浮动', '右浮动']), JSON.stringify(flt));
const pos = await radioLabs('position');
ok('定位：静态/相对/绝对/固定', JSON.stringify(pos) === JSON.stringify(['静态', '相对', '绝对', '固定']), JSON.stringify(pos));
const align = await radioLabs('text-align');
ok('对齐：居左/居中/居右/两端对齐', JSON.stringify(align) === JSON.stringify(['居左', '居中', '居右', '两端对齐']), JSON.stringify(align));
const bs = await optTexts('border-style');
ok('边框样式含 实线/虚线/点线', ['实线', '虚线', '点线'].every(x => bs.includes(x)), JSON.stringify(bs));
const fw = await optTexts('font-weight');
ok('字重含 常规/粗体/极细', ['常规', '粗体', '极细'].every(x => fw.includes(x)), JSON.stringify(fw));
const fd = await optTexts('flex-direction');
ok('主轴方向：横向/纵向', JSON.stringify(fd) === JSON.stringify(['横向', '反向横向', '纵向', '反向纵向']), JSON.stringify(fd));
const jc = await optTexts('justify-content');
ok('主轴对齐：起点/两端分布/均匀分布', ['起点对齐', '两端分布', '均匀分布'].every(x => jc.includes(x)), JSON.stringify(jc));
ok('属性行内没有残留英文 left', !(await rowText('float')).includes('left'), await rowText('float'));
ok('宽度输入占位符：自动', await evaluate("document.querySelector('#gjs-styles .gjs-sm-property__width input[type=text]').getAttribute('placeholder') === '自动'"),
  await evaluate("document.querySelector('#gjs-styles .gjs-sm-property__width input[type=text]').getAttribute('placeholder')"));
await shot('gjs-zh.png');

console.log('== 改取值后仍是英文 CSS、中文界面');
// 真实点击是冒泡的原生事件；GrapesJS 用事件委托，合成事件要带 bubbles 才会触发
await evaluate("(()=>{const s=document.querySelector('#gjs-styles .gjs-sm-property__display select');s.value='none';s.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
await waitFor("(window._gjsEditor.getCss()||'').includes('display:none')", 5000);
const cssNow = await evaluate("window._gjsEditor.getCss()");
ok('选择「无」写入 display: none', /display:\s*none/i.test(cssNow), cssNow.slice(0, 160));
ok('取值改动后界面仍是中文', (await evaluate("document.querySelector('#gjs-styles .gjs-sm-property__display').textContent")).includes('无'));
await evaluate("(()=>{const r=document.querySelector('#gjs-styles .gjs-sm-property__position input[value=absolute]');r.click();return true})()");
await sleep(400);
ok('点「绝对」写入 position: absolute', /position:\s*absolute/i.test(await evaluate("window._gjsEditor.getCss()")));
ok('「绝对」标签仍在', (await radioLabs('position')).includes('绝对'));

await shot('gjs-zh-after.png');
await closeAll();
console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

