// 鱼板币「获取方式」端到端验证（真实 HTTP + mailsink 收信），全栈起来后运行：
//   node tests/coins-check.mjs
// 说明：/backend-api/* 需要 Bearer accessToken（取自 /api/auth/session），
// 且新用户未过准入时 coins 受 gate 保护，脚本先用一次性 SQL 置 gate_passed=1。
import assert from "node:assert/strict";
import { execSync } from "node:child_process";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");

function cookieHeader(setCookies) {
  return (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");
}

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  assert.equal(res.status, 200, "csrf status");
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

async function waitForCode(email, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const listRes = await fetch(`${MAILPIT}/api/v1/messages?limit=30`);
    const list = await listRes.json();
    const hit = (list.messages ?? []).find((m) =>
      (m.To ?? []).some((t) => String(t.Address ?? "").toLowerCase() === email.toLowerCase()),
    );
    if (hit) {
      const detail = await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json();
      const match = `${detail.Subject ?? ""}\n${detail.Text ?? ""}`.match(/(?<!\d)(\d{6})(?!\d)/);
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
  assert.equal(res.status, 302, `signIn 期望 302，实际 ${res.status}`);
  const out = cookieHeader(res.headers.getSetCookie?.() ?? []);
  assert.ok(out.length > 0, "signIn 未返回会话 Cookie（登录失败）");
  return out;
}

async function getSession(cookie) {
  const res = await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200, "session status");
  return res.json();
}

function api(path, token, init = {}) {
  return fetch(`${BASE}/backend-api/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

const email = `coins_${Date.now().toString(36)}@inlands.local`;

// 1. 注册登录（新用户注册 +10）
const sent = await sendCode(email);
assert.equal(sent.status, 200, "send-code");
const code = await waitForCode(email);
const cookie = await signIn(email, code);
const session = await getSession(cookie);
const token = session.accessToken;
assert.equal(typeof token, "string", "session 应带 accessToken");

// 测试账号先过准入（生产环境由答题解锁，这里直接置位并清 RBAC 缓存以测币逻辑）
const sql = [
  `UPDATE users SET gate_passed=1 WHERE email='${email}';`,
  `DELETE FROM rbac_user_roles WHERE user_id=(SELECT user_id FROM users WHERE email='${email}');`,
  `INSERT INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) SELECT user_id,'member','system','coins_test',UNIX_TIMESTAMP() FROM users WHERE email='${email}';`,
].join("\n");
execSync(
  `wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-mysql-1 mysql -uroot -pinlands_root_pass inlands"`,
  { input: sql },
);
execSync(
  `wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-redis-1 redis-cli FLUSHDB"`,
  { stdio: "ignore" },
);

// 2. 初始状态：余额 10，任务清单 6 项
const coinsText1 = await (await api("coins", token)).text();
const coins1 = JSON.parse(coinsText1);
assert.equal(coins1.balance, 10, `注册余额应为 10，实际 ${coins1.balance}（${coinsText1.slice(0, 200)}）`);
assert.equal(coins1.tasks.length, 6, "任务清单应为 6 项");
const task = (id) => coins1.tasks.find((t) => t.id === id);
assert.equal(task("signup_bonus").done, true, "注册奖励应已完成");
assert.equal(task("checkin").done, false, "今日未签到");
assert.equal(coins1.streak, 0, "初始连签 0");

// 3. 每日签到 +2
const checkin = await (await api("coins/checkins", token, { method: "POST" })).json();
assert.equal(checkin.delta, 2, "签到 +2");
assert.equal(checkin.streak, 1, "连签 1 天");

// 4. 重复签到被拒
const again = await api("coins/checkins", token, { method: "POST" });
assert.equal(again.status, 409, "重复签到应 409");

// 5. 完善资料 +10
const patch = await api("profiles/me", token, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ bio: "鱼板币测试简介", city: "上海" }),
});
assert.equal(patch.status, 200, "PATCH profiles/me");

// 6. 首次发帖 +5
const postRes = await api("posts", token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ board: "life", title: "鱼板币验证首帖", body: "验证首次发帖奖励。", status: "active" }),
});
assert.equal(postRes.status, 201, `发帖期望 201，实际 ${postRes.status}`);
const postId = (await postRes.json()).post_id;

// 7. 首次评论 +2
const cmtRes = await api(`posts/${postId}/comments`, token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ body: "验证首次评论奖励。" }),
});
assert.equal(cmtRes.status, 201, `评论期望 201，实际 ${cmtRes.status}`);

// 8. 汇总：余额 10+2+10+5+2=29，一次性任务全部已领取
const coins2 = await (await api("coins", token)).json();
assert.equal(coins2.balance, 29, `总余额应为 29，实际 ${coins2.balance}`);
const done = Object.fromEntries(coins2.tasks.map((t) => [t.id, t.done]));
for (const id of ["signup_bonus", "checkin", "profile_complete", "first_post", "first_comment"]) {
  assert.equal(done[id], true, `任务 ${id} 应已完成`);
}
assert.equal(done.checkin_streak, false, "连签奖励未触发（只签了 1 天）");
const reasons = coins2.transactions.map((t) => t.reason);
for (const r of ["signup_bonus", "checkin", "profile_complete", "first_post", "first_comment"]) {
  assert.ok(reasons.includes(r), `流水应包含 ${r}`);
}

// 9. 再补一条评论不应重复发首评奖励
const cmt2 = await api(`posts/${postId}/comments`, token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ body: "第二条评论，不应再发奖励。" }),
});
assert.equal(cmt2.status, 201);
const coins3 = await (await api("coins", token)).json();
assert.equal(coins3.balance, 29, "重复评论不应再加币");

console.log(`PASS: 鱼板币获取方式验证通过（余额 ${coins3.balance}，签到/资料/首帖/首评奖励各生效一次）`);
