import createCache, { type EmotionCache } from "@emotion/cache";
import { COLOR_THEMES } from "./presets";

let clientEmotionCache: EmotionCache | null = null;

/**
 * 服务端渲染使用轻量 Emotion Cache：
 * - 设置 compat = true 并跳过服务端 stylis 编译与规则返回，使 SSR HTML 不再内联几十至数百 KB 的
 *   <style data-emotion> 标签（类似 ChatGPT Web App 的精简语义 HTML 响应）；
 * - 仍保留完全一致的 css-<hash> 类名计算，客户端水合时由浏览器端 Cache 通过 CSSOM 注入真实主题样式，
 *   DOM 结构前后端完全一致，无 Hydration Mismatch。
 */
export function createServerEmotionCache(): EmotionCache {
  const cache = createCache({ key: "css" });
  cache.compat = true;
  cache.insert = (_selector, serialized, _sheet, shouldCache) => {
    if (shouldCache) {
      cache.inserted[serialized.name] = true;
    }
    return undefined;
  };
  return cache;
}

export function getEmotionCache(): EmotionCache {
  if (typeof document === "undefined") {
    return createServerEmotionCache();
  }
  if (!clientEmotionCache) {
    clientEmotionCache = createCache({ key: "css" });
  }
  return clientEmotionCache;
}

/**
 * 极小首屏预绘制脚本（置于 <head> 中，约 700 字节）：
 * 1. 在浏览器首次绘制前读取 localStorage / 系统深浅色偏好，立刻把 <html> 背景色与 color-scheme
 *    设为当前用户真实主题底色（杜绝深色主题白屏闪屏与默认主题突变）；
 *    手机/套壳环境（UA 含 Android / MtfInlandsAndroid 等）无本地偏好时默认 mtf-night 深色。；
 * 2. 在 <html> 挂上 data-ssr-hydrating="1"，配合 ssr-base.css 暂时隐藏未注样式的 body
 *    （杜绝图二的无样式 FOUC 裸奔画面）；
 * 3. 客户端 WorkspaceThemeProvider 完成真实主题样式同步注入后，立刻移除该标记并一次性呈现完整页面；
 *    同时内置 3 秒兜底释放，禁用 JS 时脚本不执行也不会锁死页面。
 */
export const THEME_PREPAINT_SCRIPT = (() => {
  const paletteMap: Record<string, [string, "l" | "d"]> = {};
  for (const theme of COLOR_THEMES) {
    paletteMap[theme.id] = [theme.paper, theme.mode === "dark" ? "d" : "l"];
  }
  const mapJson = JSON.stringify(paletteMap);
  return `(function(){var d=document.documentElement,m=${mapJson},k="";try{k=localStorage.getItem("tr-theme")||"";if(!k){var g=localStorage.getItem("inlands:theme-mode");if(g==="dark")k="github-dark";else if(g==="light")k="github-light";}}catch(e){}if(!k||k==="auto"||!m[k]){var mobile=/MtfInlandsAndroid|Android|iPhone|iPad|Mobile/i.test(navigator.userAgent||"");k=mobile?"mtf-night":(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"github-dark":"github-light");}var p=m[k]||["#f6f8fa","l"];d.style.backgroundColor=p[0];d.style.colorScheme=p[1]==="d"?"dark":"light";d.setAttribute("data-ssr-hydrating","1");window.__inlandsRevealTimer=setTimeout(function(){d.removeAttribute("data-ssr-hydrating");},3000);})();`;
})();
