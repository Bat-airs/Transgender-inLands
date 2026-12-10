// 动效层冒烟（真 Chrome）：路由入场、卡片自上而下逐个出现、悬停上浮、按钮按压、输入聚焦环、对话框缩放淡入、减少动效降级
// 用法：node test/motion-ui.mjs（需本地 8787 的 wrangler dev）
import fs from 'node:fs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';
import path from 'node:path';
import { mint, mintAdmin, dropAdmin } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

const me = mint('test1@example.com');
const adm = mintAdmin('motionadmin', 'motionpass123');

/* ---------- Chrome ---------- */
const { chrome, errors } = await launch("motion-ui");
const __p = await newPage();
const { ev } = __p;
const send = __p.s;
const go = async h => { await send('Page.navigate', { url: BASE + '/' + h }); await sleep(2300); };
const shot = async name => {
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
};
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', clickCount: 0 });
// 滚到视口中间再取中心点，避免元素在折叠线下时鼠标落空
const centerAfterScroll = sel => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return null;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);

/* ---------- 1. 游客登录页：按钮过渡 + 悬停上浮、输入框聚焦环 ---------- */
await go('#/login');
const btnT = await ev("(()=>{const b=document.querySelector('#b1');const s=getComputedStyle(b);return {prop:s.transitionProperty,dur:s.transitionDuration}})()");
ok('按钮有过渡（含 transform、时长非 0）', /transform/.test(btnT.prop) && btnT.dur !== '0s', JSON.stringify(btnT));
const b = await centerAfterScroll('#b1');
await mouse('mouseMoved', b.x, b.y);
await sleep(300);
ok('按钮悬停上浮 1px', /matrix\(1, 0, 0, 1, 0, -1\)/.test(await ev("getComputedStyle(document.querySelector('#b1')).transform")),
  await ev("getComputedStyle(document.querySelector('#b1')).transform"));
