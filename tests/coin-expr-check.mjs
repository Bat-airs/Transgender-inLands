// 鱼板币「自定义表达式条件」端到端验证（真实 HTTP + mailsink 收信）：
//   node tests/coin-expr-check.mjs
// 覆盖：管理员发布表达式任务、坏表达式被拒、未达成 409、达成后领取、
// 重复领取拒绝、下架后用户端不再展示。
import assert from "node:assert/strict";
import { execSync } from "node:child_process";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");
const ADMIN_EMAIL = (process.env.BOOTSTRAP_ADMIN_EMAIL || "admin@inlands.local").trim().toLowerCase();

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

async function waitForCode(email, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=30`)).json();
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
  const form = new URLSearchParams({ csrfToken: token, callbackUrl: `${BASE}/account`, email, code });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
    body: form.toString(),
  });
  assert.equal(res.status, 302, `signIn 期望 302，实际 ${res.status}`);
  return cookieHeader(res.headers.getSetCookie?.() ?? []);
}

async function loginToken(email) {
  const sent = await sendCode(email);
  assert.ok([200, 429].includes(sent.status), `send-code ${sent.status}`);
  const code = await waitForCode(email);
  const cookie = await signIn(email, code);
  const session = await (await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } })).json();
  assert.equal(typeof session.accessToken, "string", `${email} 未拿到 accessToken`);
  return session;
}

function api(path, token, init = {}) {
  return fetch(`${BASE}/backend-api/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

function grantGate(email) {
  const sql = [
    `UPDATE users SET gate_passed=1 WHERE email='${email}';`,
    `DELETE FROM rbac_user_roles WHERE user_id=(SELECT user_id FROM users WHERE email='${email}');`,
    `INSERT INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) SELECT user_id,'member','system','coin_expr_test',UNIX_TIMESTAMP() FROM users WHERE email='${email}';`,
  ].join("\n");
  execSync(
    `wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-mysql-1 mysql -uroot -pinlands_root_pass inlands"`,
    { input: sql },
  );
  execSync(`wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-redis-1 redis-cli FLUSHDB"`, {
    stdio: "ignore",
  });
}

const unique = Date.now().toString(36);
const userEmail = `expr_${unique}@inlands.local`;

// 清限流，避免 admin 发码被 429 卡住（mailsink 只保留最近邮件）。
execSync(`wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-redis-1 redis-cli FLUSHDB"`, {
  stdio: "ignore",
});

const adminSession = await loginToken(ADMIN_EMAIL);
assert.equal(adminSession.is_admin, true, "管理员会话应为 admin");
const adminToken = adminSession.accessToken;

// 1. 发布自定义表达式任务（发帖 ≥1 且评论 ≥1）
const createRes = await api("admin/coin-tasks", adminToken, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: "表达条件任务",
    description: "发帖 1 条并评论 1 条即可领取",
    reward: 8,
    audience: "all",
    recurring: "once",
    condition_key: "expr",
    condition_text: "posts_total >= 1 && comments_total >= 1",
  }),
});
assert.equal(createRes.status, 201, `发布表达式任务期望 201，实际 ${createRes.status}`);
const taskId = (await createRes.json()).task_id;
assert.match(taskId, /^task_/, "task_id 格式");

// 2. 坏表达式应被拒（表达式语法错误）
const badRes = await api("admin/coin-tasks", adminToken, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: "坏表达式任务",
    reward: 5,
    audience: "all",
    recurring: "once",
    condition_key: "expr",
    condition_text: "posts_total >=",
  }),
});
assert.ok([400, 422].includes(badRes.status), `坏表达式期望 400/422，实际 ${badRes.status}`);
const badBody = await badRes.json();
assert.ok(
  JSON.stringify(badBody).includes("condition_text"),
  "坏表达式错误应指向 condition_text",
);

// 3. 新用户未达成：领取被 409 拦下
const userSession = await loginToken(userEmail);
const userToken = userSession.accessToken;
// 登录后再过准入（登录流程可能重置角色，故放在登录之后置位并清缓存）。
grantGate(userEmail);

const coins1 = await (await api("coins", userToken)).json();
const task1 = (coins1.custom_tasks ?? []).find((t) => t.task_id === taskId);
assert.ok(task1, "用户端应展示表达式任务");
assert.equal(task1.condition_key, "expr");
assert.equal(task1.condition_text, "posts_total >= 1 && comments_total >= 1");
assert.equal(task1.condition_met, false, "发帖/评论都没做，条件不应达成");

const claimEarly = await api(`coins/tasks/${taskId}/claim`, userToken, { method: "POST" });
assert.equal(claimEarly.status, 409, "未达成领取应 409");

// 4. 用户发 1 帖 + 1 评论后条件达成
const postRes = await api("posts", userToken, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ board: "life", title: "表达条件验证帖", body: "验证自定义条件。", status: "active" }),
});
assert.equal(postRes.status, 201, `发帖期望 201，实际 ${postRes.status}`);
const postId = (await postRes.json()).post_id;
const cmtRes = await api(`posts/${postId}/comments`, userToken, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ body: "验证评论。" }),
});
assert.equal(cmtRes.status, 201, `评论期望 201，实际 ${cmtRes.status}`);

const coins2 = await (await api("coins", userToken)).json();
const task2 = (coins2.custom_tasks ?? []).find((t) => t.task_id === taskId);
assert.ok(task2, "任务仍在列表");
assert.equal(task2.condition_met, true, "发帖+评论后条件应达成");

// 领取成功 +8
const claimOk = await api(`coins/tasks/${taskId}/claim`, userToken, { method: "POST" });
assert.equal(claimOk.status, 201, `达成后领取期望 201，实际 ${claimOk.status}`);
assert.equal((await claimOk.json()).reward, 8);

// 5. 重复领取被拒
const claimAgain = await api(`coins/tasks/${taskId}/claim`, userToken, { method: "POST" });
assert.equal(claimAgain.status, 409, "重复领取应 409");

// 6. 下架后用户端不再展示
const patchRes = await api(`admin/coin-tasks/${taskId}`, adminToken, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ active: false }),
});
assert.equal(patchRes.status, 200, "下架任务");
const coins3 = await (await api("coins", userToken)).json();
assert.equal(
  (coins3.custom_tasks ?? []).some((t) => t.task_id === taskId),
  false,
  "下架后用户端不应再展示该任务",
);

console.log(
  "PASS: 自定义表达式任务验证通过（发布/坏表达式拦截/未达成 409/达成领取 +8/重复领取 409/下架隐藏）",
);
