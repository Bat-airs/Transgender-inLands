// 验证「用户 HTML 一律沙盒」：新建测试账号 → 写入 ```html 主页 → 无头 Chrome 渲染 → 断言只有沙盒 iframe。
// 用法：node tests/verify-sandbox-home.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");
const CHROME =
  process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.resolve("tests/.shots");
const PORT = Number(process.env.CDP_PORT || 9336);
const EMAIL = process.env.SANDBOX_EMAIL || `sandbox_${Date.now().toString(36)}@inlands.local`;

fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (setCookies) => (setCookies ?? []).map((c) => c.split(";")[0]).join("; ");

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  const cookies = res.headers.getSetCookie?.() ?? [];
  return { token: (await res.json()).csrfToken, cookie: cookieHeader(cookies) };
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

let sentAt = 0;
for (let attempt = 0; attempt < 4; attempt++) {
  sentAt = Date.now();
  const sendRes = await fetch(`${BASE}/backend-api/auth/email/send-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL }),
  });
  if (sendRes.status === 200) break;
  if (sendRes.status === 429) {
    const body = await sendRes.json().catch(() => ({}));
    const waitMs = Math.min(70_000, Math.max(3_000, Number(body.retry_after_ms) || 20_000));
    console.log(`send-code 限流，${Math.ceil(waitMs / 1000)}s 后重试…`);
    await sleep(waitMs);
    continue;
  }
  throw new Error(`send-code ${sendRes.status}`);
}
const code = await waitCode(sentAt);

const { token, cookie } = await getCsrf();
const form = new URLSearchParams({
  csrfToken: token,
  callbackUrl: `${BASE}/account`,
  email: EMAIL,
  code,
});
const signInRes = await fetch(`${BASE}/api/auth/callback/credentials`, {
  method: "POST",
  redirect: "manual",
  headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
  body: form.toString(),
});
if (signInRes.status !== 302) throw new Error(`signin ${signInRes.status}`);
const setCookies = signInRes.headers.getSetCookie?.() ?? [];
const sessionCookie = cookieHeader(setCookies);
const sessionRaw = (setCookies.find((c) => c.startsWith("authjs.session-token=")) ?? "").split(";")[0];
const sessionName = "authjs.session-token";
const sessionValue = sessionRaw.slice(sessionName.length + 1);
const session = await (
  await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: sessionCookie } })
).json();
if (!session?.accessToken) throw new Error("no accessToken");
const userId = session.user.user_id;

const marker = `SANDBOX_${Date.now().toString(36)}`;
const md = [
  `# 沙盒验证 ${marker}`,
  "",
  "```html",
  `<div id="probe">${marker}</div><script>document.body.dataset.ran="1";parent.document.title="SHOULD_NOT_HAPPEN"</script>`,
  "```",
].join("\n");

// 用管理员账号验证（新账号有门禁，存不了主页）。先备份原主页，结束时恢复。
const authHeaders = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${session.accessToken}`,
};
const before = await (
  await fetch(`${BASE}/backend-api/profiles/me`, { headers: authHeaders })
).json();
const originalMD = before?.home_md ?? "";

const putRes = await fetch(`${BASE}/backend-api/profiles/me/home`, {
  method: "PUT",
  headers: authHeaders,
  body: JSON.stringify({ md }),
});
if (putRes.status !== 200) throw new Error(`save home ${putRes.status} ${await putRes.text()}`);

// 1) SSR：只有 iframe，没有把 HTML 内联进页面
const pageHtml = await (
  await fetch(`${BASE}/u/${userId}`, { headers: { Cookie: sessionCookie } })
).text();
const inlineProbe = /<div id="probe">/.test(pageHtml);
const hasSandboxFrame = /<iframe[^>]*sandbox="allow-scripts allow-popups allow-forms"/.test(pageHtml);
console.log("SSR 内联 probe:", inlineProbe, "| sandbox iframe:", hasSandboxFrame);
if (inlineProbe) throw new Error("HTML 被内联渲染了，沙盒策略失效");

// 2) 真浏览器渲染：iframe 存在且沙盒属性正确
const userDir = path.join(OUT, ".sandbox-profile");
fs.rmSync(userDir, { recursive: true, force: true });
const chrome = spawn(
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

let ws;
let nextId = 1;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

try {
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    } catch {
      /* not ready */
    }
    if (!page) await sleep(250);
  }
  if (!page) throw new Error("Chrome CDP 没起来");

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  await send("Network.enable");
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.setCookie", {
    name: sessionName,
    value: sessionValue,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
  });
  await send("Page.navigate", { url: `${BASE}/u/${userId}` });
  await sleep(4000);

  const probe = await send("Runtime.evaluate", {
    returnByValue: true,
    expression: `JSON.stringify({
      iframes: [...document.querySelectorAll('iframe')].map(f => ({
        sandbox: f.getAttribute('sandbox'),
        srcdoc: !!f.getAttribute('srcdoc'),
        h: f.clientHeight
      })),
      inlineMarker: document.body.innerHTML.includes(${JSON.stringify(marker)}),
      parentTitle: document.title
    })`,
  });
  console.log("browser probe:", probe.result?.value);

  const shot = await send("Page.captureScreenshot", { format: "png" });
  const out = path.join(OUT, "sandbox-home.png");
  fs.writeFileSync(out, Buffer.from(shot.data, "base64"));
  console.log("saved", out);

  const parsed = JSON.parse(probe.result?.value ?? "{}");
  if (!parsed.iframes?.length) throw new Error("页面没有渲染出沙盒 iframe");
  const frame = parsed.iframes[0];
  if (frame.sandbox !== "allow-scripts allow-popups allow-forms") {
    throw new Error(`iframe sandbox 属性异常: ${frame.sandbox}`);
  }
  if (!frame.srcdoc) throw new Error("iframe 没有 srcDoc 内容");
  if (parsed.parentTitle === "SHOULD_NOT_HAPPEN") throw new Error("沙盒脚本改到了父页面 title");
  console.log("✅ 沙盒渲染验证通过");
} finally {
  try {
    // 恢复管理员原本的主页内容
    await fetch(`${BASE}/backend-api/profiles/me/home`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ md: originalMD }),
    });
    console.log("已恢复原主页内容");
  } catch {
    console.warn("!! 原主页恢复失败，请手动检查 admin 的主页");
  }
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  chrome.kill();
}
