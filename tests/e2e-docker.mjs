// Docker Compose 全栈端到端验证：SSR 原始 HTML + /api/auth/* (NextAuth/Auth.js) + /backend-api/* (Go)
// 用法：node tests/e2e-docker.mjs
import assert from "node:assert/strict";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log("✓", name);
}

await test("GET / 返回真实 SSR HTML（未执行 JS 前包含服务端渲染内容与标记）", async () => {
  const res = await fetch(`${BASE}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('data-ssr-root="mtf-inlands"'), "missing SSR marker");
  assert.ok(html.includes("群岛名录"), "missing SSR heading");
});

await test("GET /login 只展示 MTF Auth 登录入口", async () => {
  const res = await fetch(`${BASE}/login`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("登录 MTF群岛"));
  assert.ok(html.includes("前往 MTF Auth 登录"));
  assert.ok(!/登录验证码|邮箱验证码|GitHub 登录|Google 登录/.test(html));
  const providers = await (await fetch(`${BASE}/api/auth/providers`)).json();
  assert.deepEqual(Object.keys(providers), ["mtf"]);
  assert.equal(providers.mtf.type, "oidc");
});

await test("GET /backend-api/healthz 与 /readyz 透传 Go 后端健康状态", async () => {
  const h = await fetch(`${BASE}/backend-api/healthz`);
  assert.equal(h.status, 200);
  assert.deepEqual(await h.json(), { status: "ok" });

  const r = await fetch(`${BASE}/backend-api/readyz`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { status: "ok" });
});

await test("GET /backend-api/site/config 返回完整只读配置且 invite_required=false", async () => {
  const r = await fetch(`${BASE}/backend-api/site/config`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.site_name, "MTF群岛");
  assert.equal(j.invite_required, false);
  assert.ok(Array.isArray(j.cities) && j.cities.length > 20);
});

await test("GET /backend-api/profiles/me 缺失 Token 返回 401 结构化 error（AGENT.md 缺 Token 契约）", async () => {
  const r = await fetch(`${BASE}/backend-api/profiles/me`);
  assert.equal(r.status, 401);
  assert.deepEqual(await r.json(), {
    error: {
      message: "Unauthorized",
      type: "authentication_error",
      param: null,
      code: "unauthorized",
    },
  });
});

await test("GET /backend-api/profiles/me 无效 Token 返回 401 结构化 error 对象", async () => {
  const r = await fetch(`${BASE}/backend-api/profiles/me`, {
    headers: { Authorization: "Bearer invalid.jwt.token" },
  });
  assert.equal(r.status, 401);
  const j = await r.json();
  assert.equal(j.status, 401);
  assert.equal(j.error?.code, "invalid_token");
  assert.equal(j.error?.type, null);
  assert.equal(j.error?.param, null);
});

await test("GET /backend-api/profiles/12345 拒绝纯数字 ID 并返回 404 结构化 error", async () => {
  const r = await fetch(`${BASE}/backend-api/profiles/12345`);
  assert.equal(r.status, 404);
  const j = await r.json();
  assert.equal(j.error?.type, "not_found_error");
  assert.equal(j.error?.code, "not_found");
  assert.equal(j.error?.param, null);
  assert.equal(typeof j.error?.message, "string");
});

await test("邮箱验证码与原生邮箱接口已移除", async () => {
  for (const path of ["auth/email/send-code", "auth/email/consume", "native/email/login"]) {
    const r = await fetch(`${BASE}/backend-api/${path}`, { method: "POST" });
    assert.equal(r.status, 404, path);
  }
});

await test("MTF Auth 授权请求使用指定客户端、同源回调与 PKCE", async () => {
  const csrf = await fetch(`${BASE}/api/auth/csrf`);
  assert.equal(csrf.status, 200);
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const { csrfToken } = await csrf.json();
  const signIn = await fetch(`${BASE}/api/auth/signin/mtf?client_id=other&kc_idp_hint=other`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: new URLSearchParams({ csrfToken, callbackUrl: "/account" }),
    redirect: "manual",
  });
  assert.equal(signIn.status, 302);
  const loc = new URL(signIn.headers.get("location"));
  assert.equal(loc.origin, "https://auth.mtf.mom");
  const params = loc.searchParams;
  const dev = process.env.DEV_MODE === "1" || process.env.NODE_ENV === "development";
  assert.equal(params.get("client_id"), dev ? "app_T9DdP4daOW0VbgzDfnQ2" : process.env.MTF_AUTH_CLIENT_ID || "app_JHQwKlsILxN1Y9hnZ6Rf");
  assert.equal(params.get("redirect_uri"), `${BASE}/api/auth/callback/mtf`);
  assert.ok(!params.has("kc_idp_hint") && !params.has("client_secret"));
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.ok(params.has("code_challenge") && params.has("state") && params.has("nonce"));
});

console.log(`全栈端到端验证通过，共 ${passed} 项`);
