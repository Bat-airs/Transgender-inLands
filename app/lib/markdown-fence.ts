/**
 * Markdown 围栏块的分类规则（安全约束：用户 HTML 一律走沙盒 iframe）。
 *
 * - ```html / ```html <高度> / ```sandbox / ```js → 沙盒渲染（独立源，脚本隔离）
 * - 其它语言 → 普通代码块（等宽字体，按纯文本转义）
 */
export type FenceKind =
  | { kind: "sandbox"; language: "html" | "js"; height?: number }
  | { kind: "code"; language: string };

const SANDBOX_LANGS = new Set(["html", "sandbox", "js"]);

export function classifyFence(header: string): FenceKind {
  const trimmed = header.trim();
  const [lang = "", heightArg = ""] = trimmed.split(/\s+/);
  const language = lang.toLowerCase();
  if (!SANDBOX_LANGS.has(language)) {
    return { kind: "code", language };
  }
  const height = Number.parseInt(heightArg, 10);
  return {
    kind: "sandbox",
    language: language === "js" ? "js" : "html",
    height: Number.isFinite(height) && height > 0 ? height : undefined,
  };
}
