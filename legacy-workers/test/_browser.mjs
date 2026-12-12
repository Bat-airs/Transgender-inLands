// 浏览器测试的共用底座。
//
// 以前每个 test/*-ui.mjs 都自己 spawn Chrome + 手搓 CDP 消息循环（36 份），
// 每份都要自己处理「headless 后台标签被冻结 → Runtime.evaluate 永不返回」。
// 现在统一走这里：Playwright 起浏览器并管好节流参数，测试里仍然拿 develop 期的
// send/sendS/evaluate 接口，主体代码一行不用改。
//
// 用法（每个套件开头）：
//   import { launch, newPage, ok, waitFor, shot, sleep } from './_browser.mjs';
//   const { chrome, errors } = await launch('gaterun');     // 自动挑空闲端口，起 Chrome
//   const page = await newPage();                            // 切到一个空白页
//   await page.sendS('Page.navigate', { url: BASE + '/' });
//   await page.evaluate("document.title");
//
// 退出前调 await closeAll()（或直接 process.exit —— 它挂了 exit 钩子自己收尾）。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 断言计数（各套件共用一份） ---------- */
let okN = 0, badN = 0;
export const counts = () => ({ ok: okN, bad: badN });
export const resetCounts = () => { okN = 0; badN = 0; };
export const ok = (name, cond, extra = '') => {
  if (cond) { okN++; console.log('  ok  ' + name); }
  else { badN++; console.log('  FAIL ' + name + ' ' + extra); }
};
// 套件末尾统一调用：打印汇总并按失败数给退出码
export const summary = () => {
  console.log(`\n${okN} passed, ${badN} failed`);
  return badN ? 1 : 0;
};

/* ---------- 浏览器 ---------- */

const launched = [];

/**
 * 起一个 Chrome。参数叫 label（以前是 profile 前缀），保留旧签名 launch(label)。
 * 返回 { chrome, errors, browser, context }：
 *  - chrome：兼容旧代码里的 chrome.kill()
 *  - errors：页面未捕获异常数组，旧套件直接 errors.length === 0 判断
 */
export async function launch(label = 'tr-test', opts = {}) {
  // 共享 context 模式（TR_SHARED_CONTEXT=1）：所有页面同源同存储，跨标签页同步才成立；
  // 代价是 headless 下后台页会被冻结，evaluate 随机卡几十秒。
  // 默认仍走共享 context —— 因为「跨标签页同步」本身就是被测行为，
  // 用独立 context 测它等于没测。卡死问题由 newPage 里的焦点仿真 + 超时兜底处理。
  const shared = opts.sharedContext ?? (process.env.TR_SHARED_CONTEXT !== '0');
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: opts.headless ?? true,
    args: [
      '--no-sandbox', '--disable-gpu', '--window-size=1280,1000',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
      ...(opts.args || []),
    ],
  });
  const viewport = { width: 1280, height: 1000, ...(opts.viewport || {}) };
  const context = await browser.newContext({ viewport, ...(opts.context || {}) });

  const errors = [];
  const pages = [];

  const chrome = {
    async kill() { try { await browser.close(); } catch {} },
    process: { kill() {} },
    on() {}, once() {}, stderr: { on() {} },
  };

  const entry = { browser, context, errors, pages, chrome, viewport, shared };
  launched.push(entry);
  return entry;
}

/* 进程退出时兜底关掉浏览器，避免残留 chrome.exe */
let hookInstalled = false;
function installExitHook() {
  if (hookInstalled) return;
  hookInstalled = true;
  const close = () => { for (const e of launched) { try { e.browser.close(); } catch {} } };
  process.on('exit', close);
  process.on('SIGINT', () => { close(); process.exit(130); });
  process.on('SIGTERM', () => { close(); process.exit(143); });
}

/**
 * 新开一个标签页，返回带旧接口的对象：
 *   s(method, params)        当前页会话上的 CDP（等价旧的 sendS）
 *   sendS(method, params)    同上
 *   send(method, params)     浏览器级 CDP（等价旧的 send，Target.* 用）
 *   evaluate(expr) / ev(expr) 在页面里求值，返回 by value
 *   close() / focus()        关标签 / 置前（focus 现在是空操作，Playwright 不需要）
 */
