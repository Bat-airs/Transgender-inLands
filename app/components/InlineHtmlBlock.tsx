import { useEffect, useRef } from "react";
import Box from "@mui/material/Box";

/**
 * 个人主页里的「普通 HTML 块」：```html 围栏（不带高度参数）。
 *
 * 与沙盒（SandboxHtmlFrame）的区别：
 * - 直接内联在站点 DOM 里，跟随站点的亮/暗主题与排版；
 * - 脚本一律不执行：客户端用 DOMParser 做白名单清洗后再写 innerHTML；
 * - SSR 阶段不渲染内容（输出空挂载点），由客户端 hydrate 后填充，避免把
 *   未清洗的 HTML 交给 React 服务端渲染。
 */

const ALLOWED_TAGS = new Set([
  "div", "span", "p", "br", "hr", "b", "strong", "i", "em", "u", "s", "del", "ins",
  "small", "sub", "sup", "mark", "h1", "h2", "h3", "h4", "h5", "h6",
  "ul", "ol", "li", "dl", "dt", "dd", "blockquote", "pre", "code", "kbd", "samp",
  "a", "img", "figure", "figcaption", "section", "article", "header", "footer",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "colgroup", "col",
  "details", "summary", "abbr", "cite", "q", "time",
]);

const ALLOWED_ATTRS = new Set([
  "style", "class", "id", "title", "align", "width", "height", "src", "srcset",
  "href", "alt", "target", "rel", "colspan", "rowspan", "scope", "open", "datetime",
]);

function isSafeUrl(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  if (!v) return false;
  if (v.startsWith("/")) return !v.startsWith("//");
  if (v.startsWith("#") || v.startsWith("./") || v.startsWith("../")) return true;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** 白名单清洗：危险容器整体删除，未知标签去壳保留文本，事件属性/危险 URL 移除。 */
export function sanitizeInlineHtml(raw: string): string {
  if (typeof window === "undefined" || typeof DOMParser === "undefined") return "";
  const doc = new DOMParser().parseFromString(`<div data-md-root>${raw}</div>`, "text/html");
  const root = doc.querySelector("[data-md-root]");
  if (!root) return "";

  root
    .querySelectorAll("script,style,iframe,object,embed,form,meta,link,base,title,head,textarea,select,input,button,svg,math")
    .forEach((el) => el.remove());

  const walk = (parent: Element) => {
    Array.from(parent.children).forEach((child) => {
      const tag = child.tagName.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        // 不在白名单：把子节点提升上来保留文本，去掉标签本身
        child.replaceWith(...Array.from(child.childNodes));
        return;
      }
      Array.from(child.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase();
        if (name.startsWith("on") || !ALLOWED_ATTRS.has(name)) {
          child.removeAttribute(attr.name);
          return;
        }
        if ((name === "href" || name === "src" || name === "srcset") && !isSafeUrl(attr.value)) {
          child.removeAttribute(attr.name);
        }
      });
      walk(child);
    });
  };
  walk(root);
  return root.innerHTML;
}

export function InlineHtmlBlock({ code }: { code: string }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    ref.current.innerHTML = sanitizeInlineHtml(code);
    return () => {
      if (ref.current) ref.current.innerHTML = "";
    };
  }, [code]);

  return (
    <Box
      ref={ref}
      className="inline-html-block"
      sx={{
        my: 1,
        lineHeight: 1.65,
        wordBreak: "break-word",
        "& p": { my: 0.75 },
        "& img": { maxWidth: "100%", height: "auto", borderRadius: "8px" },
        "& a": { color: "primary.main" },
        "& pre": {
          p: 1.25,
          borderRadius: "8px",
          bgcolor: "action.hover",
          overflowX: "auto",
          fontSize: "0.84rem",
        },
        "& code": {
          px: 0.4,
          py: 0.1,
          borderRadius: "4px",
          bgcolor: "action.hover",
          fontSize: "0.88em",
        },
        "& table": { borderCollapse: "collapse", my: 1 },
        "& td, & th": { border: "1px solid", borderColor: "divider", px: 1, py: 0.5 },
        "& h1, & h2, & h3, & h4": { mt: 1.5, mb: 0.5, lineHeight: 1.3 },
      }}
    />
  );
}
