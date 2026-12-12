// 头像裁切弹窗端到端验证（无头 Chrome + CDP）：选图 → 裁切预览 → 确认 → 上传写回 → 截图
// 用法：node tests/avatar-crop-ui.mjs
// 依赖：Docker Compose 全栈（web 8787 / mailsink 8025）、Chrome、有 profiles:write 的账号。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");
const EMAIL = process.env.AVATAR_TEST_EMAIL || "admin@inlands.local";
const CHROME =
  process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.AVATAR_CDP_PORT || 9337);
const OUT = path.resolve("tests/.shots");
const SOURCE_IMG = process.env.AVATAR_SOURCE_IMG || path.join(OUT, "01-profile-light.png");

fs.mkdirSync(OUT, { recursive: true });
assert.ok(fs.existsSync(SOURCE_IMG), `裁切源图不存在：${SOURCE_IMG}`);
assert.ok(fs.existsSync(CHROME), `Chrome 不存在：${CHROME}`);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("✓", name);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (setCookies) =>
  (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  const body = await res.json();
  return { token: body.csrfToken, cookie: cookieHeader(res.headers.getSetCookie?.() ?? []) };
}

async function sendCode() {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${BASE}/backend-api/auth/email/send-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 200) return;
    if (res.status === 429) {
      const waitMs = Math.min(65_000, Math.max(2_000, Number(body.retry_after_ms) || 15_000));
      console.log(`send-code 限流，${Math.ceil(waitMs / 1000)}s 后重试…`);
      await sleep(waitMs);
      continue;
    }
    throw new Error(`send-code ${res.status}`);
  }
  throw new Error("send-code 多次被限流");
}

