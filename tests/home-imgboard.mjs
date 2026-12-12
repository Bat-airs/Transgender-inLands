// 图片板端到端验证：上传图片 → 保存带 {w,align} 的指令 → 公开页真实渲染宽度 / 位置
// 用法：node tests/home-imgboard.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const MAILPIT = process.env.MAILPIT || "http://127.0.0.1:8025";
const EMAIL = process.env.IMG_TEST_EMAIL || "admin@inlands.local";
const CHROME =
  process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.IMG_CDP_PORT || 9334);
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
  assert.equal(res.status, 302, `signin ${res.status}`);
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
  const userDir = path.join(OUT, ".profile-img");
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

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const sentAt = await sendCode();
const code = await waitCode(sentAt);
const session = await signIn(code);
const cookieStr = `${session.name}=${session.value}`;

const sessionRes = await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookieStr } });
const info = await sessionRes.json();
const accessToken = info?.accessToken;
assert.ok(accessToken, "accessToken");
const userId = info.user?.user_id || info.userId;
const authHeaders = { Authorization: `Bearer ${accessToken}` };
console.log("logged in as", info.user?.email, "user_id", userId);

const meRes = await fetch(`${BASE}/backend-api/profiles/me`, { headers: authHeaders });
assert.equal(meRes.status, 200, "profiles/me");
const me = await meRes.json();
const originalMd = me.home_md ?? "";

let uploadedUrl = "";
try {
  await test("上传图片", async () => {
    const form = new FormData();
    form.append("file", new Blob([PNG_1X1], { type: "image/png" }), "board.png");
    const res = await fetch(`${BASE}/backend-api/files`, {
      method: "POST",
      headers: authHeaders,
      body: form,
    });
    assert.equal(res.status, 201, `upload ${res.status}`);
    uploadedUrl = (await res.json()).url;
  });

  const testMd = [
    "# 图片板渲染验证",
    "",
    `![居中200](${uploadedUrl}){w=200,align=center}`,
    "",
    `![靠右一半](${uploadedUrl}){w=50%,align=right}`,
    "",
    `![默认](${uploadedUrl})`,
  ].join("\n");

  await test("保存带属性的 Markdown", async () => {
    const res = await fetch(`${BASE}/backend-api/profiles/me/home`, {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ md: testMd }),
    });
    assert.equal(res.status, 200, `save ${res.status}`);
  });

  await test("公开页 SSR 包含图片地址", async () => {
    const res = await fetch(`${BASE}/u/${userId}`, { headers: { Cookie: cookieStr } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes(uploadedUrl), "missing uploaded image");
  });

  const { proc, page } = await startChrome();
  let ws;
  try {
    ws = new WebSocket(page.webSocketDebuggerUrl);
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
    await send("Page.navigate", { url: `${BASE}/u/${userId}` });
    await sleep(3500);

    const result = await send("Runtime.evaluate", {
      expression: `(() => {
        const imgs = [...document.querySelectorAll('img')].filter(i => (i.getAttribute('src') || '').includes('/files/'));
        return imgs.map(img => {
          const r = img.getBoundingClientRect();
          const p = img.parentElement.getBoundingClientRect();
          return {
            w: Math.round(r.width * 10) / 10,
            h: Math.round(r.height * 10) / 10,
            left: r.left, right: r.right,
            parentLeft: p.left, parentRight: p.right, parentW: p.width,
          };
        });
      })()`,
      returnByValue: true,
    });
    const imgs = result?.result?.value ?? [];
    console.log("rendered images:", JSON.stringify(imgs));
    assert.equal(imgs.length, 3, "should render 3 images");

    await test("宽度 w=200 生效", async () => {
      assert.ok(Math.abs(imgs[0].w - 200) < 2, `w=${imgs[0].w}, expected 200`);
    });
    await test("align=center 居中", async () => {
      const center = (imgs[0].left + imgs[0].right) / 2;
      const parentCenter = (imgs[0].parentLeft + imgs[0].parentRight) / 2;
      assert.ok(Math.abs(center - parentCenter) < 2, `off by ${center - parentCenter}px`);
    });
    await test("宽度 50% 生效", async () => {
      const expected = imgs[1].parentW * 0.5;
      assert.ok(Math.abs(imgs[1].w - expected) < 4, `w=${imgs[1].w}, expected ${expected}`);
    });
    await test("align=right 靠右", async () => {
      assert.ok(Math.abs(imgs[1].parentRight - imgs[1].right) < 2, "not right-aligned");
    });
    await test("默认图片板不超出容器宽度", async () => {
      // 无属性 = 图片自然尺寸，只受 maxWidth:100% 约束（1x1 测试图不会被强制放大）
      assert.ok(imgs[2].w <= imgs[2].parentW + 0.5, `w=${imgs[2].w}, parentW=${imgs[2].parentW}`);
    });
  } finally {
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
    proc.kill();
  }
} finally {
  await fetch(`${BASE}/backend-api/profiles/me/home`, {
    method: "PUT",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ md: originalMd }),
  }).catch(() => {});
}

console.log(`\n${passed} 项通过`);
