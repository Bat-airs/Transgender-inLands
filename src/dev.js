// 本地开发收件箱：列出最近的验证码。
// 只在 DEV_MODE=1 时存在；wrangler.toml 里写 0，线上直接 404。

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// now() 是秒级时间戳，显示前换成北京时间。
const fmt = (sec) => {
  const d = new Date(sec * 1000 + 8 * 3600e3);
  return d.toISOString().slice(0, 19).replace('T', ' ');
};

export async function devCodes(req, env) {
  if (env.DEV_MODE !== '1') return new Response('Not Found', { status: 404 });

  const { results } = await env.DB.prepare(
    'SELECT email, code, created_at FROM dev_mail ORDER BY created_at DESC LIMIT 30'
  ).all();

  const rows = (results || []).map(
    (r) => `<tr><td class="t">${esc(fmt(r.created_at))}</td><td>${esc(r.email)}</td><td class="c">${esc(r.code)}</td></tr>`
  ).join('');

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>本地收件箱 · MTF群岛</title>
<style>
  body{margin:0;padding:32px 20px;background:#faf7f2;color:#2b2b2b;
       font:15px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
  main{max-width:640px;margin:0 auto}
  h1{font-size:19px;font-weight:600;margin:0 0 6px}
  p.hint{margin:0 0 22px;color:#8a8075;font-size:13px}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e6dfd4}
  th,td{text-align:left;padding:10px 14px;border-bottom:1px solid #efe9df;font-size:14px}
  th{font-weight:500;color:#8a8075;font-size:12px;letter-spacing:.04em}
  tr:last-child td{border-bottom:0}
  td.t{color:#8a8075;font-variant-numeric:tabular-nums;white-space:nowrap}
  td.c{font-family:ui-monospace,Consolas,monospace;font-size:16px;letter-spacing:.12em;color:#b3355a}
  .empty{padding:28px 14px;text-align:center;color:#a89e93}
  footer{margin-top:18px;color:#a89e93;font-size:12px}
</style></head><body><main>
<h1>本地收件箱</h1>
<p class="hint">这台电脑上收不到真邮件，验证码都落在这里。只在本地开发模式存在，线上没有这个页面。</p>
<table>
<tr><th>时间（北京时间）</th><th>邮箱</th><th>验证码</th></tr>
${rows || '<tr><td class="empty" colspan="3">还没有人请求过验证码</td></tr>'}
</table>
<footer>页面每 5 秒自动刷新 · <a href="/" style="color:#b3355a">回首页</a></footer>
</main>
<script>setTimeout(() => location.reload(), 5000)</script>
</body></html>`;

  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
