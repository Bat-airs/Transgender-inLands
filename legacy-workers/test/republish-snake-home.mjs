import './dev-admin.mjs';
// 把 examples/home-snake.html 以「全页覆盖层」形式发布到测试账户主页，并走一次审核通过。
// 用法：node test/republish-snake-home.mjs
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const EMAIL = process.env.EMAIL || 'test1@example.com';
const IP = '198.51.100.' + (Math.floor(Math.random() * 200) + 1);
let cookie = '';

async function call(method, p, body, opt = {}) {
  const r = await fetch(BASE + p, {
    method,
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': IP,
      ...(cookie && !opt.noCookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && !opt.noCookie) cookie = sc.split(';')[0];
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

const game = fs.readFileSync(path.resolve('examples/home-snake.html'), 'utf8');
const md = `# 你好，我是测试-小鹿

北京 · 做前端的，周末想找人一起逛逛。

## 贪吃蛇 · 沿着页边游走

这条蛇不占正文，只在页面最外圈那一圈爬：没人管它时沿边走、偶尔拐进边框带里找吃的；按方向键能临时接管，停手 3 秒后又自己跑。小游戏跑在沙盒 iframe 里，碰不到本站的 cookie。

\`\`\`html full
${game}
\`\`\`
`;

const rc = await call('POST', '/api/auth/request-code', { email: EMAIL }, { noCookie: true });
if (!rc.data || !rc.data.devCode) { console.error('拿不到验证码', rc.status, JSON.stringify(rc.data)); process.exit(1); }
const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(EMAIL).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email: EMAIL, code: rc.data.devCode });
if (vc.status !== 200) { console.error('登录失败', vc.status, JSON.stringify(vc.data)); process.exit(1); }
const me = await call('GET', '/api/me');
if (!me.data || !me.data.id) { console.error('拿不到用户', JSON.stringify(me.data)); process.exit(1); }

const sv = await call('PUT', '/api/me/home', { md });
console.log('保存：', sv.status, JSON.stringify(sv.data));
if (sv.status !== 200) process.exit(1);

const rev = await call('POST', '/admin/api/homes/review', { user_id: me.data.id, approve: true }, { noCookie: true });
console.log('审核：', rev.status, JSON.stringify(rev.data));

const pub = await call('GET', `/api/u/${me.data.id}/home`, null, { noCookie: true });
const h = pub.data && pub.data.home;
console.log('公开页状态：', pub.status, h ? h.status : 'null', '含 full 块：', !!(h && h.md.includes('```html full')));
console.log('URL：' + BASE + '/#/u/' + me.data.id);

