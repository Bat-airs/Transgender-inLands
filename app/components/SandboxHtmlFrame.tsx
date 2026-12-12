import { useEffect, useId, useMemo, useRef, useState } from "react";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";

export interface SandboxHtmlFrameProps {
  code: string;
  language?: "html" | "js";
  /** 初始高度（px）；内容还会按真实滚动高度自适（上限 900）。 */
  initialHeight?: number;
  title?: string;
}

const MAX_HEIGHT = 900;
const MIN_HEIGHT = 80;

function clampHeight(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value) || !value) return fallback;
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(value as number)));
}

function baseCss(dark: boolean): string {
  if (dark) {
    return `html{background:#0f1115;color-scheme:dark}
body{margin:0;padding:12px;font:14px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;color:#e6e8ec;background:#0f1115;overflow:hidden}
*{box-sizing:border-box} h1,h2,h3{margin:.3em 0 .5em} p{margin:.4em 0} img{max-width:100%}
table{border-collapse:collapse} td,th{border:1px solid #30363d;padding:4px 8px} button{font:inherit}`;
  }
  return `html{background:#fff;color-scheme:light}
body{margin:0;padding:12px;font:14px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;color:#1f2328;background:#fff;overflow:hidden}
*{box-sizing:border-box} h1,h2,h3{margin:.3em 0 .5em} p{margin:.4em 0} img{max-width:100%}
table{border-collapse:collapse} td,th{border:1px solid #e3e6ea;padding:4px 8px} button{font:inherit}`;
}

/**
 * 个人主页里的 ```html / ```js 沙盒块。
 *
 * 安全边界：sandbox="allow-scripts allow-popups allow-forms"（刻意不给
 * allow-same-origin），脚本、样式全部跑在独立源里，碰不到父页面 DOM、Cookie
 * 与 localStorage；父页面只接收一条「高度」postMessage。
 */
export function SandboxHtmlFrame({
  code,
  language = "html",
  initialHeight,
  title,
}: SandboxHtmlFrameProps) {
  const theme = useTheme();
  const dark = theme.palette.mode === "dark";
  const frameId = useId();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const fallback = clampHeight(initialHeight, language === "js" ? 180 : 260);
  const [height, setHeight] = useState(fallback);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { __md?: number; id?: string; h?: number } | null;
      if (!data || data.__md !== 1 || data.id !== frameId) return;
      // 只接受本 iframe 回传的高度，避免页面上其他沙盒互相串扰
      if (event.source && frameRef.current && event.source !== frameRef.current.contentWindow) {
        return;
      }
      setHeight(clampHeight(Number(data.h), fallback));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [fallback, frameId]);

  const doc = useMemo(() => {
    const safeJs = code.replace(/<\/script/gi, "<\\/script");
    const body =
      language === "js"
        ? `<div id="app"></div><script>try{${safeJs}
}catch(e){document.body.insertAdjacentHTML("beforeend","<pre style=\\"color:#b42318;white-space:pre-wrap\\">"+String(e&&e.stack||e)+"</pre>")}</script>`
        : code;
    const resize =
      `<script>(function(){var id=${JSON.stringify(frameId)};` +
      `function send(){try{parent.postMessage({__md:1,id:id,h:document.documentElement.scrollHeight},'*')}catch(e){}}` +
      `if(window.ResizeObserver)new ResizeObserver(send).observe(document.documentElement);` +
      `window.addEventListener('load',send);send()})();<\/script>`;
    return (
      `<!doctype html><html><head><meta charset="utf-8">` +
      `<meta name="color-scheme" content="${dark ? "dark" : "light"}">` +
      `<style>${baseCss(dark)}</style></head><body>${body}${resize}</body></html>`
    );
  }, [code, language, dark, frameId]);

  return (
    <Box
      component="iframe"
      ref={frameRef}
      title={title ?? "用户自定义主页内容"}
      sandbox="allow-scripts allow-popups allow-forms"
      referrerPolicy="no-referrer"
      loading="lazy"
      srcDoc={doc}
      sx={{
        display: "block",
        width: "100%",
        height: `${height}px`,
        border: "1px solid",
        borderColor: "divider",
        borderRadius: "12px",
        bgcolor: dark ? "#0f1115" : "#fff",
        my: 1.25,
        overflow: "hidden",
      }}
    />
  );
}
