// 主页两侧装饰端到端验证：上传图片+音频 → 保存装饰 → 公开页真实渲染（位置/缩放/音乐/计数/留言）
// 用法：node tests/home-decor.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const MAILPIT = process.env.MAILPIT || "http://127.0.0.1:8025";
const EMAIL = process.env.DECOR_TEST_EMAIL || "admin@inlands.local";
const CHROME =
  process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.DECOR_CDP_PORT || 9336);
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
  const userDir = path.join(OUT, ".profile-decor");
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
      "--window-size=1920,1200",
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

function makeWav(seconds = 1, sampleRate = 8000) {
  const samples = Math.floor(seconds * sampleRate);
  const data = Buffer.alloc(44 + samples * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + samples * 2, 4);
  data.write("WAVE", 8);
  data.write("fmt ", 12);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(sampleRate, 24);
  data.writeUInt32LE(sampleRate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    data.writeInt16LE(Math.round(Math.sin((i / sampleRate) * 440 * Math.PI * 2) * 6000), 44 + i * 2);
  }
  return data;
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const sentAt = await sendCode();
const code = await waitCode(sentAt);
const session = await signIn(code);
const cookieStr = `${session.name}=${session.value}`;
const info = await (await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: cookieStr } })).json();
const accessToken = info?.accessToken;
assert.ok(accessToken, "accessToken");
const userId = info.user?.user_id || info.userId;
const auth = { Authorization: `Bearer ${accessToken}` };
console.log("logged in as", info.user?.email, "user_id", userId);

const me = await (await fetch(`${BASE}/backend-api/profiles/me`, { headers: auth })).json();
const originalDecor = me.home_decor ?? "";

