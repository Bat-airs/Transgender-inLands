// 后台独立登录页 + 账号页 UI 测试（真 Chrome headless + CDP）。
// 用法：node test/admin-login-ui.mjs（需先 npm run dev 在 8787，DEV_MODE=1）
// 会临时创建 uitest 管理员，跑完清理；如果库里已经有你自己的管理员，不会动它。
import { rows, mintAdmin, dropAdmin } from './im-session.mjs';
import { launch, newPage, waitFor, closeAll } from './_browser.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const PASS1 = 'uitest-pass-123';
const PASS2 = 'uitest-pass-456';
let okN = 0, badN = 0;
const ok = (name, cond, extra = '') => { if (cond) { okN++; console.log('  ok  ' + name); } else { badN++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const hadAdmin = Number(rows('SELECT COUNT(*) n FROM admins')[0]?.n || 0) > 0;
dropAdmin('uitest');

const { chrome, errors } = await launch("admin-login-ui");
const __p = await newPage();
const { sendS, evaluate } = __p;
const type = (sel, val) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(val)}; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
const click = sel => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const go = async url => { await sendS('Page.navigate', { url }); await sleep(400); };

await sendS('Page.enable'); await sendS('Runtime.enable'); await sendS('Network.enable');

console.log('== 未登录访问后台');
await go(BASE + '/admin#settings');
ok('后台页面跳到登录页', await waitFor("location.pathname === '/admin/login'", 10000), await evaluate('location.href'));
ok('登录页有表单', await waitFor("!!document.getElementById('u') && !!document.getElementById('p')"));

if (!hadAdmin) {
  console.log('== 第一次初始化');
  ok('显示创建管理员表单', await waitFor("document.querySelector('.login-card h1')?.textContent.includes('创建管理员账号')", 6000),
    await evaluate("document.querySelector('.login-card h1')?.textContent || ''"));
  await type('#u', 'uitest');
  await type('#p', PASS1);
  await type('#p2', PASS1);
  await click('#f button');
  ok('创建后进入后台', await waitFor("location.pathname === '/admin' && document.querySelectorAll('.stat').length >= 8", 12000));
  ok('顶栏显示当前管理员', await waitFor("document.getElementById('who')?.textContent.includes('uitest')"),
    await evaluate("document.getElementById('who')?.textContent || ''"));
  await click('#logout');
  ok('退出回到登录页', await waitFor("location.pathname === '/admin/login'", 8000));
} else {
  console.log('== 库里已有管理员，跳过初始化表单（用测试账号验证登录）');
  const { cookie } = mintAdmin('uitest', PASS1);
  await sendS('Network.setCookie', { name: 'asid', value: cookie.slice('asid='.length), url: BASE, httpOnly: true, secure: false, sameSite: 'Strict' });
  await go(BASE + '/admin#overview');
  ok('会话直接进后台', await waitFor("document.querySelectorAll('.stat').length >= 8", 10000));
  await click('#logout');
  ok('退出回到登录页', await waitFor("location.pathname === '/admin/login'", 8000));
}

console.log('== 密码登录');
await go(BASE + '/admin/login');
ok('登录表单（非初始化）', await waitFor("document.querySelector('.login-card h1')?.textContent.trim() === '管理后台'", 8000),
  await evaluate("document.querySelector('.login-card h1')?.textContent || ''"));
await type('#u', 'uitest');
await type('#p', 'wrong-password-9');
await click('#f button');
ok('错密码显示错误', await waitFor("document.getElementById('e')?.textContent.includes('不对')", 6000),
  await evaluate("document.getElementById('e')?.textContent || ''"));
await type('#p', PASS1);
await click('#f button');
ok('正确密码进入后台', await waitFor("location.pathname === '/admin' && document.querySelectorAll('.stat').length >= 8", 10000));
ok('顶栏显示管理员并退出按钮', await waitFor("document.getElementById('who')?.textContent.includes('uitest') && !!document.getElementById('logout')"));

console.log('== 账号页');
await click("a[href='#account']");
ok('账号页打开', await waitFor("location.hash === '#account' && document.querySelector('#app h1')?.textContent === '账号'", 8000));
ok('显示管理员列表', await waitFor("document.querySelector('.utable tbody')?.textContent.includes('uitest')"));
ok('显示添加管理员表单', await waitFor("!!document.getElementById('af') && !!document.getElementById('pf')"));
ok('自己那行没有删除按钮', await waitFor("[...document.querySelectorAll('.utable tbody tr')].some(tr => tr.textContent.includes('uitest') && !tr.querySelector('[data-adel]'))"));

await type('#po', PASS1);
await type('#pn', PASS2);
await type('#pn2', PASS2);
await click('#pf button');
ok('改密成功提示', await waitFor("document.querySelector('.callout.good')?.textContent.includes('密码已改')", 8000),
  await evaluate("document.querySelector('.callout.good')?.textContent || ''"));

console.log('== 改密后重新登录');
await click('#logout');
await waitFor("location.pathname === '/admin/login'", 8000);
await go(BASE + '/admin/login');
await type('#u', 'uitest');
await type('#p', PASS1);
await click('#f button');
ok('旧密码登录被拒', await waitFor("document.getElementById('e')?.textContent.includes('不对')", 6000),
  await evaluate("document.getElementById('e')?.textContent || ''"));
await type('#p', PASS2);
await click('#f button');
ok('新密码登录成功', await waitFor("location.pathname === '/admin' && document.querySelectorAll('.stat').length >= 8", 10000));

console.log('== 只有登录页能免登录');
const unauth = await evaluate(`fetch('/admin/api/overview').then(async r => r.status)`);
ok('已登录时接口正常', unauth === 200, String(unauth));
await click('#logout');
await waitFor("location.pathname === '/admin/login'", 8000);
const denied = await evaluate(`fetch('/admin/api/overview').then(async r => r.status)`);
ok('退出后接口 401', denied === 401, String(denied));
await go(BASE + '/admin');
ok('退出后页面回登录页', await waitFor("location.pathname === '/admin/login'", 8000));

ok('无 JS 报错', errors.length === 0, errors.join(' | ').slice(0, 300));

dropAdmin('uitest');
console.log(`\n== ${okN} passed, ${badN} failed`);
await closeAll();
process.exit(badN ? 1 : 0);
