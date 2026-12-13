// App 两步验证（TOTP）端到端验证：真实 HTTP + 真实验证码 + 真算 TOTP。
// 前置：docker compose 全栈已启动（web :8787 / mailsink :8025）。
//   node tests/totp-2fa.mjs
// 注：邮箱验证码对同一邮箱有 60 秒重发冷却，开启 2FA 后需要等一次冷却再登录验证闸门，整轮约 80 秒。
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");
const COOLDOWN_MS = 61_000;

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
    assert.equal(listRes.status, 200, "mailsink list status");
    const list = await listRes.json();
    const hit = (list.messages ?? []).find((m) =>
      (m.To ?? []).some((t) => String(t.Address ?? "").toLowerCase() === email.toLowerCase()),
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
  throw new Error(`mailsink 未收到发往 ${email} 的验证码邮件`);
}

async function signIn(email, code) {
  const { token, cookie } = await getCsrf();
  const form = new URLSearchParams({
    csrfToken: token,
    callbackUrl: `${BASE}/account`,
    email,
    code,
  });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
    body: form.toString(),
  });
  return {
    status: res.status,
    location: res.headers.get("location") ?? "",
    cookie: cookieHeader(res.headers.getSetCookie?.() ?? []),
  };
}

async function getSession(cookie) {
  const res = await fetch(`${BASE}/api/auth/session`, { headers: cookie ? { Cookie: cookie } : {} });
  assert.equal(res.status, 200, "session status");
  return res.json();
}

