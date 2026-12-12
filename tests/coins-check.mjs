// 鱼板币「获取方式」端到端验证，全栈起来后运行：
//   node tests/coins-check.mjs
// 使用已通过准入且尚未参加任务的新测试账号。
import { mtfSession } from "./mtf-session.mjs";
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
function api(path, token, init = {}) {
  return fetch(`${BASE}/backend-api/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

const { token } = await mtfSession(BASE);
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
