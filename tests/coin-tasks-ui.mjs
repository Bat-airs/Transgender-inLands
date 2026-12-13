// 鱼板币前端 SSR 验证：/coins 页面展示获取方式、运营任务、达成条件与进度。
//   node tests/coin-tasks-ui.mjs
import { mtfSession } from "./mtf-session.mjs";
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
function api(path, token, init = {}) {
  return fetch(`${BASE}/backend-api/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

const stamp = Date.now().toString(36);

// 管理员建两个任务：无条件的全体任务 + 带「发帖 1 条」条件的任务
const admin = await mtfSession(BASE, "MTF_E2E_ADMIN_SESSION");
const user = await mtfSession(BASE);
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

for (const id of [t1Id, t2Id]) {
  const result = await api(`admin/coin-tasks/${id}`, admin.token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ active: false }),
  });
  assert.equal(result.status, 200, "下架测试任务");
}

console.log("PASS: /coins 前端 SSR 展示获取方式、运营任务、达成条件与进度");
