// 鱼板币前端 SSR 验证：/coins 页面展示获取方式、运营任务、达成条件与进度。
//   node tests/coin-tasks-ui.mjs
import assert from "node:assert/strict";
import { execSync } from "node:child_process";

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
  return fetch(`${BASE}/backend-api/auth/email/send-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  }).then((r) => r.json());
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
  throw new Error(`mailsink 未收到 ${email} 的验证码`);
}

async function login(email) {
  flushRedis(); // 清掉发码冷却与历史限流，避免抓到旧验证码
  const sent = await sendCode(email);
  assert.equal(sent.sent, true, `send-code 未发送：${JSON.stringify(sent)}`);
  const code = await waitForCode(email);
  const { token: csrf, cookie: csrfCookie } = await getCsrf();
  const form = new URLSearchParams({ csrfToken: csrf, callbackUrl: `${BASE}/account`, email, code });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: csrfCookie },
    body: form.toString(),
  });
  assert.equal(res.status, 302);
  const cookie = cookieHeader(res.headers.getSetCookie?.() ?? []);
  const sess = await (await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } })).json();
  return { token: sess.accessToken, cookie };
}

function api(path, token, init = {}) {
  return fetch(`${BASE}/backend-api/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

function sql(statement) {
  execSync(
    `wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-mysql-1 mysql --default-character-set=utf8mb4 -uroot -pinlands_root_pass inlands"`,
    { input: statement },
  );
}

function flushRedis() {
  execSync(`wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-redis-1 redis-cli FLUSHDB"`, {
    stdio: "ignore",
  });
}

const stamp = Date.now().toString(36);

// 管理员建两个任务：无条件的全体任务 + 带「发帖 1 条」条件的任务
const admin = await login((process.env.BOOTSTRAP_ADMIN_EMAIL || "admin@inlands.local").trim().toLowerCase());
const t1 = await api("admin/coin-tasks", admin.token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: `UI 验证无条件任务 ${stamp}`,
    reward: 3,
    audience: "all",
    recurring: "once",
  }),
});
assert.equal(t1.status, 201);
const t1Id = (await t1.json()).task_id;
const t2 = await api("admin/coin-tasks", admin.token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: `UI 验证发帖任务 ${stamp}`,
    reward: 8,
    audience: "all",
    recurring: "once",
    condition_key: "post",
    condition_count: 1,
  }),
});
assert.equal(t2.status, 201);
const t2Id = (await t2.json()).task_id;

// 新用户登录并过准入
const email = `ui_coins_${stamp}@inlands.local`;
const user = await login(email);
sql(
  `UPDATE users SET gate_passed=1 WHERE email='${email}';
   DELETE FROM rbac_user_roles WHERE user_id=(SELECT user_id FROM users WHERE email='${email}');
   INSERT INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) SELECT user_id,'member','system','ui_test',UNIX_TIMESTAMP() FROM users WHERE email='${email}';`,
);
flushRedis();

const page = await fetch(`${BASE}/coins`, { headers: { Cookie: user.cookie } });
assert.equal(page.status, 200, "/coins 页面");
const html = await page.text();
assert.ok(html.includes("如何获得鱼板币"), "页面应包含「如何获得鱼板币」");
assert.ok(html.includes("每日签到"), "页面应包含签到说明");
assert.ok(html.includes("运营任务"), "页面应包含「运营任务」");
assert.ok(html.includes(`UI 验证无条件任务 ${stamp}`), "页面应展示后台发布的运营任务");
assert.ok(html.includes(`UI 验证发帖任务 ${stamp}`), "页面应展示带条件的任务");
assert.ok(html.includes("达成条件"), "带条件任务应显示达成条件");
assert.ok(html.includes("发布帖子"), "条件应显示为「发布帖子」");
assert.ok(html.includes("未达标"), "未达成条件的任务按钮应显示未达标");

// 清理测试任务
sql(`DELETE FROM coin_tasks WHERE task_id IN ('${t1Id}','${t2Id}');`);

console.log("PASS: /coins 前端 SSR 展示获取方式、运营任务、达成条件与进度");
