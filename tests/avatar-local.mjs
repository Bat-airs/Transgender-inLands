// 本站头像端到端验证（真实 HTTP）：上传图片 → PATCH 头像 → session / 公开资料同步 → 非法来源拒绝 → 移除
// 用法：node tests/avatar-local.mjs
import { mtfSession } from "./mtf-session.mjs";
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");

// 1x1 透明 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("✓", name);
}

async function backend(path, { method = "GET", body, token } = {}) {
  const res = await fetch(`${BASE}/backend-api/${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

// ---------- 流程 ----------
const { cookie } = await mtfSession(BASE);
let session;
await test("/api/auth/session 返回 accessToken", async () => {
  const res = await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  session = await res.json();
  assert.equal(typeof session.accessToken, "string");
  assert.ok(session.user?.user_id);
});

const token = session.accessToken;
const userId = session.user.user_id;
let originalAvatar = null;

await test("读取原始头像（用于收尾恢复）", async () => {
  const r = await backend("profiles/me", { token });
  assert.equal(r.status, 200);
  originalAvatar = r.json?.idp_profile?.avatar ?? null;
});

await test("非法头像来源被拒绝：javascript: / data: / http:", async () => {
  for (const bad of ["javascript:alert(1)", "data:image/png;base64,AAAA", "http://example.com/a.png"]) {
    const r = await backend("profiles/me", { method: "PATCH", body: { avatar: bad }, token });
    assert.equal(r.status, 422, `${bad} 应被拒绝，实际 ${r.status}`);
    assert.equal(r.json?.error?.param, "avatar");
    assert.equal(r.json?.error?.code, "invalid_url");
  }
});

let uploadedUrl = null;
await test("上传 PNG 到 /backend-api/files 返回本站文件地址", async () => {
  const form = new FormData();
  form.append("file", new Blob([PNG], { type: "image/png" }), "avatar.png");
  const res = await fetch(`${BASE}/backend-api/files`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const json = await res.json().catch(() => null);
  assert.equal(res.status, 201, `upload ${res.status} ${JSON.stringify(json)}`);
  assert.match(json?.url ?? "", /^\/backend-api\/files\/file_/);
  assert.equal(json.kind, "post_image");
  uploadedUrl = json.url;
});

let versionBefore = 0;
await test("PATCH /profiles/me 设置头像，profile_version 递增", async () => {
  const before = await backend("profiles/me", { token });
  versionBefore = before.json.idp_profile.profile_version;
  const r = await backend("profiles/me", {
    method: "PATCH",
    body: { avatar: uploadedUrl },
    token,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.idp_profile.avatar, uploadedUrl);
  assert.ok(r.json.idp_profile.profile_version > versionBefore);
});

await test("GET /profiles/me 返回新头像", async () => {
  const r = await backend("profiles/me", { token });
  assert.equal(r.status, 200);
  assert.equal(r.json.idp_profile.avatar, uploadedUrl);
});

await test("/api/auth/session 的 user.avatar 已同步", async () => {
  const res = await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } });
  const json = await res.json();
  assert.equal(json.user?.avatar, uploadedUrl);
});

await test("本人访问主页 /u/:id 能看到新头像", async () => {
  // 注：本站隐藏/未审核账号对匿名访客 404，属于账号可见性问题，不是头像问题；
  // 这里用本人会话验证头像确实渲染在主页上。
  const res = await fetch(`${BASE}/u/${userId}`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200, `profile page ${res.status}`);
  const html = await res.text();
  assert.ok(html.includes(uploadedUrl), "主页 HTML 中缺少新头像地址");
});

await test("账号页同时提供头像修改与 MTF Auth 资料同步", async () => {
  const res = await fetch(`${BASE}/account`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("修改头像"), "页面缺少“修改头像”按钮");
  assert.ok(!html.includes("本站头像可修改"), "页面仍有头像提示 chip");
  assert.ok(html.includes("从 MTF Auth 同步"));
  assert.ok(html.includes("MTF Auth 修改"));
});

await test("PATCH avatar='' 移除头像，session 同步清空", async () => {
  const r = await backend("profiles/me", { method: "PATCH", body: { avatar: "" }, token });
  assert.equal(r.status, 200);
  assert.equal(r.json.idp_profile.avatar, null);
  const res = await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } });
  const json = await res.json();
  assert.equal(json.user?.avatar, null);
});

await test("恢复原始头像", async () => {
  const r = await backend("profiles/me", {
    method: "PATCH",
    body: { avatar: originalAvatar ?? "" },
    token,
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.idp_profile.avatar, originalAvatar);
});

console.log(`\n全部通过：${passed} 项`);