await mouse('mouseMoved', 5, 5);
ok('邮箱输入框存在', await ev("!!document.querySelector('#email')"));
await ev("document.querySelector('#email').focus()");
await sleep(260);
const focusS = await ev("(()=>{const s=getComputedStyle(document.querySelector('#email'));return {shadow:s.boxShadow,border:s.borderColor}})()");
ok('邮箱输入框聚焦后出现 3px 光晕', /rgba?\(/.test(focusS.shadow) && focusS.shadow !== 'none', JSON.stringify(focusS));

/* ---------- 2. 登录后进二次元页：整页入场 + 卡片自上而下一个个出现 ---------- */
await send('Network.setCookie', { name: 'sid', value: me.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });
await send('Page.reload', { ignoreCache: true });
await sleep(2300);
await go('#/anime');
ok('切页后 #app 带 .view-in', await ev("document.querySelector('#app').classList.contains('view-in')"));
const blockAnim = await ev(`(()=>{const cs=[...document.querySelectorAll('#app > *')];const s0=getComputedStyle(cs[0]),s2=getComputedStyle(cs[2]||cs[0]);
  return {n:cs.length,name:s0.animationName,dur:s0.animationDuration,d0:s0.animationDelay,d2:s2.animationDelay,i2:(cs[2]||{}).style?.getPropertyValue('--i')}})()`);
ok('页面块逐个入场（card-in 340ms）', blockAnim.name === 'card-in' && blockAnim.dur === '0.34s', JSON.stringify(blockAnim));
ok('第二个块比第一个晚 140ms（自上而下）', blockAnim.n >= 3 && blockAnim.d0 === '0s' && blockAnim.d2 === '0.14s', JSON.stringify(blockAnim));
ok('列表容器本身不整体入场（交给卡片逐张）', (await ev("getComputedStyle(document.querySelector('.anime-grid')).animationName")) === 'none');
const cardAnim = await ev(`(()=>{const cs=[...document.querySelectorAll('.anime-card')];
  const s0=getComputedStyle(cs[0]), s2=getComputedStyle(cs[2]), s4=getComputedStyle(cs[4]||cs[0]);
  return {n:cs.length,name:s0.animationName,dur:s0.animationDuration,
    i0:cs[0].style.getPropertyValue('--i'),i2:cs[2].style.getPropertyValue('--i'),
    d0:s0.animationDelay,d2:s2.animationDelay,d4:s4.animationDelay}})()`);
ok('角色卡有 card-in 入场动画（420ms）', cardAnim.name === 'card-in' && cardAnim.dur === '0.42s', JSON.stringify(cardAnim));
ok('卡片按顺序编号 --i = 0/1/2', cardAnim.i0 === '0' && cardAnim.i2 === '2', JSON.stringify(cardAnim));
ok('延迟逐张递增 80ms：0s → 0.16s → 0.32s', cardAnim.d0 === '0s' && cardAnim.d2 === '0.16s' && cardAnim.d4 === '0.32s', JSON.stringify(cardAnim));

/* 真实时序：点筛选重渲染，130ms 时第一张已经淡入、第六张还没开始 */
await ev("document.querySelector('#anime-chips .chip').click()");
await sleep(130);
const seqNow = await ev(`(()=>{const cs=[...document.querySelectorAll('.anime-card')];
  return {n:cs.length,o0:parseFloat(getComputedStyle(cs[0]).opacity),
    o5:cs[5]?parseFloat(getComputedStyle(cs[5]).opacity):null,d5:cs[5]?getComputedStyle(cs[5]).animationDelay:null}})()`);
ok('重渲染后第一张已开始淡入、第六张仍在等待（自上而下逐个）',
  seqNow.n >= 6 && seqNow.o0 > 0.05 && seqNow.o5 === 0 && parseFloat(seqNow.d5) > 0, JSON.stringify(seqNow));
await sleep(700);
ok('等一会儿后六张都完全显示',
  await ev("[...document.querySelectorAll('.anime-card')].slice(0,6).every(c=>parseFloat(getComputedStyle(c).opacity)===1)"));

/* ---------- 3. 用户主页：块也自上而下逐个入场 ---------- */
await go('#/u/' + me.uid);
const up = await ev(`(()=>{const hero=document.querySelector('.pub-hero');if(!hero)return null;
  const cs=[...document.querySelectorAll('#app > *')];
  const s=getComputedStyle(hero);
  const later=cs[cs.length-1];
  return {name:s.animationName,dur:s.animationDuration,heroDelay:s.animationDelay,laterDelay:getComputedStyle(later).animationDelay,n:cs.length,
    i0:cs[0].style.getPropertyValue('--i'),iLast:later.style.getPropertyValue('--i')}})()`);
ok('用户主页 .pub-hero 有入场动画', up && up.name === 'card-in', JSON.stringify(up));
ok('用户主页后面的块延迟更大（自上而下）', up && up.n >= 4 && parseFloat(up.laterDelay) > parseFloat(up.heroDelay), JSON.stringify(up));

/* 我的资料编辑页：.pf-card 也一块块来 */
await go('#/me/edit');
const pf = await ev(`(()=>{const cs=[...document.querySelectorAll('.pf-form > .pf-card')];if(cs.length<3)return null;
  return {n:cs.length,name:getComputedStyle(cs[0]).animationName,d0:getComputedStyle(cs[0]).animationDelay,
    d2:getComputedStyle(cs[2]).animationDelay,i2:cs[2].style.getPropertyValue('--i')}})()`);
ok('资料编辑页 .pf-card 逐块入场（0s → 0.16s）', pf && pf.name === 'card-in' && pf.d0 === '0s' && pf.d2 === '0.16s', JSON.stringify(pf));

/* ---------- 4. 卡片悬停上浮（真鼠标） ---------- */
await go('#/anime');
const c = await centerAfterScroll('.anime-card');
await mouse('mouseMoved', c.x, c.y);
await sleep(320);
const hovered = await ev("getComputedStyle(document.querySelector('.anime-card')).transform");
ok('角色卡悬停上浮 2px', /matrix\(1, 0, 0, 1, 0, -2\)/.test(hovered), hovered);
await shot('motion-card-hover.png');
await mouse('mouseMoved', 5, 5);
await sleep(320);
ok('移开鼠标后回到原位', (await ev("getComputedStyle(document.querySelector('.anime-card')).transform")) === 'none');

/* ---------- 4. 对话框：缩放淡入 ---------- */
await ev("window.__p = siteConfirm('动效测试'); 'ok'");
await sleep(80);
const mid = await ev("(()=>{const d=document.querySelector('#site-dlg');return d?{open:d.open,op:parseFloat(getComputedStyle(d).opacity)}:null})()");
await sleep(400);
const done = await ev("(()=>{const d=document.querySelector('#site-dlg');return {op:parseFloat(getComputedStyle(d).opacity),tr:getComputedStyle(d).transform}})()");
ok('对话框打开时透明度在过渡中间', mid && mid.open && mid.op > 0 && mid.op < 1, JSON.stringify(mid));
ok('对话框过渡结束完全不透明', done.op === 1, JSON.stringify(done));
await shot('motion-dialog.png');
await ev("document.querySelector('#site-dlg [data-ok]').click()");

/* ---------- 5. 减少动效：动画时长降到 0.01ms ---------- */
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await go('#/anime');
const rm = await ev("(()=>{const a=document.querySelector('.anime-card');const s=getComputedStyle(a);return {an:s.animationDuration,tr:s.transitionDuration}})()");
ok('减少动效时动画被降到近 0', parseFloat(rm.an) < 0.01, JSON.stringify(rm));
await send('Emulation.setEmulatedMedia', { features: [] });

/* ---------- 6. 后台：切页动画 + 统计卡逐个出现 ---------- */
await send('Network.setCookie', { name: 'asid', value: adm.cookie.split('=')[1], domain: '127.0.0.1', path: '/' });
await go('admin#overview');
ok('后台切页后 #app 带 .view-in', await waitFor("document.querySelector('#app')?.classList.contains('view-in')"));
const aAnim = await ev("(()=>{const cs=[...document.querySelectorAll('#app > *')];const s=getComputedStyle(cs[0]);return {n:s.animationName,d:s.animationDuration}})()");
ok('后台页面块逐个入场（card-in 340ms）', aAnim.n === 'card-in' && aAnim.d === '0.34s', JSON.stringify(aAnim));
const statStagger = await ev(`(()=>{const cs=[...document.querySelectorAll('.stat')];
  return {n:cs.length,i0:cs[0].style.getPropertyValue('--i'),i3:cs[3].style.getPropertyValue('--i'),
    d0:getComputedStyle(cs[0]).animationDelay,d3:getComputedStyle(cs[3]).animationDelay}})()`);
ok('后台统计卡逐个出现（延迟 0s → 0.24s）', statStagger.i0 === '0' && statStagger.i3 === '3' && statStagger.d0 === '0s' && statStagger.d3 === '0.24s', JSON.stringify(statStagger));
ok('后台统计卡有悬停过渡', /transform/.test(await ev("getComputedStyle(document.querySelector('.stat')).transitionProperty")));
ok('后台链接有颜色过渡', /background-color/.test(await ev("getComputedStyle(document.querySelector('#tabs a.nlink')).transitionProperty")));

/* 后台「用户」页：表格行自上而下逐行淡入 */
await go('admin#users');
await waitFor("document.querySelectorAll('.utable tbody tr').length > 2");
const rowsAnim = await ev(`(()=>{const rs=[...document.querySelectorAll('.utable tbody tr')];if(rs.length<3)return null;
  const s0=getComputedStyle(rs[0]),s2=getComputedStyle(rs[2]);
  return {n:rs.length,name:s0.animationName,dur:s0.animationDuration,d0:s0.animationDelay,d2:s2.animationDelay,i2:rs[2].style.getPropertyValue('--i')}})()`);
ok('后台用户表格行逐行淡入（0s → 0.12s）', rowsAnim && rowsAnim.name === 'card-in' && rowsAnim.dur === '0.3s' && rowsAnim.d0 === '0s' && rowsAnim.d2 === '0.12s', JSON.stringify(rowsAnim));
ok('后台表格本身不整体入場', (await ev("getComputedStyle(document.querySelector('.utable')).animationName")) === 'none');

ok('页面没有 JS 报错', errors.length === 0, errors.slice(0, 5).join(' | '));

dropAdmin('motionadmin');
await closeAll();
console.log(`\n${pass} passed, ${fail} failed`);
console.log('截图: motion-card-hover.png, motion-dialog.png');
process.exit(fail ? 1 : 0);
