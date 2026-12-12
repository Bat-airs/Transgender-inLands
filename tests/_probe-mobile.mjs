import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://127.0.0.1:8787";
const PORT = Number(process.env.MOBILE_CDP_PORT || 9444);
const outDir = path.resolve("tests/.shots");
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const proc = spawn(
  CHROME,
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(outDir, ".profile-mobile-probe")}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--hide-scrollbars",
    "about:blank",
  ],
  { stdio: "ignore" },
);

async function pageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page;
    } catch {
      /* not ready */
    }
    await sleep(200);
  }
  throw new Error("chrome not ready");
}

const page = await pageTarget();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve);
  ws.addEventListener("error", reject);
});
let id = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  const p = pending.get(msg.id);
  if (p) {
    pending.delete(msg.id);
    msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const myId = ++id;
    pending.set(myId, { resolve, reject });
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
const evaluate = async (expression) => {
  const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text);
  return res.result?.value;
};

async function audit(url, file, width) {
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await send("Page.navigate", { url });
  await sleep(4500);
  const info = await evaluate(`(() => {
    const vw = window.innerWidth;
    const sw = document.documentElement.scrollWidth;
    const wide = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > vw + 1 || r.left < -1) {
        const cls = (el.className && String(el.className).split(' ').slice(0, 3).join('.')) || '';
        wide.push({ tag: el.tagName.toLowerCase(), cls: cls.slice(0, 90), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) });
      }
    }
    return { vw, sw, overflow: sw > vw, wide: wide.slice(0, 25) };
  })()`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(outDir, file), Buffer.from(shot.data, "base64"));
  console.log(`\n=== ${url} @${width}px ===`);
  console.log(JSON.stringify(info, null, 1));
}

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await audit(`${BASE}/`, "m-probe-home.png", 390);
  await audit(`${BASE}/login`, "m-probe-login.png", 390);
} finally {
  try {
    ws.close();
  } catch {
    /* ignore */
  }
  proc.kill();
}
