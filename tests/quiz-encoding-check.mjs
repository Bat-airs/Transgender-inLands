// 题库编码验证：登录管理员 → 拉后台题库 → 断言全部题目为正常中文（无 mojibake）。
import { mtfSession } from "./mtf-session.mjs";
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
// mojibake 特征：Latin-1 高位区连续出现（UTF-8 字节被当 latin1 再编码）
const MOJIBAKE = /[\u00c2-\u00ef][\u0080-\u00bf]{1,2}/;

const { token } = await mtfSession(BASE, "MTF_E2E_ADMIN_SESSION");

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

