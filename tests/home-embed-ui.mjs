// 个人主页「插入媒体嵌入」UI 验证（无头 Chrome + CDP）：
//   node tests/home-embed-ui.mjs
// 验证：编辑器有「插入媒体嵌入」按钮、弹窗三平台、B站/YouTube 链接识别、
// 插入后生成 @bilibili / @youtube 指令、预览区出现对应 iframe。截图留档。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const MAILPIT = process.env.MAILPIT || "http://127.0.0.1:8025";
const EMAIL = (process.env.BOOTSTRAP_ADMIN_EMAIL || "admin@inlands.local").trim().toLowerCase();
const OUT = process.env.SHOT_OUT || path.resolve("tests/.shots");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9336;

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
  const form = new URLSearchParams({ csrfToken: token, callbackUrl: `${BASE}/me/home`, email: EMAIL, code });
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

async function evaluate(cd, expression) {
  const res = await cd.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res?.exceptionDetails) throw new Error(`evaluate failed: ${res.exceptionDetails.text}`);
  return res?.result?.value;
}

/** 用真实鼠标点击匹配文本的按钮（React onClick 才会触发） */
async function clickButton(cd, text) {
  const rect = await evaluate(
    cd,
    `(() => {
      const el = [...document.querySelectorAll("button,[role=button]")].find(
        (b) => (b.textContent || "").trim() === ${JSON.stringify(text)}
      );
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`,
  );
  assert.ok(rect, `找不到按钮：${text}`);
  await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
  await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
}

async function shot(cd, name) {
  const snap = await cd.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(snap.data, "base64"));
}

await sendCode();
const code = await waitCode();
const session = await signIn(code);

const userDir = path.join(OUT, ".profile-embed");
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
    "--window-size=1360,1700",
    "about:blank",
  ],
  { stdio: "ignore" },
);

let ws;
try {
  let page = null;
  for (let i = 0; i < 60 && !page; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      page = list.find((t) => t.type === "page") ?? null;
    } catch {
      /* not ready */
    }
    if (!page) await sleep(200);
  }
  assert.ok(page, "chrome devtools 未就绪");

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

  await cd.send("Page.navigate", { url: `${BASE}/me/home` });
  await sleep(4000);

  const body = String(await evaluate(cd, "document.body.innerText"));
  assert.ok(body.includes("插入媒体嵌入"), `编辑器应有「插入媒体嵌入」按钮\n${body.slice(0, 500)}`);

  // 1) 打开弹窗，检查三平台
  await clickButton(cd, "插入媒体嵌入");
  await sleep(600);
  const dialogText = String(await evaluate(cd, "document.body.innerText"));
  for (const label of ["B 站", "YouTube", "网易云"]) {
    assert.ok(dialogText.includes(label), `弹窗应包含平台：${label}`);
  }
  await shot(cd, "23-home-embed-dialog.png");

  // 2) B 站链接识别 → 插入 → 编辑器出现 @bilibili 指令
  const biliInput = await evaluate(
    cd,
    `(() => {
      const el = document.querySelector('input[placeholder*="bilibili.com/video"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`,
  );
  assert.ok(biliInput, "弹窗内应有 B 站链接输入框");
  await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: biliInput.x, y: biliInput.y, button: "left", clickCount: 1 });
  await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: biliInput.x, y: biliInput.y, button: "left", clickCount: 1 });
  await cd.send("Input.insertText", { text: "https://www.bilibili.com/video/BV1xx411c7mD" });
  await sleep(500);
  const biliDialog = String(await evaluate(cd, "document.body.innerText"));
  assert.ok(biliDialog.includes("BV1xx411c7mD"), "应识别出 B 站 BV 号");
  await clickButton(cd, "插入");
  await sleep(500);
  const mdAfterBili = String(await evaluate(cd, "document.querySelector('textarea')?.value ?? ''"));
  assert.ok(mdAfterBili.includes("@bilibili BV1xx411c7mD"), `编辑器应插入 @bilibili 指令\n${mdAfterBili.slice(-300)}`);

  // 3) 切到 YouTube，输入短链 → 插入 @youtube
  await clickButton(cd, "插入媒体嵌入");
  await sleep(500);
  await clickButton(cd, "YouTube");
  await sleep(400);
  const ytInput = await evaluate(
    cd,
    `(() => {
      const el = document.querySelector('input[placeholder*="youtu.be"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`,
  );
  assert.ok(ytInput, "切换 YouTube 后应显示相应输入框");
  await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: ytInput.x, y: ytInput.y, button: "left", clickCount: 1 });
  await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: ytInput.x, y: ytInput.y, button: "left", clickCount: 1 });
  await cd.send("Input.insertText", { text: "https://youtu.be/dQw4w9WgXcQ" });
  await sleep(500);
  const ytDialog = String(await evaluate(cd, "document.body.innerText"));
  assert.ok(ytDialog.includes("dQw4w9WgXcQ"), "应识别出 YouTube 视频 ID");
  await clickButton(cd, "插入");
  await sleep(600);
  const mdAfterYt = String(await evaluate(cd, "document.querySelector('textarea')?.value ?? ''"));
  assert.ok(mdAfterYt.includes("@youtube dQw4w9WgXcQ"), "编辑器应插入 @youtube 指令");

  // 4) 网易云：输入歌曲链接 → 插入 @netease
  await clickButton(cd, "插入媒体嵌入");
  await sleep(500);
  await clickButton(cd, "网易云");
  await sleep(400);
  const neInput = await evaluate(
    cd,
    `(() => {
      const el = document.querySelector('input[placeholder*="music.163.com"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`,
  );
  assert.ok(neInput, "切换网易云后应显示歌曲链接输入框");
  await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: neInput.x, y: neInput.y, button: "left", clickCount: 1 });
  await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: neInput.x, y: neInput.y, button: "left", clickCount: 1 });
  await cd.send("Input.insertText", { text: "https://music.163.com/song?id=186016" });
  await sleep(500);
  const neDialog = String(await evaluate(cd, "document.body.innerText"));
  assert.ok(neDialog.includes("186016"), "应识别出网易云歌曲 ID");
  await clickButton(cd, "插入");
  await sleep(600);
  const mdAfterNe = String(await evaluate(cd, "document.querySelector('textarea')?.value ?? ''"));
  assert.ok(mdAfterNe.includes("@netease 186016"), "编辑器应插入 @netease 指令");

  // 5) 预览区出现对应 iframe（不等待网络加载，只校验 src）
  const frames = await evaluate(
    cd,
    `[...document.querySelectorAll("iframe")].map((f) => f.getAttribute("src") || "").filter(Boolean)`,
  );
  assert.ok(
    (frames ?? []).some((s) => s.includes("player.bilibili.com")),
    `预览应出现 B 站 iframe，实际：${(frames ?? []).join(" | ")}`,
  );
  assert.ok(
    (frames ?? []).some((s) => s.includes("youtube.com/embed")),
    `预览应出现 YouTube iframe，实际：${(frames ?? []).join(" | ")}`,
  );
  assert.ok(
    (frames ?? []).some((s) => s.includes("music.163.com/outchain")),
    `预览应出现网易云 iframe，实际：${(frames ?? []).join(" | ")}`,
  );
  await shot(cd, "24-home-embed-inserted.png");

  console.log("PASS: 插入媒体嵌入验证通过（B 站/YouTube/网易云识别与插入、预览 iframe 均正常；未保存）");
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  proc.kill();
}
