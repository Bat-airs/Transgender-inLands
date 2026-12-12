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

await test("GET /login 返回真实 SSR 登录页（含 GitHub / Google 选项且无邀请码）", async () => {
  const res = await fetch(`${BASE}/login`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("登录 MTF群岛"));
  assert.ok(html.includes("GitHub 登录"));
  assert.ok(html.includes("Google 登录"));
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

await test("GET /api/auth/session 与 POST /api/auth/signin/mtf 透传 login_hint 和 kc_idp_hint", async () => {
  const s = await fetch(`${BASE}/api/auth/session`);
  assert.equal(s.status, 200);

  for (const idp of ["github", "google"]) {
    const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
    assert.equal(csrfRes.status, 200);
    const setCookies = csrfRes.headers.getSetCookie?.() ?? [];
    const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
    const { csrfToken } = await csrfRes.json();
    assert.ok(csrfToken);

    const form = new URLSearchParams({
      csrfToken,
      callbackUrl: `${BASE}/account`,
    });
    const signInRes = await fetch(
      `${BASE}/api/auth/signin/mtf?login_hint=alice%40example.com&kc_idp_hint=${idp}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: cookieHeader,
        },
        body: form.toString(),
        redirect: "manual",
      },
    );
    assert.equal(signInRes.status, 302);
    const loc = new URL(signInRes.headers.get("location"));
    assert.equal(
      loc.origin + loc.pathname,
      "https://auth.mtf.mom/realms/prod/api/accounts/authorize",
    );
    assert.equal(loc.searchParams.get("client_id"), "app_JHQwKlsILxN1Y9hnZ6Rf");
    assert.equal(loc.searchParams.get("login_hint"), "alice@example.com");
    assert.equal(loc.searchParams.get("kc_idp_hint"), idp);
    assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
    assert.ok(loc.searchParams.get("nonce"));
  }
});

console.log(`\n全栈 Docker 端到端验证通过：${passed} 项`);
