// 准入题库扩容验证：登录 → 抽题 → 确认 10 题 / 及格 8 分 / 判卷覆盖 10 题。
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");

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
  return { status: res.status, location: res.headers.get("location") ?? "", cookie: cookieHeader(res.headers.getSetCookie?.() ?? []) };
}

const user = `gatechk_${Date.now().toString(36)}@inlands.local`;
const sent = await sendCode(user);
assert.equal(sent.status, 200, `send-code status=${sent.status}`);
const code = await waitForCode(user);
const login = await signIn(user, code);
assert.equal(login.status, 302, `login status=${login.status}`);
assert.ok(!login.location.includes("error="), `login location=${login.location}`);
const session = await (await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: login.cookie } })).json();
const token = session.accessToken;
assert.ok(token, "缺少 accessToken");

const paper = await (
  await fetch(`${BASE}/backend-api/quiz/gate?theme=med`, { headers: { Authorization: `Bearer ${token}` } })
).json();

console.log("plan:", JSON.stringify(paper.plan), "pass_score:", paper.pass_score, "total:", paper.total);
assert.equal(paper.plan.optional, 10, "抽题数应为 10");
assert.equal(paper.pass_score, 8, "及格线应为 8");
assert.equal(paper.total, 10, "试卷题数应为 10");
assert.equal(paper.questions.length, 10, "questions 长度应为 10");
for (const q of paper.questions) {
  assert.equal(q.type, "single");
  assert.ok(q.options.length >= 4, `题目 ${q.qst_id} 选项不足`);
  assert.equal(new Set(q.options).size, q.options.length, `题目 ${q.qst_id} 选项重复`);
}

// 提交“全部选第一个选项”的卷，验证判卷覆盖 10 题（不要求通过）
const answers = Object.fromEntries(
  paper.questions.map((q) => [q.qst_id, q.options[0]]),
);
const submit = await (
  await fetch(`${BASE}/backend-api/quiz/gate/submissions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ attempt_id: paper.attempt_id, answers }),
  })
).json();

console.log("submit:", JSON.stringify({ total: submit.total, max_score: submit.max_score, passed: submit.passed, correct: submit.correct }));
assert.equal(submit.total, 10, "判卷题数应为 10");
assert.equal(submit.max_score, 10, "满分应为 10");
assert.equal(submit.pass_score, 8, "判卷及格线应为 8");
assert.equal(submit.items.length, 10, "判卷明细应为 10 条");

// 再抽一组，确认题量稳定且题目不重复
const paper2 = await (
  await fetch(`${BASE}/backend-api/quiz/gate?draw=1`, { headers: { Authorization: `Bearer ${token}` } })
).json();
assert.equal(paper2.total, 10, "第二套试卷也应为 10 题");
assert.equal(new Set(paper2.questions.map((q) => q.qst_id)).size, 10, "第二套试卷题目不应重复");

console.log("\n题库扩容验证通过：抽题 10 题 / 及格 8 分 / 判卷 10 题 / 二次抽题稳定");
