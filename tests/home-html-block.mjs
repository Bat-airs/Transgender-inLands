// 个人主页「普通 HTML vs 沙盒」端到端验证：真实浏览器渲染 + 脚本隔离 + 编辑页说明。
// 用法：node tests/home-html-block.mjs
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.HOME_CDP_PORT || 9341);
const OUT = path.resolve("tests/.shots");
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (setCookies) => (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("✓", name);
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

async function waitForCode(email, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=30`)).json();
    const hit = (list.messages ?? []).find((m) =>
      (m.To ?? []).some((t) => String(t.Address ?? "").toLowerCase() === email.toLowerCase()),
    );
    if (hit) {
      const d = await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json();
      const m = `${d.Subject ?? ""}\n${d.Text ?? ""}`.match(/(?<!\d)(\d{6})(?!\d)/);
      if (m) return m[1];
    }
    await sleep(300);
  }
  throw new Error("验证码未到");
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
  assert.equal(res.status, 302, `signIn ${res.status}`);
  return { cookie: cookieHeader(res.headers.getSetCookie?.() ?? []), sessionToken: (res.headers.getSetCookie?.() ?? []).find((c) => c.includes("authjs.session-token")) };
}

async function getSession(cookie) {
  const res = await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } });
  return res.json();
}

const email = `homehtml_${Date.now().toString(36)}@inlands.local`;
const MD = [
  "# 主页测试",
  "",
  "```html",
  '<div id="inline-target" style="padding:8px;border:1px solid #888;border-radius:8px">普通HTML标记</div>',
  "<script>window.__inline_ran = 1</script>",
  "```",
  "",
  "```html 200",
  '<div id="sandbox-target">沙盒HTML标记</div>',
  "<script>parent.postMessage('sandbox-ran','*')</script>",
  "```",
  "",
].join("\n");

// 1. 注册 + 登录 + 过准入
const sent = await sendCode(email);
assert.equal(sent.status, 200, "send-code");
const code = await waitForCode(email);
const auth = await signIn(email, code);
const session = await getSession(auth.cookie);
const token = session.accessToken;
const userId = session.user?.user_id;
assert.ok(typeof userId === "string" && userId.startsWith("user_"), "user_id");
const sql = [
  `UPDATE users SET gate_passed=1 WHERE email='${email}';`,
  `DELETE FROM rbac_user_roles WHERE user_id=(SELECT user_id FROM users WHERE email='${email}');`,
  `INSERT INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) SELECT user_id,'member','system','html_test',UNIX_TIMESTAMP() FROM users WHERE email='${email}';`,
].join("\n");
execSync(`wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-mysql-1 mysql -uroot -pinlands_root_pass inlands"`, { input: sql });
execSync(`wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-redis-1 redis-cli FLUSHDB"`, { stdio: "ignore" });

// 2. 激活资料 + 写主页
const api = (path, init = {}) =>
  fetch(`${BASE}/backend-api/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
const patch = await api("profiles/me", {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ bio: "主页 HTML 测试", city: "上海" }),
});
assert.equal(patch.status, 200, "PATCH profiles/me");
const save = await api("profiles/me/home", {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ md: MD }),
});
assert.equal(save.status, 200, `保存主页 ${save.status}`);

// 3. 浏览器渲染验证
async function startChrome() {
  const userDir = path.join(OUT, ".homehtml-profile");
  fs.rmSync(userDir, { recursive: true, force: true });
  const proc = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${userDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--window-size=1280,1500",
    "about:blank",
  ], { stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return { proc, page };
    } catch {
      /* not ready */
    }
    await sleep(200);
  }
  proc.kill();
  throw new Error("chrome devtools 未就绪");
}

function makeCdp(ws) {
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`cdp: ${msg.error.message}`));
      else resolve(msg.result);
    }
  });
  return (method, params = {}, timeoutMs = 20000) =>
    new Promise((resolve, reject) => {
      const myId = ++id;
      const timer = setTimeout(() => {
        pending.delete(myId);
        reject(new Error(`CDP timeout ${method}`));
      }, timeoutMs);
      pending.set(myId, { resolve, reject, timer });
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
}

const { proc, page } = await startChrome();
let ws;
try {
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  const cd = makeCdp(ws);
  await cd("Network.enable");
  const sess = (() => {
    const raw = (auth.cookie ?? "").split("; ").find((c) => c.startsWith("authjs.session-token"));
    const [name, ...rest] = raw.split("=");
    return { name, value: rest.join("=") };
  })();
  for (const domain of ["127.0.0.1", "localhost"]) {
    await cd("Network.setCookie", {
      name: sess.name,
      value: sess.value,
      domain,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    });
  }
  await cd("Page.enable");
  await cd("Runtime.enable");
  const evalJs = async (expression) => {
    const r = await cd("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`eval fail: ${JSON.stringify(r.exceptionDetails)}`);
    return r.result?.value;
  };
  const shot = async (file) => {
    const data = await cd("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(data.data, "base64"));
    console.log("saved", path.join(OUT, file));
  };

  // 公开页：普通 HTML 内联 + 沙盒 iframe
  await cd("Page.navigate", { url: `${BASE}/u/${userId}` });
  await sleep(3000);
  await test("普通 HTML 块内联渲染（不在 iframe 里）", async () => {
    const info = await evalJs(`(() => {
      const el = document.querySelector("#inline-target");
      const iframe = document.querySelector("iframe");
      return {
        exists: !!el,
        inIframe: el ? !!el.closest("iframe") : null,
        text: el ? el.textContent.trim() : "",
        hasIframe: !!iframe,
      };
    })()`);
    assert.ok(info.exists, "普通 HTML 内容应渲染到页面");
    assert.equal(info.inIframe, false, "普通 HTML 不应在 iframe 内");
    assert.equal(info.text, "普通HTML标记");
    assert.ok(info.hasIframe, "沙盒块应渲染为 iframe");
  });
  await test("普通 HTML 块里的脚本不执行", async () => {
    assert.equal(await evalJs("window.__inline_ran === undefined"), true, "内联脚本不应执行");
  });
  await test("沙盒块里的脚本正常执行", async () => {
    // 监听父页面消息，重载 iframe 的 srcdoc 触发其内脚本再次执行
    await evalJs(`(() => {
      window.__sbxMsg = null;
      window.addEventListener('message', (e) => { if (e.data === 'sandbox-ran') window.__sbxMsg = e.data; });
      const f = document.querySelector('iframe');
      if (f) f.srcdoc = f.srcdoc;
      return 'ok';
    })()`);
    await sleep(800);
    assert.equal(await evalJs("window.__sbxMsg"), "sandbox-ran", "沙盒脚本应能执行并 postMessage");
  });
  await shot("21-home-html-inline.png");

  // 编辑页说明
  await cd("Page.navigate", { url: `${BASE}/me/home` });
  await sleep(2500);
  await test("编辑页有「两种 HTML 块的区别」说明", async () => {
    const text = await evalJs("document.body.innerText");
    assert.ok(text.includes("两种 HTML 块的区别"), "缺少说明标题");
    assert.ok(text.includes("普通 HTML 块"), "缺少普通 HTML 说明");
    assert.ok(text.includes("脚本不会执行"), "缺少脚本限制说明");
    assert.ok(text.includes("碰不到本站的账号与数据"), "缺少沙盒隔离说明");
  });
  await shot("22-home-editor-help.png");
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  proc.kill();
}

// 4. 清理测试内容
await api("profiles/me/home", {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ md: "" }),
}).catch(() => {});

console.log(`\n个人主页 HTML 块验证通过：${passed} 项`);
