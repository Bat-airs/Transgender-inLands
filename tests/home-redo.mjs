// 个人主页重做验证：登录 → 上传图片 → 保存含沙盒 HTML 的 Markdown → 公开页 SSR 渲染
// 用法：node tests/home-redo.mjs
import { mtfSession } from "./mtf-session.mjs";
import assert from "node:assert/strict";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log("✓", name);
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const { cookie, token: accessToken } = await mtfSession(BASE);
const authHeaders = { Authorization: `Bearer ${accessToken}` };

const meRes = await fetch(`${BASE}/backend-api/profiles/me`, { headers: authHeaders });
assert.equal(meRes.status, 200, "profiles/me");
const me = await meRes.json();
const userId = me.user_id;
const originalMd = me.home_md ?? "";

let uploadedUrl = "";
try {
  await test("上传图片返回 /backend-api/files/<id> 地址", async () => {
    const form = new FormData();
    form.append("file", new Blob([PNG_1X1], { type: "image/png" }), "home-pixel.png");
    const res = await fetch(`${BASE}/backend-api/files`, {
      method: "POST",
      headers: authHeaders,
      body: form,
    });
    assert.equal(res.status, 201, `upload ${res.status}`);
    const body = await res.json();
    assert.match(body.url, /^\/backend-api\/files\/file_[0-9A-Za-z]+$/);
    uploadedUrl = body.url;
  });

  const testMd = [
    "# 主页重做验证",
    "",
    "这是 Markdown 段落，下面是一张上传的图片：",
    "",
    `![](${uploadedUrl})`,
    "",
    "```html 300",
    '<h2 style="color:#c2185b">沙盒标题</h2>',
    '<p>这一段由 iframe 里的 HTML 渲染。</p>',
    '<script>document.body.dataset.sandboxRan = "yes";</script>',
    "```",
    "",
    "结尾段落。",
  ].join("\n");

  await test("PUT profiles/me/home 保存 Markdown 成功", async () => {
    const res = await fetch(`${BASE}/backend-api/profiles/me/home`, {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ md: testMd }),
    });
    assert.equal(res.status, 200, `save ${res.status}`);
  });

  await test("公开页 SSR 返回沙盒 iframe 与图片地址", async () => {
    const res = await fetch(`${BASE}/u/${userId}`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("主页重做验证"), "missing md heading");
    assert.ok(html.includes(uploadedUrl), "missing uploaded image");
    assert.ok(
      html.includes('sandbox="allow-scripts allow-popups allow-forms"'),
      "missing sandbox iframe",
    );
    assert.ok(html.includes("沙盒标题"), "missing sandbox html content");
    assert.ok(html.includes("请勿在此页面输入账号或密码"), "missing visitor warning");
  });

  await test("编辑页 /me/home 登录后可打开并带出当前内容", async () => {
    const res = await fetch(`${BASE}/me/home`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("我的个人主页"), "missing editor heading");
    assert.ok(html.includes("上传图片"), "missing upload button");
    assert.ok(html.includes("主页重做验证"), "editor should preload current markdown");
  });

  await test("本人公开页显示「编辑主页」入口", async () => {
    const res = await fetch(`${BASE}/u/${userId}`, { headers: { Cookie: cookie } });
    const html = await res.text();
    assert.ok(html.includes("编辑主页"), "missing edit-home entry");
    assert.ok(html.includes("编辑资料"), "missing edit-profile entry");
  });

  await test("编辑页匿名访问重定向到登录", async () => {
    const res = await fetch(`${BASE}/me/home`, { redirect: "manual" });
    assert.equal(res.status, 302);
    assert.ok((res.headers.get("location") ?? "").includes("/login"));
  });
} finally {
  // 恢复原主页内容，避免测试污染
  await fetch(`${BASE}/backend-api/profiles/me/home`, {
    method: "PUT",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ md: originalMd }),
  }).catch(() => {});
}

console.log(`\n${passed} 项通过`);