export async function newPage(entry) {
  if (!entry) { entry = launched[launched.length - 1]; if (!entry) throw new Error('先 launch() 再 newPage()'); }
  installExitHook();
  const { browser, errors } = entry;

  // 共享 context：所有页面同源同存储，跨标签页同步（storage 事件）才成立。
  // 代价是第三个页面起后台页会被冻结、evaluate 要等解冻（实测 3～35 s，
  // 纯 Playwright 一样）——所以超时放宽到 120 s，把「慢」和「死」区分开。
  const context = entry.shared ? entry.context : await browser.newContext({ viewport: entry.viewport });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e?.stack || e?.message || String(e)));
  const cdp = await context.newCDPSession(page);

  const sessionReady = [];
  for (const d of ['Page', 'Runtime', 'Network', 'DOM']) sessionReady.push(cdp.send(`${d}.enable`).catch(() => {}));
  await Promise.all(sessionReady);
  // 关键：headless 里被切到后台的标签页渲染进程会被冻结，之后对它的
  // Runtime.evaluate 会一直不返回。Playwright 的默认参数只关掉了「计时器节流」，
  // 挡不住冻结，所以还得显式打开焦点仿真——每个 target 都按前台对待。
  // （这正是老代码在各套件里各自抄了一遍的那一招，现在集中在这里。）
  cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});

  const s = (method, params = {}) => cdp.send(method, params);
  // 求值优先走 Playwright 的 page.evaluate：它自己管渲染进程的等待与重试，
  // 比裸 CDP Runtime.evaluate 稳（裸 CDP 在后台页冻结时会一直吊着）。
  // 「Execution context was destroyed」是导航换页时的瞬态，重试即可，不当失败。
  const EVAL_TIMEOUT = +(process.env.TR_EVAL_TIMEOUT_MS || 120000);
  const evaluate = async expr => {
    const where = new Error('evaluate 超时').stack;
    for (let attempt = 0; attempt < 3; attempt++) {
      let timer;
      try {
        return await Promise.race([
          page.evaluate(expr),
          new Promise((_, rej) => {
            timer = setTimeout(() => {
              rej(new Error(`evaluate 超时 ${EVAL_TIMEOUT}ms，表达式：${String(expr).slice(0, 120)}\n${where}`));
            }, EVAL_TIMEOUT);
          }),
        ]);
      } catch (e) {
        const transient = /Execution context was destroyed|Cannot find context|Target closed|navigat/i.test(e?.message || '');
        if (!transient || attempt === 2) throw e;
        await sleep(400);
      } finally { clearTimeout(timer); }
    }
  };

  const api = {
    page, cdp, entry,
    s, sendS: s,
    evaluate, ev: evaluate,
    async close() { try { await page.close(); } catch {} },
    // 老套件在多标签页场景里靠它把目标标签置前；headless 下这一步对
    // 「后台页冻结」有实际作用，不要改成空操作。
    async focus() { try { await page.bringToFront(); } catch {} },
    async reload() { await page.reload(); },
    async goto(url, waitMs = 0) {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      if (waitMs) await sleep(waitMs);
    },
  };
  entry.pages.push(api);
  api.ws = wsShim(api);
  return api;
}

/**
 * 兼容垫片：老套件在样板之后还会写
 *   ws.addEventListener('message', e => { … m.method === 'Runtime.exceptionThrown' … })
 * 样板删掉后 ws 就没了。返回一个假 ws，把这些监听接到 CDP 会话上。
 * 只支持 addEventListener('message')，够老套件用。
 */
export function wsShim(api) {
  const listeners = [];
  api.cdp.on('Runtime.exceptionThrown', p => {
    const msg = { method: 'Runtime.exceptionThrown', params: p };
    for (const fn of listeners) fn({ data: JSON.stringify(msg) });
  });
  api.cdp.on('Runtime.consoleAPICalled', p => {
    const msg = { method: 'Runtime.consoleAPICalled', params: p };
    for (const fn of listeners) fn({ data: JSON.stringify(msg) });
  });
  api.cdp.on('Network.requestWillBeSent', p => {
    const msg = { method: 'Network.requestWillBeSent', params: p };
    for (const fn of listeners) fn({ data: JSON.stringify(msg) });
  });
  return {
    addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
    removeEventListener(type, fn) {
      if (type !== 'message') return;
      const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1);
    },
    send() {}, close() {},
  };
}

/* 把一个「url 或表达式」统一成页面导航 */
export async function navigate(api, url, waitMs = 1800) {
  const full = /^https?:\/\//.test(url) ? url : (process.env.BASE || 'http://127.0.0.1:8787') + url;
  await api.s('Page.navigate', { url: full });
  if (waitMs) await sleep(waitMs);
}

/* ---------- 等待 / 截图 ---------- */

/**
 * 轮询一个表达式直到为真。兼容两种旧签名：
 *   waitFor(expr, ms)           —— 在最后 newPage 出来的页面上轮询
 *   waitFor(evFn, expr, ms)     —— theme.mjs 用的形式
 */
export async function waitFor(a, b, c) {
  let expr, ms = 8000, ev = null;
  if (typeof a === 'function') { ev = a; expr = b; ms = c ?? 8000; }
  else { expr = a; ms = b ?? 8000; }
  if (!ev) {
    const last = launched[launched.length - 1]?.pages?.at(-1);
    if (!last) throw new Error('waitFor 前先 newPage()');
    ev = last.evaluate;
  }
  for (let t = 0; t < ms; t += 200) {
    if (await ev(expr).catch(() => false)) return true;
    await sleep(200);
  }
  return false;
}

/**
 * 整页截图到 test/<name>。兼容两种旧签名：
 *   shot(api, name)   —— theme.mjs 风格
 *   shot(name)        —— 大部分套件风格（用最后一个 newPage）
 */
export async function shot(a, b) {
  let api, name;
  if (typeof a === 'string') { name = a; api = launched[launched.length - 1]?.pages?.at(-1); }
  else { api = a; name = b; }
  if (!api) throw new Error('shot 前先 newPage()');
  const { cssContentSize } = await api.s('Page.getLayoutMetrics');
  const clip = {
    x: 0, y: 0,
    width: Math.ceil(+cssContentSize.width) || 1280,
    height: Math.min(Math.ceil(+cssContentSize.height) || 1000, 3600),
    scale: 1,
  };
  const { data } = await api.s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
  fs.mkdirSync(path.dirname(path.join('test', name)), { recursive: true });
  fs.writeFileSync(path.join('test', name), Buffer.from(data, 'base64'));
}

/* 收尾：关掉所有开过的浏览器 */
export async function closeAll() {
  for (const e of launched.splice(0)) { try { await e.browser.close(); } catch {} }
}

export { CHROME };