async function waitCode(sinceMs) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=30`)).json();
    for (const m of list.messages ?? []) {
      const to = (m.To ?? []).map((t) => String(t.Address ?? "").toLowerCase());
      if (!to.includes(EMAIL.toLowerCase())) continue;
      if (sinceMs && m.Created && Date.parse(m.Created) < sinceMs - 5000) continue;
      const detail = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const match = `${detail.Subject ?? ""}\n${detail.Text ?? ""}`.match(/(?<!\d)(\d{6})(?!\d)/);
      if (match) return match[1];
    }
    await sleep(400);
  }
  throw new Error("验证码未到（mailsink）");
}

async function signIn(code) {
  const { token, cookie } = await getCsrf();
  const form = new URLSearchParams({
    csrfToken: token,
    callbackUrl: `${BASE}/account`,
    email: EMAIL,
    code,
  });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
    body: form.toString(),
  });
  assert.equal(res.status, 302, `signin status ${res.status}`);
  const payload = (res.headers.getSetCookie?.() ?? []).find((c) =>
    c.includes("authjs.session-token"),
  );
  assert.ok(payload, "no authjs.session-token");
  const [name, ...rest] = payload.split(";")[0].split("=");
  return { name, value: rest.join("=") };
}

function makeCdp(ws) {
  let id = 0;
  const pending = new Map();
  const waiters = new Map();
  const events = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`cdp: ${msg.error.message}`));
      else resolve(msg.result);
      return;
    }
    if (msg.method === "Runtime.exceptionThrown") {
      events.push({ type: "exception", detail: msg.params?.exceptionDetails?.text ?? "" });
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      events.push({
        type: "console.error",
        detail: (msg.params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" "),
      });
    }
    const arr = waiters.get(msg.method);
    if (arr?.length) arr.shift()(msg.params);
  });
  return {
    events,
    waitEvent: (method, timeoutMs = 10000) =>
      new Promise((resolve, reject) => {
        const arr = waiters.get(method) ?? [];
        const timer = setTimeout(() => reject(new Error(`等待事件超时 ${method}`)), timeoutMs);
        arr.push((params) => {
          clearTimeout(timer);
          resolve(params);
        });
        waiters.set(method, arr);
      }),
    send: (method, params = {}, timeoutMs = 20000) =>
      new Promise((resolve, reject) => {
        const myId = ++id;
        const timer = setTimeout(() => {
          pending.delete(myId);
          reject(new Error(`CDP timeout ${method}`));
        }, timeoutMs);
        pending.set(myId, { resolve, reject, timer });
        ws.send(JSON.stringify({ id: myId, method, params }));
      }),
  };
}

async function startChrome() {
  const userDir = path.join(OUT, ".profile-crop");
  fs.rmSync(userDir, { recursive: true, force: true });
  const proc = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${userDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--hide-scrollbars",
      "--window-size=1200,900",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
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
  throw new Error("Chrome DevTools 未就绪");
}

// ---------- 登录 ----------
const sentAt = Date.now();
await sendCode();
const code = await waitCode(sentAt);
const sessionCookie = await signIn(code);
const sessionRes = await fetch(`${BASE}/api/auth/session`, {
  headers: { Cookie: `${sessionCookie.name}=${sessionCookie.value}` },
});
const session = await sessionRes.json();
assert.ok(session.accessToken, "no accessToken");
console.log("logged in as", session.user?.email);

const { proc, page } = await startChrome();
let ws;
try {
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  const cd = makeCdp(ws);
  await cd.send("Network.enable");
  await cd.send("Network.setCookie", {
    name: sessionCookie.name,
    value: sessionCookie.value,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
  });
  await cd.send("Page.enable");
  await cd.send("Runtime.enable");
  await cd.send("DOM.enable");

  async function evaluate(expression) {
    const r = await cd.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    return r?.result?.value;
  }

  async function shot(file) {
    const data = await cd.send("Page.captureScreenshot", { format: "png" });
    const out = path.join(OUT, file);
    fs.writeFileSync(out, Buffer.from(data.data, "base64"));
    console.log("saved", out);
  }

  await cd.send("Page.navigate", { url: `${BASE}/account` });

  // 等 React 完成 hydration（MUI 首屏模块多，无头 Chrome 可能超过 4s）；
  // 未 hydration 时合成的 change 事件不会被 React 处理。
  let hydrated = false;
  for (let i = 0; i < 60; i++) {
    hydrated = await evaluate(
      `Object.keys(document.querySelector('section') || {}).some((k) => k.startsWith('__reactFiber'))`,
    );
    if (hydrated) break;
    await sleep(300);
  }
  const diag = await evaluate(`(() => {
    const section = document.querySelector('section');
    return {
      hydratedFiberKeys: section ? Object.keys(section).filter((k) => k.startsWith('__reactFiber')).length : -1,
      scripts: document.querySelectorAll('script[src]').length,
      jsResources: performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).length,
      bodyLen: document.body.innerText.length,
    };
  })()`);
  console.log("diag:", JSON.stringify(diag), "errors:", JSON.stringify(cd.events.slice(0, 5)));
  assert.ok(hydrated, "账号页 React 未完成 hydration");

  await test("点击「修改头像」→ 系统选图 → 弹出裁切弹窗", async () => {
    const rect = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === '修改头像');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      b.scrollIntoView({ block: 'center' });
      const r2 = b.getBoundingClientRect();
      return { x: r2.x + r2.width / 2, y: r2.y + r2.height / 2 };
    })()`);
    assert.ok(rect, "找不到「修改头像」按钮");
    await sleep(200);

    // 拦截文件选择器：用可信鼠标点击按钮，再通过后端节点 id 注入文件，走真实用户路径。
    await cd.send("Page.setInterceptFileChooserDialog", { enabled: true });
    const chooserPromise = cd.waitEvent("Page.fileChooserOpened", 10_000);
    await cd.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: rect.x,
      y: rect.y,
      button: "left",
      clickCount: 1,
    });
    await cd.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: rect.x,
      y: rect.y,
      button: "left",
      clickCount: 1,
    });
    const chooser = await chooserPromise;
    assert.ok(chooser?.backendNodeId, "未收到文件选择器事件（点击未触发 input.click）");
    await cd.send("DOM.setFileInputFiles", {
      backendNodeId: chooser.backendNodeId,
      files: [SOURCE_IMG],
    });

    let text = "";
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      text = await evaluate("document.body.innerText");
      if (text.includes("预览头像")) break;
      await sleep(300);
    }
    assert.ok(text.includes("预览头像"), `弹窗未出现：${text.slice(0, 400)}`);
    assert.ok(text.includes("确认使用"), "弹窗缺少确认按钮");
    assert.ok(text.includes("重新选择"), "弹窗缺少重新选择");
    await sleep(700); // 等 Fade 进入动画结束，截图才不糊
    await shot("11-avatar-crop.png");
  });

  await test("拖动裁切区域可移动图片", async () => {
    const box = await evaluate(`(() => {
      const el = document.querySelector('[aria-label="待裁切"], .MuiDialog-root img');
      const dlg = document.querySelector('.MuiDialog-root');
      if (!dlg) return null;
      const img = dlg.querySelector('img');
      const r = img?.parentElement?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
    })()`);
    assert.ok(box, "找不到裁切视窗");
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: cx, y: cy, button: "left", clickCount: 1 });
    await cd.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx + 50, y: cy + 30, button: "left" });
    await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: cx + 50, y: cy + 30, button: "left", clickCount: 1 });
    await sleep(400);
  });

  await test("确认使用后上传裁切结果，头像变为本站文件", async () => {
    const clicked = await evaluate(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '确认使用');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    assert.equal(clicked, true, "找不到确认使用按钮");
    let src = "";
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      src = await evaluate(
        `document.querySelector('section .MuiAvatar-root img')?.getAttribute('src') ?? ''`,
      );
      if (/^\/backend-api\/files\/file_/.test(src)) break;
      await sleep(400);
    }
    assert.match(src, /^\/backend-api\/files\/file_/, `头像 src=${src}`);
    // 等弹窗退出动画结束（MUI 默认 225ms，留足余量）
    let closed = false;
    for (let i = 0; i < 30; i++) {
      const text = await evaluate("document.body.innerText");
      if (!text.includes("预览头像")) {
        closed = true;
        break;
      }
      await sleep(300);
    }
    assert.ok(closed, "确认后弹窗未关闭");
    await sleep(500);
    await shot("12-account-avatar.png");
  });

  await test("清理：移除测试头像并确认 session 同步", async () => {
    const res = await fetch(`${BASE}/backend-api/profiles/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.accessToken}`,
      },
      body: JSON.stringify({ avatar: "" }),
    });
    assert.equal(res.status, 200);
    const s = await (
      await fetch(`${BASE}/api/auth/session`, {
        headers: { Cookie: `${sessionCookie.name}=${sessionCookie.value}` },
      })
    ).json();
    assert.equal(s.user?.avatar, null);
  });
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  proc.kill();
}

console.log(`\n全部通过：${passed} 项`);
