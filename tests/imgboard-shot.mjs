// 图片板效果截图：把演示图用不同 {w,align} 放上 admin 主页，亮/暗各截一张，完成后恢复原内容
// 用法：node tests/imgboard-shot.mjs
import { mtfSession } from "./mtf-session.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://127.0.0.1:8787";
const CHROME =
  process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.SHOT_CDP_PORT || 9335);
const OUT = path.resolve("tests/.shots");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

const session = await mtfSession(BASE);
const { token: accessToken, userId } = session;
const auth = { Authorization: `Bearer ${accessToken}` };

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
