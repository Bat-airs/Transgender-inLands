// 邮箱验证码登录端到端验证（真实 HTTP + Mailpit 收信），在 Docker Compose 全栈起来后运行：
//   node tests/email-auth-flow.mjs
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");

let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log("✓", name);
}

function cookieHeader(setCookies) {
  return (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");
}

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  assert.equal(res.status, 200, "csrf status");
  const cookies = res.headers.getSetCookie?.() ?? [];
  const body = await res.json();
  assert.ok(body.csrfToken, "csrf token");
  return { token: body.csrfToken, cookie: cookieHeader(cookies) };
}

async function sendCode(email) {
  const res = await fetch(`${BASE}/backend-api/auth/email/send-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function waitForCode(email, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const listRes = await fetch(`${MAILPIT}/api/v1/messages?limit=30`);
    assert.equal(listRes.status, 200, "mailpit list status");
    const list = await listRes.json();
    const hit = (list.messages ?? []).find((m) =>
      (m.To ?? []).some(
        (t) => String(t.Address ?? "").toLowerCase() === email.toLowerCase(),
      ),
    );
    if (hit) {
      const detailRes = await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`);
      const detail = await detailRes.json();
      const text = `${detail.Subject ?? ""}\n${detail.Text ?? ""}`;
      const match = text.match(/(?<!\d)(\d{6})(?!\d)/);
      if (match) return match[1];
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`mailpit 未收到发往 ${email} 的验证码邮件`);
}

async function signIn(email, code, callbackUrl = "/account") {
  const { token, cookie } = await getCsrf();
  const form = new URLSearchParams({
    csrfToken: token,
    callbackUrl: `${BASE}${callbackUrl}`,
    email,
    code,
  });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie,
    },
    body: form.toString(),
  });
  return {
    status: res.status,
    location: res.headers.get("location") ?? "",
    cookie: cookieHeader(res.headers.getSetCookie?.() ?? []),
  };
}

async function getSession(cookie) {
  const res = await fetch(`${BASE}/api/auth/session`, {
    headers: cookie ? { Cookie: cookie } : {},
  });
  assert.equal(res.status, 200, "session status");
  return res.json();
}

const unique = Date.now().toString(36);
const flowUser = `flow_${unique}@inlands.local`;

await test("发码接口返回 sent=true 与 60 秒重发间隔", async () => {
  const r = await sendCode(flowUser);
  assert.equal(r.status, 200);
  assert.equal(r.body?.sent, true);
  assert.equal(r.body?.retry_after_ms, 60_000);
});

await test("同邮箱 60 秒内第二次发码被 429 拦截（code_rate_limited）", async () => {
  const r = await sendCode(flowUser);
  assert.equal(r.status, 429);
  assert.equal(r.body?.error?.code, "code_rate_limited");
  assert.ok((r.body?.retry_after_ms ?? 0) > 0);
});

await test("Mailpit 能收到验证码邮件并从正文提取 6 位码", async () => {
  const code = await waitForCode(flowUser);
  assert.match(code, /^[0-9]{6}$/);
});

await test("验证码登录成功：302 到 /account 并下发会话 Cookie", async () => {
  const code = await waitForCode(flowUser);
  const r = await signIn(flowUser, code);
  assert.equal(r.status, 302);
  assert.ok(r.location.includes("/account"), `location=${r.location}`);
  assert.ok(!r.location.includes("error="), `location=${r.location}`);
  assert.ok(r.cookie.includes("authjs.session-token"), `cookie=${r.cookie}`);
});

await test("登录后 /api/auth/session 返回 user_id / session_id / accessToken", async () => {
  const code = await waitForCode(flowUser);
  // 上一条已经消费了码；这里重新发码（等过 60 秒限流）不现实，改为复用已登录会话不可行，
  // 因此本项与上一项合并验证：重新走一次完整登录（换新邮箱）。
  const user = `flow2_${unique}@inlands.local`;
  const sent = await sendCode(user);
  assert.equal(sent.status, 200);
  const freshCode = await waitForCode(user);
  const r = await signIn(user, freshCode);
  assert.equal(r.status, 302);
  const s = await getSession(r.cookie);
  assert.match(String(s?.user?.user_id ?? ""), /^user_[0-9A-Za-z]{16,32}$/);
  assert.match(String(s?.session_id ?? ""), /^sess_[0-9A-Za-z]{16,32}$/);
  assert.equal(typeof s?.accessToken, "string");
  assert.ok(s.accessToken.length > 20);
  assert.equal(s?.user?.email, user);
  assert.equal(s?.gate_passed, false, "新用户应仍处于准入答题待完成状态");
});

await test("登录后的浏览器会话能 200 访问 /account", async () => {
  const user = `flow3_${unique}@inlands.local`;
  await sendCode(user);
  const code = await waitForCode(user);
  const r = await signIn(user, code);
  assert.equal(r.status, 302);
  const page = await fetch(`${BASE}/account`, { headers: { Cookie: r.cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.length > 0);
});

await test("错误验证码 5 次后码作废，正确码也无法再登录", async () => {
  const user = `flowbad_${unique}@inlands.local`;
  await sendCode(user);
  const realCode = await waitForCode(user);
  const wrong = realCode === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) {
    const r = await signIn(user, wrong);
    assert.equal(r.status, 302);
    assert.ok(
      r.location.includes("error=CredentialsSignin"),
      `第 ${i + 1} 次错误码应被拒：${r.location}`,
    );
  }
  const after = await signIn(user, realCode);
  assert.equal(after.status, 302);
  assert.ok(
    after.location.includes("error=CredentialsSignin"),
    `码应已作废：${after.location}`,
  );
});

await test("BOOTSTRAP_ADMIN_EMAIL 登录后 is_admin=true 且能访问管理后台接口", async () => {
  const adminEmail = (process.env.BOOTSTRAP_ADMIN_EMAIL || "admin@inlands.local")
    .trim()
    .toLowerCase();
  const sent = await sendCode(adminEmail);
  // 同一邮箱可能已被前面的手动测试发过码，命中限流则视为已发，继续等信即可。
  assert.ok([200, 429].includes(sent.status), `send status=${sent.status}`);
  const code = await waitForCode(adminEmail);
  const r = await signIn(adminEmail, code);
  assert.equal(r.status, 302);
  assert.ok(!r.location.includes("error="), `location=${r.location}`);
  const s = await getSession(r.cookie);
  assert.equal(s?.is_admin, true, "bootstrap 用户应为管理员");
  const res = await fetch(`${BASE}/backend-api/admin/overview`, {
    headers: { Authorization: `Bearer ${s.accessToken}` },
  });
  assert.equal(res.status, 200, "admin overview 应 200");
});

console.log(`\n邮箱验证码登录端到端验证通过：${passed} 项`);
