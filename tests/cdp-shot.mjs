// 用无头 Chrome + CDP 给本站截图（绕过 DSH browser_* 的私有 IP 拦截）
// 用法：
//   node tests/cdp-shot.mjs                          # 登录后截：本人公开页 + 编辑页（插入模板）
//   SHOT_ANON=1 SHOT_USER_ID=user_xxx node tests/cdp-shot.mjs   # 匿名截公开页亮/暗两版
// 产物：tests/.shots/*.png
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const MAILPIT = process.env.MAILPIT || "http://127.0.0.1:8025";
const EMAIL = process.env.SHOT_EMAIL || "admin@inlands.local";
const OUT = process.env.SHOT_OUT || path.resolve("tests/.shots");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9333;
const ANON = process.env.SHOT_ANON === "1";

fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (setCookies) => (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");

let CODE = "";

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  const cookies = res.headers.getSetCookie?.() ?? [];
  const body = await res.json();
  return { token: body.csrfToken, cookie: cookieHeader(cookies) };
}

async function sendCode() {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${BASE}/backend-api/auth/email/send-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL }),
    });
    const body = await res.json();
    if (res.status === 200) return Date.now();
    if (res.status === 429) {
      const waitMs = Math.min(70_000, Math.max(3_000, Number(body.retry_after_ms) || 20_000));
      console.log(`send-code 限流，${Math.ceil(waitMs / 1000)}s 后重试…`);
      await sleep(waitMs);
      continue;
    }
    throw new Error(`send-code ${res.status} ${JSON.stringify(body)}`);
  }
  throw new Error("send-code 多次被限流");
}

async function waitCode(sinceMs) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=30`)).json();
    for (const m of list.messages ?? []) {
      const to = (m.To ?? []).map((t) => String(t.Address ?? "").toLowerCase());
      if (!to.includes(EMAIL.toLowerCase())) continue;
      if (sinceMs && m.Created && Date.parse(m.Created) < sinceMs - 5000) continue;
      const d = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const match = `${d.Subject ?? ""}\n${d.Text ?? ""}`.match(/(?<!\d)(\d{6})(?!\d)/);
      if (match) return match[1];
    }
    await sleep(400);
  }
  throw new Error("验证码未到（mailsink）");
}

async function signIn() {
  const { token, cookie } = await getCsrf();
  const form = new URLSearchParams({
    csrfToken: token,
    callbackUrl: `${BASE}/account`,
    email: EMAIL,
    code: CODE,
  });
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
    body: form.toString(),
  });
  if (res.status !== 302) throw new Error(`signin ${res.status}`);
  const payload = (res.headers.getSetCookie?.() ?? []).find((c) => c.includes("authjs.session-token"));
  if (!payload) throw new Error("no authjs.session-token");
  const [name, ...rest] = payload.split(";")[0].split("=");
  return { name, value: rest.join("=") };
}

async function sessionInfo(cookie) {
  const res = await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookie } });
  const s = await res.json();
  if (!s?.accessToken) throw new Error("no accessToken in session");
  return s;
}

function makeCdp(ws) {
  let id = 0;
  const pending = new Map();
  const events = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`cdp: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method) {
      const arr = events.get(msg.method);
      if (arr) {
        events.delete(msg.method);
        arr.forEach((fn) => fn(msg.params));
      }
    }
  });
  const send = (method, params = {}, timeoutMs = 20000) =>
    new Promise((resolve, reject) => {
      const myId = ++id;
      const timer = setTimeout(() => {
        pending.delete(myId);
        reject(new Error(`CDP timeout ${method}`));
      }, timeoutMs);
      pending.set(myId, { resolve, reject, timer });
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
  return { send };
}

async function startChrome() {
  const userDir = path.join(OUT, ".profile");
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
      "--window-size=1280,1500",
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

const ANON_USER = process.env.SHOT_USER_ID || "user_Ki6xqnHE0j0VGhNIWOEgqKxQ";
let session = null;
let userId = ANON_USER;
if (!ANON) {
  const sentAt = await sendCode();
  CODE = await waitCode(sentAt);
  session = await signIn();
  const info = await sessionInfo(cookieHeader([`${session.name}=${session.value}`]));
  userId = info.user?.user_id || info.userId;
  console.log("logged in as", info.user?.email, "user_id", userId);
} else {
  console.log("anonymous mode, user_id", userId);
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
  await cd.send("Network.enable");
  if (session) {
    await cd.send("Network.setCookie", {
      name: session.name,
      value: session.value,
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    });
  }
  await cd.send("Page.enable");
  await cd.send("Runtime.enable");

  async function shot({ url, file, dark = false, clickText = null, waitMs = 2500 }) {
    await cd.send("Emulation.setEmulatedMedia", {
      features: dark ? [{ name: "prefers-color-scheme", value: "dark" }] : [],
    });
    if (dark) {
      // 站点主题优先读 localStorage，先导航写入再重载，保证暗色真正生效
      await cd.send("Page.navigate", { url });
      await sleep(1200);
      await cd.send("Runtime.evaluate", {
        expression: 'localStorage.setItem("inlands:theme-mode","dark")',
        returnByValue: true,
      });
    }
    await cd.send("Page.navigate", { url });
    await sleep(waitMs);
    if (clickText) {
      const expr = `(() => { const b = [...document.querySelectorAll("button")].find(x => x.textContent?.includes(${JSON.stringify(clickText)})); if (b) { b.click(); return true; } return false; })()`;
      const r = await cd.send("Runtime.evaluate", { expression: expr, returnByValue: true });
      console.log("click", clickText, "->", r?.result?.value);
      await sleep(1200);
    }
    const data = await cd.send("Page.captureScreenshot", { format: "png" });
    const out = path.join(OUT, file);
    fs.writeFileSync(out, Buffer.from(data.data, "base64"));
    console.log("saved", out);
  }

  if (ANON) {
    await shot({ url: `${BASE}/u/${userId}`, file: "03-profile-dark.png", dark: true });
    await shot({ url: `${BASE}/u/${userId}`, file: "04-profile-light.png", dark: false });
  } else {
    await shot({ url: `${BASE}/u/${userId}`, file: "01-profile-light.png", dark: false });
    await shot({ url: `${BASE}/u/${userId}`, file: "05-profile-dark.png", dark: true });
    await shot({
      url: `${BASE}/me/home`,
      file: "02-editor-dark.png",
      dark: true,
      clickText: "插入沙盒模板",
    });
  }
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  proc.kill();
}
console.log("done");
