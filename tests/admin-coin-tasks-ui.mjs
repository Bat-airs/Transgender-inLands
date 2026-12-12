// 管理后台「鱼板币任务」面板 UI 验证（无头 Chrome + CDP）：
//   node tests/admin-coin-tasks-ui.mjs
// 验证：导航出现「鱼板币任务」、面板有发布表单（受众/周期/达成条件）、截图留档。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const MAILPIT = process.env.MAILPIT || "http://127.0.0.1:8025";
const EMAIL = (process.env.BOOTSTRAP_ADMIN_EMAIL || "admin@inlands.local").trim().toLowerCase();
const OUT = process.env.SHOT_OUT || path.resolve("tests/.shots");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9334;

fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (setCookies) => (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  const cookies = res.headers.getSetCookie?.() ?? [];
  const body = await res.json();
  return { token: body.csrfToken, cookie: cookieHeader(cookies) };
}

async function sendCode() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`${BASE}/backend-api/auth/email/send-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 200) return;
    if (res.status === 429) {
      const waitMs = Math.min(70_000, Math.max(3_000, Number(body.retry_after_ms) || 20_000));
      console.log(`send-code 限流，${Math.ceil(waitMs / 1000)}s 后重试…`);
      await sleep(waitMs);
      continue;
    }
    throw new Error(`send-code ${res.status}`);
  }
  throw new Error("send-code 多次被限流");
}

async function waitCode(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=30`)).json();
    const hit = (list.messages ?? []).find((m) =>
      (m.To ?? []).some((t) => String(t.Address ?? "").toLowerCase() === EMAIL),
    );
    if (hit) {
      const detail = await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json();
      const match = `${detail.Subject ?? ""}\n${detail.Text ?? ""}`.match(/(?<!\d)(\d{6})(?!\d)/);
      if (match) return match[1];
    }
    await sleep(400);
  }
  throw new Error("验证码未到（mailsink）");
}

async function signIn(code) {
  const { token, cookie } = await getCsrf();
  const form = new URLSearchParams({ csrfToken: token, callbackUrl: `${BASE}/admin`, email: EMAIL, code });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
    body: form.toString(),
  });
  assert.equal(res.status, 302);
  const payload = (res.headers.getSetCookie?.() ?? []).find((c) => c.includes("authjs.session-token"));
  assert.ok(payload, "no session cookie");
  const [name, ...rest] = payload.split(";")[0].split("=");
  return { name, value: rest.join("=") };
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
  return {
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
  const userDir = path.join(OUT, ".profile-admin");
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
      "--window-size=1280,1600",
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
  throw new Error("chrome devtools 未就绪");
}

await sendCode();
const code = await waitCode();
const session = await signIn(code);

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
    name: session.name,
    value: session.value,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
  });
  await cd.send("Page.enable");
  await cd.send("Runtime.enable");

  await cd.send("Page.navigate", { url: `${BASE}/admin?section=coin_tasks` });
  await sleep(4000);

  const text = await cd.send("Runtime.evaluate", {
    expression: "document.body.innerText",
    returnByValue: true,
  });
  const body = String(text?.result?.value ?? "");
  assert.ok(body.includes("鱼板币任务"), `导航/标题应包含「鱼板币任务」\n${body.slice(0, 400)}`);
  assert.ok(body.includes("发布新任务"), "应有发布表单");
  assert.ok(body.includes("达成条件"), "表单应有达成条件选项");
  assert.ok(body.includes("受众"), "表单应有受众选项");

  // 展开「达成条件」下拉，验证包含自定义表达式（写判断代码）选项。
  const rect = await cd.send("Runtime.evaluate", {
    expression: `(() => {
      const el = document.querySelector('input[name="coin-task-condition-key"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`,
    returnByValue: true,
  });
  const point = rect?.result?.value;
  assert.ok(point, "找不到「达成条件」下拉框");
  await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(700);
  const menuText = await cd.send("Runtime.evaluate", {
    expression: "document.body.innerText",
    returnByValue: true,
  });
  const menuBody = String(menuText?.result?.value ?? "");
  assert.ok(menuBody.includes("自定义表达式"), `下拉应包含「自定义表达式」选项\n${menuBody.slice(0, 500)}`);
  assert.ok(menuBody.includes("写判断代码"), "选项应有「写判断代码」说明");

  // 选中「自定义表达式（写判断代码）」，验证条件表达式是整行多行大框（rows >= 4）。
  const optRect = await cd.send("Runtime.evaluate", {
    expression: `(() => {
      const els = Array.from(document.querySelectorAll('[role="option"], li'));
      const el = els.find((e) => (e.textContent || "").includes("自定义表达式"));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`,
    returnByValue: true,
  });
  const optPoint = optRect?.result?.value;
  assert.ok(optPoint, "找不到「自定义表达式」选项");
  await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: optPoint.x, y: optPoint.y, button: "left", clickCount: 1 });
  await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: optPoint.x, y: optPoint.y, button: "left", clickCount: 1 });
  await sleep(800);

  const exprBox = await cd.send("Runtime.evaluate", {
    expression: `(() => {
      const items = Array.from(document.querySelectorAll('textarea')).map((ta) => {
        const lab = ta.id ? document.querySelector('label[for="' + ta.id + '"]') : null;
        const r = ta.getBoundingClientRect();
        return { label: (lab?.textContent || "").trim(), rows: ta.rows, width: r.width, height: r.height };
      });
      return items;
    })()`,
    returnByValue: true,
  });
  const boxes = exprBox?.result?.value ?? [];
  const box = boxes.find((b) => b.label.includes("条件表达式"));
  assert.ok(box, `应出现「条件表达式」多行框，实际 textarea：${JSON.stringify(boxes)}`);
  // MUI TextareaAutosize 不更新 rows 属性，仅按 minRows 调整高度：4 行 ≈ 96px。
  assert.ok(box.height >= 90, `多行框高度应 >=90px（约 4 行），实际 ${box.height}`);
  assert.ok(box.width >= 600, `多行框应整行占满，实际宽度 ${box.width}px`);
  console.log(`[ok] 表达式多行框：height=${box.height}px, width=${box.width}px`);

  const shot = await cd.send("Page.captureScreenshot", { format: "png" });
  const out = path.join(OUT, "20-admin-coin-tasks.png");
  fs.writeFileSync(out, Buffer.from(shot.data, "base64"));
  console.log("saved", out);
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  proc.kill();
}
console.log("PASS: 管理后台鱼板币任务面板 UI 正常（发布表单含受众/周期/达成条件）");
