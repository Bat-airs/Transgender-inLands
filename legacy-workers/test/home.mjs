import './dev-admin.mjs';
// 主页（Markdown + 图片 + 沙盒脚本块）测试：node test/home.mjs（需本地 8787 的 wrangler dev）
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

async function admin(method, path, body) {
  const r = await fetch(BASE + '/admin/api' + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/home'); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 500));
}

/* ---------- 渲染器（纯字符串，不依赖浏览器） ---------- */
const mdSrc = fs.readFileSync(new URL('../public/md.js', import.meta.url), 'utf8');
(0, eval)(mdSrc);
const renderMd = globalThis.renderMd;

const sample = [
  '# 欢迎', '',
  '**粗** *斜* ~~删~~ `code` [链接](https://example.com) ![行内图](/api/home/img/abc)', '',
  '![独立图](/api/home/img/def)', '',
  '| A | B |', '| --- | ---: |', '| 1 | 2 |', '',
  '- 一', '- 二', '  - 子', '',
  '```html 200', '<button onclick="this.textContent=\'好\'">点</button>', '```', '',
  '```js', 'document.getElementById("app").textContent = "跑";', '```', '',
  '<script>alert(1)</script>',
].join('\n');
const out = renderMd(sample);
ok('标题 / 粗体 / 表格渲染', /<h1>欢迎<\/h1>/.test(out) && /<strong>粗<\/strong>/.test(out) && /<table class="md-table">/.test(out));
ok('嵌套列表渲染', /<ul><li>一<\/li><li>二<ul><li>子<\/li><\/ul><\/li><\/ul>/.test(out));
ok('行内图片用 <img>', /<p>.*<img class="md-img" src="\/api\/home\/img\/abc"/.test(out));
ok('单独一行的图片成块（不套 p 里）',
  out.split('\n').some(l => l.startsWith('<figure class="md-fig">') && l.includes('figcaption>独立图<'))
  && !/<p>[^<]*<p><figure/.test(out));
ok('裸 HTML 被转义', out.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !out.includes('<script>alert(1)</script>'));
ok('html/js 各生成一个沙盒 iframe', (out.match(/<iframe/g) || []).length === 2
  && /sandbox="allow-scripts allow-popups allow-forms"/.test(out) && !/allow-same-origin/.test(out));
ok('js 块有 try/catch', out.includes('try{document.getElementById'));

const bad = renderMd('[点我](javascript:alert(1))');
ok('javascript: 链接被拦掉', !/href="javascript:/i.test(bad) && bad.includes('点我'));

/* ---------- 接口 ---------- */
const orig = await admin('GET', '/home');
ok('GET /api/home 可用', orig.status === 200 && typeof orig.status === 'number' && typeof (await (await fetch(BASE + '/api/home')).json()).md === 'string', JSON.stringify(orig.data));

const testMd = `# 主页测试 ${Date.now()}\n\n这是 **Markdown**。\n\n![小图](/api/home/img/abc)\n`;
const saved = await admin('POST', '/home', { md: testMd });
ok('保存主页', saved.status === 200 && saved.data.md === testMd, JSON.stringify(saved.data).slice(0, 160));
const pub = await (await fetch(BASE + '/api/home')).json();
ok('前台读回一致', pub.md === testMd);

const tooLong = await admin('POST', '/home', { md: 'x'.repeat(100001) });
ok('正文超长 400', tooLong.status === 400);

/* ---------- 图片 ---------- */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const up = await admin('POST', '/home/img', { type: 'image/png', data: PNG });
ok('上传 png', up.status === 200 && /^[a-f0-9]{32}$/.test(up.data.id) && up.data.url === '/api/home/img/' + up.data.id, JSON.stringify(up.data));
if (up.data && up.data.url) {
  const ir = await fetch(BASE + up.data.url);
  const buf = new Uint8Array(await ir.arrayBuffer());
  ok('图片可取回且类型正确', ir.status === 200 && ir.headers.get('content-type') === 'image/png'
    && buf.length === Buffer.from(PNG, 'base64').length && buf[0] === 0x89);
  ok('图片有长缓存头', /immutable/.test(ir.headers.get('cache-control') || ''));
} else { ok('图片可取回且类型正确', false, 'no url'); }

const badType = await admin('POST', '/home/img', { type: 'image/svg+xml', data: PNG });
ok('svg 被拒绝', badType.status === 400);
const badBytes = await admin('POST', '/home/img', { type: 'image/png', data: Buffer.from('not a png').toString('base64') });
ok('假图片被拒绝', badBytes.status === 400);
const big = await admin('POST', '/home/img', { type: 'image/png', data: 'A'.repeat(800000) });
ok('超大图片被拒绝', big.status === 400);

/* ---------- 还原 ---------- */
if (orig.status === 200 && typeof orig.data.md === 'string') await admin('POST', '/home', { md: orig.data.md });
ok('已还原原主页内容', ((await admin('GET', '/home')).data.md || '') === (orig.data.md || ''));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

