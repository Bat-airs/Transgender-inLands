// 题库编码验证：登录管理员 → 拉后台题库 → 断言全部题目为正常中文（无 mojibake）。
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@inlands.local";

function cookieHeader(setCookies) {
  return (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");
}

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  const cookies = res.headers.getSetCookie?.() ?? [];
  const body = await res.json();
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
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=30`)).json();
    const hit = (list.messages ?? []).find((m) =>
      (m.To ?? []).some((t) => String(t.Address ?? "").toLowerCase() === email.toLowerCase()),
    );
    if (hit) {
      const detail = await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json();
      const text = `${detail.Subject ?? ""}\n${detail.Text ?? ""}`;
      const match = text.match(/(?<!\d)(\d{6})(?!\d)/);
      if (match) return match[1];
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`未收到 ${email} 的验证码`);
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
  return { status: res.status, cookie: cookieHeader(res.headers.getSetCookie?.() ?? []) };
}

// mojibake 特征：Latin-1 高位区连续出现（UTF-8 字节被当 latin1 再编码）
const MOJIBAKE = /[\u00c2-\u00ef][\u0080-\u00bf]{1,2}/;

const sent = await sendCode(ADMIN_EMAIL);
assert.equal(sent.status, 200, `send-code status=${sent.status} body=${JSON.stringify(sent.body)}`);
const code = await waitForCode(ADMIN_EMAIL);
const login = await signIn(ADMIN_EMAIL, code);
assert.equal(login.status, 302, `login status=${login.status}`);

const session = await (await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: login.cookie } })).json();
const token = session.accessToken;
assert.ok(token, "缺少 accessToken");

const res = await fetch(`${BASE}/backend-api/admin/quiz?theme=med&page=1`, {
  headers: { Authorization: `Bearer ${token}` },
});
assert.equal(res.status, 200, `admin quiz status=${res.status}`);
const data = await res.json();
const rows = data.questions ?? [];
assert.ok(rows.length > 0, "题库为空");

const Cjk = /[\u4e00-\u9fff]/;
const bad = [];
for (const row of rows) {
  const text = `${row.prompt ?? ""} ${row.explanation ?? ""} ${JSON.stringify(row.options ?? [])}`;
  if (!Cjk.test(text) || MOJIBAKE.test(text)) bad.push(row.legacy_id ?? row.qst_id ?? "?");
}

console.log(`total=${data.total ?? rows.length} sampled=${rows.length}`);
console.log("first3:", rows.slice(0, 3).map((r) => `${r.legacy_id}: ${String(r.prompt).slice(0, 24)}`).join(" | "));
assert.equal(bad.length, 0, `乱码题目: ${bad.slice(0, 8).join(", ")}`);

const full = await fetch(`${BASE}/backend-api/admin/quiz?page=1&page_size=300`, {
  headers: { Authorization: `Bearer ${token}` },
});
const all = await full.json();
const allRows = all.questions ?? [];
let badAll = 0;
for (const row of allRows) {
  const text = `${row.prompt ?? ""} ${row.explanation ?? ""} ${JSON.stringify(row.options ?? [])}`;
  if (!Cjk.test(text) || MOJIBAKE.test(text)) badAll++;
}
console.log(`all=${allRows.length} bad=${badAll}`);
assert.equal(badAll, 0, `全库乱码 ${badAll} 道`);
console.log("PASS: 题库编码全部正常");

