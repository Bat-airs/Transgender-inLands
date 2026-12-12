// 个人主页完整教程页验证（SSR HTML 断言），全栈起来后运行：
//   node tests/home-guide.mjs
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");

const res = await fetch(`${BASE}/help/home`);
assert.equal(res.status, 200, `GET /help/home 期望 200，实际 ${res.status}`);
const html = await res.text();

const mustContain = [
  "个人主页 · 完整教程",
  "Markdown 基础",
  "图片与图片板",
  "普通 HTML 块",
  "沙盒块",
  "内嵌 B 站 / 网易云 / YouTube",
  "主题、安全与隐私",
  "常见问题",
  "@bilibili",
  "@youtube",
  "@netease",
  "w=320,align=center,h=300",
  "脚本不执行",
  "碰不到本站账号",
  "去编辑我的主页",
];
for (const text of mustContain) {
  assert.ok(html.includes(text), `教程页缺少文案：${text}`);
}

// 章节锚点
for (const id of ["md", "img", "html", "sandbox", "embed", "theme", "faq"]) {
  assert.ok(html.includes(`id="${id}"`), `缺少章节锚点 #${id}`);
}

// 教程页内演示的沙盒 iframe 应真实存在
assert.ok(html.includes('title="沙盒示例"'), "缺少沙盒示例 iframe");

// 未登录访问编辑器应跳登录
const meRes = await fetch(`${BASE}/me/home`, { redirect: "manual" });
assert.equal(meRes.status, 302, `未登录 /me/home 期望 302，实际 ${meRes.status}`);
assert.ok(String(meRes.headers.get("location") ?? "").includes("/login"), "应重定向到 /login");

console.log("PASS: 个人主页完整教程页验证通过（7 章节 + 沙盒示例 + 编辑器跳转）");
