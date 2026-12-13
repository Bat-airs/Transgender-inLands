// 用无头 Chrome 打开一个页面，截图并回收控制台/CSP 报错。
// 用法：node tests/verify-page.mjs <url> <out.png> ["<JS 表达式>"]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CHROME =
  process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const URL_ARG = process.argv[2];
const OUT = process.argv[3] || "tests/.shots/verify.png";
const EXPR = process.argv[4] || "";
const PORT = Number(process.env.CDP_PORT || 9334);
const PROFILE_DIR = path.resolve(".chrome-verify");

fs.mkdirSync(path.dirname(OUT), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--hide-scrollbars",
    "--window-size=1280,1800",
    URL_ARG,
  ],
  { stdio: "ignore" },
);

let ws;
let nextId = 1;
const pending = new Map();
const consoleLines = [];

function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function waitForTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      /* chrome 还没起来 */
    }
    await sleep(250);
  }
  throw new Error("Chrome CDP 没起来");
}

try {
  const page = await waitForTarget();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
      return;
    }
    if (msg.method === "Runtime.consoleAPICalled") {
      consoleLines.push(
        `${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`,
      );
    }
    if (msg.method === "Log.entryAdded") {
      consoleLines.push(`${msg.params.entry.level}: ${msg.params.entry.text}`);
    }
  });

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.navigate", { url: URL_ARG });
  await sleep(4500);

  if (EXPR) {
    const result = await send("Runtime.evaluate", {
      expression: EXPR,
      returnByValue: true,
      awaitPromise: true,
    });
    console.log("EVAL:", JSON.stringify(result.result?.value ?? result.result));
  }

  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(OUT, Buffer.from(shot.data, "base64"));
  console.log("SHOT:", OUT, fs.statSync(OUT).size, "bytes");

  const relevant = consoleLines.filter((line) =>
    /Content Security Policy|Refused|error|Error|failed|Failed/.test(line),
  );
  if (relevant.length) {
    console.log("CONSOLE:");
    for (const line of relevant.slice(0, 20)) console.log("  ", line);
  } else {
    console.log("CONSOLE: (no errors)");
  }
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  chrome.kill();
}
