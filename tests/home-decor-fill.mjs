// 主页装饰「铺满图片」端到端验证：上传 → 铺满 300×1200 底层 → 保存 → 公开页生效
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAILPIT = (process.env.MAILPIT || "http://127.0.0.1:8025").replace(/\/+$/, "");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.FILL_CDP_PORT || 9339);
const OUT = path.resolve("tests/.shots");
const SOURCE_IMG = process.env.FILL_SOURCE_IMG || path.join(OUT, "01-profile-light.png");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (c) => (c ?? []).map((x) => x.split(";")[0]).join("; ");

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log("✓", name); }

async function getCsrf() {
  const res = await fetch(`${BASE}/api/auth/csrf`);
  const body = await res.json();
  return { token: body.csrfToken, cookie: cookieHeader(res.headers.getSetCookie?.() ?? []) };
}
async function sendCode(email) {
  const res = await fetch(`${BASE}/backend-api/auth/email/send-code`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
  assert.equal(res.status, 200, "send-code");
}
async function waitForCode(email, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = await (await fetch(`${MAILPIT}/api/v1/messages?limit=30`)).json();
    const hit = (list.messages ?? []).find((m) => (m.To ?? []).some((t) => String(t.Address ?? "").toLowerCase() === email.toLowerCase()));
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
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie }, body: form.toString() });
  assert.equal(res.status, 302);
  const payload = (res.headers.getSetCookie?.() ?? []).find((c) => c.includes("authjs.session-token"));
  assert.ok(payload, "no session cookie");
  const [name, ...rest] = payload.split(";")[0].split("=");
  return { name, value: rest.join("=") };
}

function makeCdp(ws) {
  let id = 0;
  const pending = new Map();
  const waiters = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer); pending.delete(msg.id);
      if (msg.error) reject(new Error(`cdp: ${msg.error.message}`)); else resolve(msg.result);
      return;
    }
    const arr = waiters.get(msg.method);
    if (arr?.length) arr.shift()(msg.params);
  });
  return {
    waitEvent: (method, timeoutMs = 10000) => new Promise((resolve, reject) => {
      const arr = waiters.get(method) ?? [];
      const timer = setTimeout(() => reject(new Error(`等待事件超时 ${method}`)), timeoutMs);
      arr.push((params) => { clearTimeout(timer); resolve(params); });
      waiters.set(method, arr);
    }),
    send: (method, params = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
      const myId = ++id;
      const timer = setTimeout(() => { pending.delete(myId); reject(new Error(`CDP timeout ${method}`)); }, timeoutMs);
      pending.set(myId, { resolve, reject, timer });
      ws.send(JSON.stringify({ id: myId, method, params }));
    }),
  };
}

const email = `fill_${Date.now().toString(36)}@inlands.local`;
await sendCode(email);
const code = await waitForCode(email);
const cookie = await signIn(email, code);
const session = await (await fetch(`${BASE}/api/auth/session`, { headers: { Cookie: `${cookie.name}=${cookie.value}` } })).json();
const userId = session.user?.user_id;
const token = session.accessToken;
assert.ok(userId && token, "session 缺少 user_id/accessToken");

// 测试账号过准入并清 RBAC 缓存
const sql = [
  `UPDATE users SET gate_passed=1 WHERE email='${email}';`,
  `DELETE FROM rbac_user_roles WHERE user_id=(SELECT user_id FROM users WHERE email='${email}');`,
  `INSERT INTO rbac_user_roles (user_id, role_code, granted_by, reason, created_at) SELECT user_id,'member','system','fill_test',UNIX_TIMESTAMP() FROM users WHERE email='${email}';`,
].join("\n");
execSync(`wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-mysql-1 mysql -uroot -pinlands_root_pass inlands"`, { input: sql });
execSync(`wsl -d archlinux -- bash -lc "sudo -n docker exec -i transgender-inlands-v1-redis-1 redis-cli FLUSHDB"`, { stdio: "ignore" });

const proc = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(OUT, ".profile-fill")}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "--window-size=1400,1000", "about:blank"], { stdio: "ignore" });
let page = null;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    page = list.find((t) => t.type === "page");
    if (page) break;
  } catch { /* not ready */ }
  await sleep(200);
}
assert.ok(page, "Chrome DevTools 未就绪");

