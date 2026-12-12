// 图片板效果截图：把演示图用不同 {w,align} 放上 admin 主页，亮/暗各截一张，完成后恢复原内容
// 用法：node tests/imgboard-shot.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const MAILPIT = process.env.MAILPIT || "http://127.0.0.1:8025";
const EMAIL = process.env.SHOT_EMAIL || "admin@inlands.local";
const CHROME =
  process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.SHOT_CDP_PORT || 9335);
const OUT = path.resolve("tests/.shots");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (setCookies) => (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");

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
  if (res.status !== 302) throw new Error(`signin ${res.status}`);
  const payload = (res.headers.getSetCookie?.() ?? []).find((c) =>
    c.includes("authjs.session-token"),
  );
  if (!payload) throw new Error("no authjs.session-token");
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

async function startChrome() {
  const userDir = path.join(OUT, ".profile-shot-img");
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
      "--window-size=1280,1700",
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

const sentAt = await sendCode();
const code = await waitCode(sentAt);
const session = await signIn(code);
const cookieStr = `${session.name}=${session.value}`;
const info = await (await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookieStr } })).json();
const accessToken = info?.accessToken;
if (!accessToken) throw new Error("no accessToken");
const userId = info.user?.user_id || info.userId;
const auth = { Authorization: `Bearer ${accessToken}` };
console.log("logged in as", info.user?.email, "user_id", userId);

const me = await (await fetch(`${BASE}/backend-api/profiles/me`, { headers: auth })).json();
const originalMd = me.home_md ?? "";

const fileBuf = fs.readFileSync(path.join(OUT, "board-demo.png"));
const form = new FormData();
form.append("file", new Blob([fileBuf], { type: "image/png" }), "board-demo.png");
const up = await fetch(`${BASE}/backend-api/files`, { method: "POST", headers: auth, body: form });
if (up.status !== 201) throw new Error(`upload ${up.status}`);
const { url: demoUrl } = await up.json();

const demoMd = [
  "# 图片板示例",
  "",
  "同一张图，三块不同尺寸和位置的图片板：",
  "",
  `![居中 320](${demoUrl}){w=320,align=center}`,
  "",
  `![靠右一半](${demoUrl}){w=50%,align=right}`,
  "",
  `![默认尺寸](${demoUrl})`,
].join("\n");

const save = (md) =>
  fetch(`${BASE}/backend-api/profiles/me/home`, {
    method: "PUT",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ md }),
  });

const saved = await save(demoMd);
if (saved.status !== 200) throw new Error(`save ${saved.status}`);

let proc = null;
try {
  const started = await startChrome();
  proc = started.proc;
  const ws = new WebSocket(started.page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  const send = makeCdp(ws);
  await send("Network.enable");
  await send("Network.setCookie", {
    name: session.name,
    value: session.value,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
  });
  await send("Page.enable");
  await send("Runtime.enable");

  async function shot({ file, dark }) {
    await send("Emulation.setEmulatedMedia", {
      features: dark ? [{ name: "prefers-color-scheme", value: "dark" }] : [],
    });
    await send("Page.navigate", { url: `${BASE}/` });
    await sleep(800);
    await send("Runtime.evaluate", {
      expression: `localStorage.setItem("inlands:theme-mode", ${JSON.stringify(dark ? "dark" : "light")})`,
      returnByValue: true,
    });
    await send("Page.navigate", { url: `${BASE}/u/${userId}` });
    await sleep(3200);
    const data = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(data.data, "base64"));
    console.log("saved", path.join(OUT, file));
  }

  await shot({ file: "06-imgboard-light.png", dark: false });
  await shot({ file: "07-imgboard-dark.png", dark: true });
  ws.close();
} finally {
  proc?.kill();
  await save(originalMd).catch(() => {});
}
console.log("done");
