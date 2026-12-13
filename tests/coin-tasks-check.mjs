// 鱼板币运营任务端到端验证（管理后台发布 → 用户领取 → 新人定向）：
//   node tests/coin-tasks-check.mjs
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

// 1. 管理员登录并发布两个任务
const admin = await mtfSession(BASE, "MTF_E2E_ADMIN_SESSION");
const newUser = await mtfSession(BASE);
const oldUser = await mtfSession(BASE, "MTF_E2E_VETERAN_SESSION");
const createNewcomer = await api("admin/coin-tasks", admin.token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: `新人见面礼 ${stamp}`,
    description: "仅新注册 30 天内可领取。",
    reward: 6,
    audience: "newcomer",
    recurring: "once",
  }),
});
assert.equal(createNewcomer.status, 201, `创建新人任务: ${createNewcomer.status}`);
const newcomerTaskId = (await createNewcomer.json()).task_id;
assert.match(newcomerTaskId, /^task_/);

const createAll = await api("admin/coin-tasks", admin.token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: `每日打卡任务 ${stamp}`,
    description: "每日可领一次。",
    reward: 4,
    audience: "all",
    recurring: "daily",
  }),
});
assert.equal(createAll.status, 201);
const dailyTaskId = (await createAll.json()).task_id;

const adminList = await (await api("admin/coin-tasks", admin.token)).json();
const ids = (adminList.tasks ?? []).map((t) => t.task_id);
assert.ok(ids.includes(newcomerTaskId) && ids.includes(dailyTaskId), "管理后台列表应包含两个任务");

// 2. 新用户：能看到新人任务、可领取、余额 +6
const coinsA1 = await (await api("coins", newUser.token)).json();
console.log("[debug] custom_tasks:", JSON.stringify(coinsA1.custom_tasks ?? null));
const tNew = (coinsA1.custom_tasks ?? []).find((t) => t.task_id === newcomerTaskId);
assert.ok(tNew, "新用户应看到新人任务");
assert.equal(tNew.available, true, "新人任务对新用户可见可领");
assert.equal(tNew.claimed, false);
const balanceA0 = coinsA1.balance;
const claimNew = await api(`coins/tasks/${newcomerTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(claimNew.status, 201, `领取新人任务: ${claimNew.status}`);
const coinsA2 = await (await api("coins", newUser.token)).json();
assert.equal(coinsA2.balance, balanceA0 + 6, "领取后余额 +6");
assert.equal(
  (coinsA2.custom_tasks ?? []).find((t) => t.task_id === newcomerTaskId)?.claimed,
  true,
  "新人任务应显示已领取",
);
// 重复领取被拒
const repeat = await api(`coins/tasks/${newcomerTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(repeat.status, 409, "重复领取应 409");

// 每日任务：先领一次，再领一次被拒
const daily1 = await api(`coins/tasks/${dailyTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(daily1.status, 201, "每日任务可领取");
const daily2 = await api(`coins/tasks/${dailyTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(daily2.status, 409, "每日任务同日重复领取应 409");

// 3. 达成条件：发帖型 + 签到型
const postTaskRes = await api("admin/coin-tasks", admin.token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: `发帖任务 ${stamp}`,
    description: "发布 2 条帖子后领取。",
    reward: 5,
    audience: "all",
    recurring: "once",
    condition_key: "post",
    condition_count: 2,
  }),
});
assert.equal(postTaskRes.status, 201, "创建发帖条件任务");
const postTaskId = (await postTaskRes.json()).task_id;

const coinsA4 = await (await api("coins", newUser.token)).json();
const tPost = (coinsA4.custom_tasks ?? []).find((t) => t.task_id === postTaskId);
assert.ok(tPost, "应看到发帖任务");
assert.equal(tPost.condition_met, false, "未发帖前条件未达成");
assert.equal(tPost.condition_progress, 0);
const claimBefore = await api(`coins/tasks/${postTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(claimBefore.status, 409, "条件未达成时领取应 409");
assert.equal((await claimBefore.json()).error?.code, "condition_not_met");

for (let i = 0; i < 2; i++) {
  const p = await api("posts", newUser.token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ board: "life", title: `条件任务帖 ${stamp}-${i}`, body: "达成发帖条件。", status: "active" }),
  });
  assert.equal(p.status, 201, `发帖 ${i + 1}`);
}
const claimAfter = await api(`coins/tasks/${postTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(claimAfter.status, 201, "达成条件后领取应 201");

// 签到型：测试账号已有一天历史签到，今天再签一次。
const signinTaskRes = await api("admin/coin-tasks", admin.token, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: `签到任务 ${stamp}`,
    reward: 3,
    audience: "all",
    recurring: "daily",
    condition_key: "signin",
    condition_count: 2,
  }),
});
assert.equal(signinTaskRes.status, 201, "创建签到条件任务");
const signinTaskId = (await signinTaskRes.json()).task_id;
const claimSigninBefore = await api(`coins/tasks/${signinTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(claimSigninBefore.status, 409, "未签到时代码 409");
const checkinNow = await api("coins/checkins", newUser.token, { method: "POST" });
assert.equal(checkinNow.status, 201, "今日签到");
const claimSigninAfter = await api(`coins/tasks/${signinTaskId}/claim`, newUser.token, { method: "POST" });
assert.equal(claimSigninAfter.status, 201, "累计签到达成后领取应 201");

// 4. 老用户（注册 60 天前）：新人任务不可领
const coinsB = await (await api("coins", oldUser.token)).json();
const tOld = (coinsB.custom_tasks ?? []).find((t) => t.task_id === newcomerTaskId);
assert.ok(tOld, "老用户也能看到新人任务（标记不可领）");
assert.equal(tOld.available, false, "老用户不可领新人任务");
const claimOld = await api(`coins/tasks/${newcomerTaskId}/claim`, oldUser.token, { method: "POST" });
assert.equal(claimOld.status, 403, "老用户领取新人任务应 403");

// 4. 下架后用户端不再展示
const offline = await api(`admin/coin-tasks/${newcomerTaskId}`, admin.token, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ active: false }),
});
assert.equal(offline.status, 200, "下架任务");
const coinsA3 = await (await api("coins", newUser.token)).json();
assert.ok(
  !(coinsA3.custom_tasks ?? []).some((t) => t.task_id === newcomerTaskId),
  "下架任务不应出现在用户端",
);

console.log("PASS: 鱼板币运营任务验证通过（管理后台发布新人/全体任务、新人定向、领取、幂等、下架）");