let ws;
try {
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
  const cd = makeCdp(ws);
  await cd.send("Network.setCookie", { name: cookie.name, value: cookie.value, domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" });
  await cd.send("Page.enable");
  await cd.send("Runtime.enable");
  const evaluate = async (expression) => (await cd.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }))?.result?.value;
  const shot = async (file) => {
    const data = await cd.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(data.data, "base64"));
  };

  await cd.send("Page.navigate", { url: `${BASE}/me/decor` });
  let hydrated = false;
  for (let i = 0; i < 60; i++) {
    hydrated = await evaluate(`Object.keys(document.querySelector('section, main') || {}).some((k) => k.startsWith('__reactFiber'))`);
    if (hydrated) break;
    await sleep(300);
  }
  assert.ok(hydrated, "装饰页 React 未完成 hydration");

  await test("工具面板有「铺满图片」按钮", async () => {
    const labels = await evaluate(`[...document.querySelectorAll('button')].map((b) => b.textContent?.trim())`);
    assert.ok(labels.includes("铺满图片"), `按钮列表：${JSON.stringify(labels)}`);
  });

  await test("上传图片后默认完整显示整列并垫底", async () => {
    const rect = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === '铺满图片');
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await cd.send("Page.setInterceptFileChooserDialog", { enabled: true });
    const chooserPromise = cd.waitEvent("Page.fileChooserOpened", 10000);
    await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    const chooser = await chooserPromise;
    assert.ok(chooser?.backendNodeId, "未收到文件选择器事件");
    await cd.send("DOM.enable");
    await cd.send("DOM.setFileInputFiles", { backendNodeId: chooser.backendNodeId, files: [SOURCE_IMG] });

    let info = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      info = await evaluate(`(() => {
        const img = document.querySelector('img[data-fill="1"]');
        if (!img) return null;
        const wrap = img.closest('div');
        const wr = wrap?.getBoundingClientRect();
        const cs = getComputedStyle(img);
        return { w: wr?.width ?? 0, h: wr?.height ?? 0, objectFit: cs.objectFit, radius: cs.borderRadius };
      })()`);
      if (info) break;
      await sleep(300);
    }
    assert.ok(info, "画布未出现铺满图片");
    assert.equal(Math.round(info.w), 300, `铺满宽 ${info.w}`);
    assert.equal(Math.round(info.h), 1200, `铺满高 ${info.h}`);
    assert.equal(info.objectFit, "contain", `默认 object-fit=${info.objectFit}（应为 contain 完整显示）`);
    await shot("30-decor-fill-editor.png");
  });

  await test("可切换为「铺满裁切」并生效", async () => {
    const clicked = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === '铺满裁切');
      if (!b) return false; b.click(); return true;
    })()`);
    assert.equal(clicked, true, "找不到「铺满裁切」按钮");
    let fit = "";
    for (let i = 0; i < 20; i++) {
      fit = await evaluate(`getComputedStyle(document.querySelector('img[data-fill="1"]')).objectFit`);
      if (fit === "cover") break;
      await sleep(200);
    }
    assert.equal(fit, "cover", `切换后 object-fit=${fit}`);
    // 切回完整显示，供后续保存验证
    await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === '完整显示');
      b?.click();
    })()`);
    for (let i = 0; i < 20; i++) {
      const cur = await evaluate(`getComputedStyle(document.querySelector('img[data-fill="1"]')).objectFit`);
      if (cur === "contain") break;
      await sleep(200);
    }
  });

  await test("属性面板有显示位置滑杆", async () => {
    const text = await evaluate("document.body.innerText");
    assert.ok(text.includes("显示位置 · 水平"), "缺少水平位置滑杆");
    assert.ok(text.includes("显示位置 · 垂直"), "缺少垂直位置滑杆");
  });

  await test("铺满图可以拖动调整显示区域（选裁剪范围）", async () => {
    const before = await evaluate(`(() => {
      const img = document.querySelector('img[data-fill="1"]');
      return { pos: getComputedStyle(img).objectPosition, rect: img.getBoundingClientRect().toJSON() };
    })()`);
    const center = { x: before.rect.x + before.rect.width / 2, y: before.rect.y + before.rect.height / 2 };
    await cd.send("Input.dispatchMouseEvent", { type: "mousePressed", x: center.x, y: center.y, button: "left", clickCount: 1 });
    await cd.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: center.x + 40, y: center.y + 60, button: "left" });
    await cd.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: center.x + 40, y: center.y + 60, button: "left", clickCount: 1 });
    await sleep(500);
    const after = await evaluate(`(() => {
      const img = document.querySelector('img[data-fill="1"]');
      return { pos: getComputedStyle(img).objectPosition, rect: img.getBoundingClientRect().toJSON() };
    })()`);
    assert.notEqual(after.pos, before.pos, `拖动后 object-position 未变化：${before.pos} -> ${after.pos}`);
    assert.equal(Math.round(after.rect.x), Math.round(before.rect.x), "铺满图元素本身不应移动");
    assert.equal(Math.round(after.rect.width), 300, `铺满宽 ${after.rect.width}`);
  });

  await test("保存后公开页看到铺满图（等比例缩放）", async () => {
    const clicked = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === '保存');
      if (!b) return false; b.click(); return true;
    })()`);
    assert.equal(clicked, true, "找不到保存按钮");
    let saved = false;
    for (let i = 0; i < 40; i++) {
      const t = await evaluate("document.body.innerText");
      if (t.includes("装饰已保存")) { saved = true; break; }
      await sleep(300);
    }
    assert.ok(saved, "保存未成功");
    await cd.send("Page.navigate", { url: `${BASE}/u/${userId}` });
    let pub = null;
    // 等公开页 hydration 完成（emotion 样式在客户端注入，SSR 首屏无 object-fit）。
    for (let i = 0; i < 60; i++) {
      const ready = await evaluate(`(() => {
        const img = document.querySelector('img[data-fill="1"]');
        return !!img && Object.keys(img.closest('[data-decor-side]') || {}).some((k) => k.startsWith('__reactFiber'));
      })()`);
      if (ready) break;
      await sleep(300);
    }
    for (let i = 0; i < 40; i++) {
      pub = await evaluate(`(() => {
        const img = document.querySelector('img[data-fill="1"]');
        if (!img) return null;
        const cs = getComputedStyle(img);
        const r = img.getBoundingClientRect();
        const wrap = img.closest('div');
        const wr = wrap?.getBoundingClientRect();
        return {
          found: true, objectFit: cs.objectFit, objectPosition: cs.objectPosition, h: wrap?.getBoundingClientRect().height ?? 0,
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          wrapRect: { x: Math.round(wr?.x ?? -1), y: Math.round(wr?.y ?? -1), w: Math.round(wr?.width ?? -1), h: Math.round(wr?.height ?? -1) },
          vw: innerWidth, vh: innerHeight,
          ancestors: (() => {
            const chain = []; let el = img.parentElement;
            for (let i = 0; i < 7 && el; i++) {
              const cs = getComputedStyle(el);
              chain.push({ tag: el.tagName, cls: String(el.className || "").slice(0, 40), display: cs.display, opacity: cs.opacity, visibility: cs.visibility, x: Math.round(el.getBoundingClientRect().x), w: Math.round(el.getBoundingClientRect().width), overflow: cs.overflow });
              el = el.parentElement;
            }
            return chain;
          })(),
        };
      })()`);
      if (pub) break;
      await sleep(300);
    }
    console.log("公开页布局", JSON.stringify(pub));
    assert.ok(pub, "公开页未渲染铺满图");
    assert.equal(pub.objectFit, "contain");
    assert.notEqual(pub.objectPosition, "50% 50%", `公开页未保存显示位置：${pub.objectPosition}`);
    assert.ok(pub.h > 300, `公开页铺满图高度 ${pub.h}`);
    await sleep(1200);
    await shot("31-decor-fill-public.png");
  });

  // 清理测试用户的装饰
  await fetch(`${BASE}/backend-api/profiles/me/decor`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ decor: "" }) });
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  proc.kill();
}
console.log(`全部通过：${passed} 项`);