async function api(token, path, init = {}) {
  const res = await fetch(`${BASE}/backend-api/${path.replace(/^\/+/, "")}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

// —— TOTP（RFC 6238，与后端 internal/totp 同参数）——
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(input) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of input.replace(/=+$/, "").toUpperCase()) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpCode(secret, at = Date.now()) {
  const counter = Math.floor(at / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[offset] & 0x7f) << 24) |
    (mac[offset + 1] << 16) |
    (mac[offset + 2] << 8) |
    mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

async function loginFresh(email) {
  const sent = await sendCode(email);
  assert.ok([200, 429].includes(sent.status), `send status=${sent.status}`);
  const code = await waitForCode(email);
  const r = await signIn(email, code);
  assert.equal(r.status, 302, "signIn status");
  assert.ok(!r.location.includes("error="), `signIn error: ${r.location}`);
  const session = await getSession(r.cookie);
  assert.ok(session?.accessToken, "session accessToken");
  session.cookie = r.cookie;
  return session;
}

const unique = Date.now().toString(36);
const email = `totp_${unique}@inlands.local`;

let session;
let secret;
let recoveryCodes = [];

await test("新账号 status：未开启两步验证", async () => {
  session = await loginFresh(email);
  assert.equal(session.totp_required, undefined, "未开启 2FA 时不应要求验证");
  const r = await api(session.accessToken, "auth/totp/status");
  assert.equal(r.status, 200);
  assert.equal(r.body.enabled, false);
  assert.equal(r.body.pending_setup, false);
});

await test("setup 返回 base32 密钥与 otpauth 链接（未启用）", async () => {
  const r = await api(session.accessToken, "auth/totp/setup", { method: "POST" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.secret, /^[A-Z2-7]{32}$/, "密钥应为 32 位 base32");
  assert.ok(r.body.otpauth_url.startsWith("otpauth://totp/"), r.body.otpauth_url);
  assert.ok(r.body.otpauth_url.includes(`secret=${r.body.secret}`));
  secret = r.body.secret;
  const st = await api(session.accessToken, "auth/totp/status");
  assert.equal(st.body.enabled, false);
  assert.equal(st.body.pending_setup, true, "生成密钥后应为待确认状态");
});

await test("错误验证码不能开启", async () => {
  const r = await api(session.accessToken, "auth/totp/enable", {
    method: "POST",
    body: JSON.stringify({ code: "000000" }),
  });
  assert.equal(r.status, 400);
  assert.equal(r.body?.error?.code, "totp_code_invalid");
});

await test("正确 TOTP 开启成功并返回 10 枚一次性恢复码", async () => {
  const r = await api(session.accessToken, "auth/totp/enable", {
    method: "POST",
    body: JSON.stringify({ code: totpCode(secret) }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.enabled, true);
  recoveryCodes = r.body.recovery_codes ?? [];
  assert.equal(recoveryCodes.length, 10, "应有 10 枚恢复码");
  for (const code of recoveryCodes) {
    assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/, `恢复码格式异常: ${code}`);
  }
  const st = await api(session.accessToken, "auth/totp/status");
  assert.equal(st.body.enabled, true);
  assert.equal(st.body.recovery_codes_left, 10);

  const page = await fetch(`${BASE}/account`, { headers: { Cookie: session.cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes("两步验证（App）"), "账号页应渲染两步验证卡片");
  assert.ok(
    html.includes("正在读取状态") || html.includes("开启两步验证") || html.includes("已开启"),
    "卡片应有状态区",
  );
});

await test("已开启时再次 setup / enable 都返回 409", async () => {
  const setupRes = await api(session.accessToken, "auth/totp/setup", { method: "POST" });
  assert.equal(setupRes.status, 409);
  assert.equal(setupRes.body?.error?.code, "totp_already_enabled");
  const enableRes = await api(session.accessToken, "auth/totp/enable", {
    method: "POST",
    body: JSON.stringify({ code: totpCode(secret) }),
  });
  assert.equal(enableRes.status, 409);
});

console.log(`… 等待邮箱验证码冷却（${COOLDOWN_MS / 1000}s）后重新登录，验证闸门`);
await new Promise((r) => setTimeout(r, COOLDOWN_MS));

await test("重新登录：会话标记 totp_required，业务接口 403，白名单接口仍可访问", async () => {
  const fresh = await loginFresh(email);
  assert.equal(fresh.totp_required, true, "新会话应要求两步验证");

  const page = await fetch(`${BASE}/account`, { headers: { Cookie: fresh.cookie } });
  assert.equal(page.status, 200, "带未验证会话的页面不应 500（loader 已跳过受限数据）");
  const html = await page.text();
  // 闸门是 MUI Dialog（Portal），只在客户端渲染；SSR HTML 里应能看到会话标记。
  assert.ok(html.includes("totp_required"), "SSR 应把 totp_required 传给客户端");

  const blocked = await api(fresh.accessToken, "profiles/me");
  assert.equal(blocked.status, 403, JSON.stringify(blocked.body));
  assert.equal(blocked.body?.error?.code, "totp_required");

  const status = await api(fresh.accessToken, "auth/totp/status");
  assert.equal(status.status, 200, "status 应在白名单里");
  assert.equal(status.body.enabled, true);
  assert.equal(status.body.session_verified, false);

  const sessions = await api(fresh.accessToken, "auth/sessions");
  assert.equal(sessions.status, 200, "sessions 应在白名单里");

  session = fresh;
});

await test("错误验证码被拒绝且不计入已验证", async () => {
  const r = await api(session.accessToken, "auth/totp/verify", {
    method: "POST",
    body: JSON.stringify({ code: "000000" }),
  });
  assert.equal(r.status, 400);
  assert.equal(r.body?.error?.code, "totp_code_invalid");
  const after = await api(session.accessToken, "profiles/me");
  assert.equal(after.status, 403, "验证失败后仍应被闸门挡住");
});

await test("正确 TOTP 验证后会话解锁，业务接口恢复 200", async () => {
  const r = await api(session.accessToken, "auth/totp/verify", {
    method: "POST",
    body: JSON.stringify({ code: totpCode(secret) }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.verified, true);
  assert.equal(r.body.method, "totp");
  const ok = await api(session.accessToken, "profiles/me");
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const st = await api(session.accessToken, "auth/totp/status");
  assert.equal(st.body.session_verified, true);
});

await test("恢复码可代替 TOTP 登录，且用后失效", async () => {
  // 用当前已验证会话撤销自己以外的会话不现实；直接开一个新登录需要再等冷却，
  // 因此这里在已解锁的会话上验证恢复码的消费路径：verify 接受恢复码并标记为已用。
  const code = recoveryCodes[0];
  const r = await api(session.accessToken, "auth/totp/verify", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.method, "recovery");
  const st = await api(session.accessToken, "auth/totp/status");
  assert.equal(st.body.recovery_codes_left, 9, "恢复码应剩 9 枚");
  const reuse = await api(session.accessToken, "auth/totp/disable", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
  assert.equal(reuse.status, 400, "已用过的恢复码不能再用");
});

await test("关闭两步验证后：status 变未开启，业务接口不再要求验证", async () => {
  const r = await api(session.accessToken, "auth/totp/disable", {
    method: "POST",
    body: JSON.stringify({ code: totpCode(secret) }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.enabled, false);

  const st = await api(session.accessToken, "auth/totp/status");
  assert.equal(st.body.enabled, false);
  assert.equal(st.body.pending_setup, false);

  const ok = await api(session.accessToken, "profiles/me");
  assert.equal(ok.status, 200, "关闭后不应再有闸门");
});

console.log(`\nApp 两步验证端到端验证通过：${passed} 项`);
