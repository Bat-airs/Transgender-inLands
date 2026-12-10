// 测试专用：给所有 node fetch 加 x-dev-admin 头。
// 只在本地 DEV_MODE=1 的 wrangler dev 上被识别（src/admin.js 里），线上 DEV_MODE=0 完全忽略。
const origFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const headers = { ...(init.headers || {}), 'x-dev-admin': '1' };
  return origFetch(input, { ...init, headers });
};