let imageUrl = "";
let audioUrl = "";
try {
  await test("上传装饰图片", async () => {
    const form = new FormData();
    form.append("file", new Blob([PNG_1X1], { type: "image/png" }), "decor.png");
    const res = await fetch(`${BASE}/backend-api/files`, { method: "POST", headers: auth, body: form });
    assert.equal(res.status, 201, `upload image ${res.status}`);
    const body = await res.json();
    assert.equal(body.kind, "post_image");
    imageUrl = body.url;
  });

  await test("上传装饰音频", async () => {
    const form = new FormData();
    form.append("file", new Blob([makeWav()], { type: "audio/wav" }), "bgm.wav");
    const res = await fetch(`${BASE}/backend-api/files`, { method: "POST", headers: auth, body: form });
    assert.equal(res.status, 201, `upload audio ${res.status}`);
    const body = await res.json();
    assert.equal(body.kind, "decor_audio", `kind=${body.kind}`);
    audioUrl = body.url;
  });

  const decor = {
    left: [
      { id: "dimgtest01", type: "image", url: imageUrl, x: 10, y: 60, w: 160, rotate: -4 },
      { id: "dmusictest01", type: "music", audio_url: audioUrl, title: "测试曲", artist: "群岛港口", x: 10, y: 300, w: 240, rotate: 0 },
    ],
    right: [
      { id: "dcounter01", type: "counter", label: "今天上岛", value: 128, suffix: "次", x: 10, y: 80, w: 180, rotate: 3 },
      { id: "dboardtest01", type: "board", title: "给我留言", x: 10, y: 340, w: 220, rotate: 0 },
    ],
  };
  const decorStr = JSON.stringify(decor);

  await test("保存装饰配置", async () => {
    const res = await fetch(`${BASE}/backend-api/profiles/me/decor`, {
      method: "PUT",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ decor: decorStr }),
    });
    assert.equal(res.status, 200, `save decor ${res.status}`);
  });

  await test("公开资料返回 home_decor", async () => {
    const res = await fetch(`${BASE}/backend-api/profiles/${userId}`, { headers: auth });
    assert.equal(res.status, 200, `profile ${res.status}`);
    const body = await res.json();
    assert.ok((body.home_decor ?? "").includes("dcounter01"), "home_decor missing");
  });

  await test("公开页 SSR 渲染装饰文案", async () => {
    const res = await fetch(`${BASE}/u/${userId}`, { headers: { Cookie: cookieStr } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("今天上岛"), "missing counter label in SSR");
    assert.ok(html.includes("给我留言"), "missing board title in SSR");
    assert.ok(html.includes("测试曲"), "missing music title in SSR");
  });

  await test("留言板公开读取", async () => {
    // admin 测试账号可能未审核公开，本人登录态下读取
    const res = await fetch(`${BASE}/backend-api/profiles/${userId}/decor/messages?widget_id=dboardtest01`, {
      headers: auth,
    });
    assert.equal(res.status, 200, `messages ${res.status}`);
    const body = await res.json();
    assert.ok(Array.isArray(body.items), "items not array");
  });

  await test("留言板写入 + 读取", async () => {
    const post = await fetch(`${BASE}/backend-api/profiles/${userId}/decor/messages`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ widget_id: "dboardtest01", content: "端到端测试留言" }),
    });
    if (post.status === 429) {
      console.log("  (60s 限频内重复运行，跳过写入断言)");
      return;
    }
    assert.equal(post.status, 201, `post msg ${post.status}`);
    const list = await fetch(
      `${BASE}/backend-api/profiles/${userId}/decor/messages?widget_id=dboardtest01`,
      { headers: auth },
    );
    const body = await list.json();
    assert.ok(
      (body.items ?? []).some((m) => m.content === "端到端测试留言"),
      "message not found after post",
    );
  });

  await test("/me/decor 页面可访问", async () => {
    const res = await fetch(`${BASE}/me/decor`, { headers: { Cookie: cookieStr }, redirect: "manual" });
    assert.equal(res.status, 200, `me/decor ${res.status}`);
    const html = await res.text();
    assert.ok(html.includes("主页装饰"), "missing editor title");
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

    await send("Emulation.setEmulatedMedia", { features: [] });
    await send("Page.navigate", { url: `${BASE}/` });
    await sleep(800);
    await send("Runtime.evaluate", {
      expression: `localStorage.setItem("inlands:theme-mode", "light")`,
      returnByValue: true,
    });
    await send("Page.navigate", { url: `${BASE}/u/${userId}` });
    await sleep(3800);

    const rects = await send("Runtime.evaluate", {
      expression: `(() => {
        const nodes = [...document.querySelectorAll('[data-decor-id]')];
        const items = nodes.map(n => {
          const r = n.getBoundingClientRect();
          return { id: n.getAttribute('data-decor-id'), left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width) };
        });
        const audio = document.querySelector('audio');
        return {
          items,
          viewport: window.innerWidth,
          audioSrc: audio ? audio.getAttribute('src') : null,
        };
      })()`,
      returnByValue: true,
    });
    const data = rects?.result?.value ?? { items: [], viewport: 0, audioSrc: null };
    console.log("decor rects:", JSON.stringify(data));

    await test("两侧共渲染 4 个装饰元素", async () => {
      assert.equal(data.items.length, 4, `got ${data.items.length}`);
    });
    await test("左侧元素在内容卡左侧", async () => {
      const lefts = data.items.filter((i) => i.left < 700).length;
      assert.ok(lefts >= 2, `left-side=${lefts}`);
    });
    await test("右侧元素在内容卡右侧", async () => {
      const rights = data.items.filter((i) => i.left > 1200).length;
      assert.ok(rights >= 2, `right-side=${rights}`);
    });
    await test("计数牌数字动画到位", async () => {
      const text = await send("Runtime.evaluate", {
        expression: `document.body.innerText.includes('128')`,
        returnByValue: true,
      });
      assert.equal(text?.result?.value, true, "counter 128 not shown");
    });
    await test("音乐播放器可播放", async () => {
      // 用 CDP 真实鼠标点击，否则合成 click 没有用户手势会被 autoplay 策略拒绝
      const btnRect = await send("Runtime.evaluate", {
        expression: `(() => {
          const btn = [...document.querySelectorAll('button[aria-label="播放"]')][0];
          if (!btn) return null;
          const r = btn.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`,
        returnByValue: true,
      });
      const pos = btnRect?.result?.value;
      assert.ok(pos, "no play button");
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: pos.x,
        y: pos.y,
        button: "left",
        clickCount: 1,
      });
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: pos.x,
        y: pos.y,
        button: "left",
        clickCount: 1,
      });
      await sleep(400);
      const playing = await send("Runtime.evaluate", {
        expression: `(() => {
          const a = document.querySelector('audio');
          return a ? { paused: a.paused, t: a.currentTime, dur: a.duration } : null;
        })()`,
        returnByValue: true,
      });
      const state = playing?.result?.value;
      console.log("audio state:", JSON.stringify(state));
      assert.ok(state && !state.paused, "audio not playing");
    });

    const shot = async (file, dark) => {
      await send("Emulation.setEmulatedMedia", {
        features: dark ? [{ name: "prefers-color-scheme", value: "dark" }] : [],
      });
      await send("Page.navigate", { url: `${BASE}/` });
      await sleep(700);
      await send("Runtime.evaluate", {
        expression: `localStorage.setItem("inlands:theme-mode", ${JSON.stringify(dark ? "dark" : "light")})`,
        returnByValue: true,
      });
      await send("Page.navigate", { url: `${BASE}/u/${userId}` });
      await sleep(3200);
      const data = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(OUT, file), Buffer.from(data.data, "base64"));
      console.log("saved", path.join(OUT, file));
    };
    await shot("08-decor-light.png", false);
    await shot("09-decor-dark.png", true);

    await send("Emulation.setEmulatedMedia", { features: [] });
    await send("Page.navigate", { url: `${BASE}/` });
    await sleep(700);
    await send("Runtime.evaluate", {
      expression: `localStorage.setItem("inlands:theme-mode", "light")`,
      returnByValue: true,
    });
    await send("Page.navigate", { url: `${BASE}/me/decor` });
    await sleep(3000);
    const editorData = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, "10-decor-editor.png"), Buffer.from(editorData.data, "base64"));
    console.log("saved", path.join(OUT, "10-decor-editor.png"));
  } finally {
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
    proc.kill();
  }
} finally {
  await fetch(`${BASE}/backend-api/profiles/me/decor`, {
    method: "PUT",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ decor: originalDecor }),
  }).catch(() => {});
}

console.log(`\n${passed} 项通过`);
