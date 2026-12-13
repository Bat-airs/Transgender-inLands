// 安全回归：用户 HTML 只能进沙盒 iframe，任何 ```html 变体都不允许走内联渲染。
import { describe, expect, it } from "vitest";

import { classifyFence } from "~/lib/markdown-fence";

describe("classifyFence", () => {
  it.each([
    ["html", "html", undefined],
    ["html 300", "html", 300],
    ["html  480", "html", 480],
    ["sandbox", "html", undefined],
    ["js", "js", undefined],
    ["HTML", "html", undefined],
    ["HTML 420", "html", 420],
  ])("```%s 一律走沙盒", (header, language, height) => {
    expect(classifyFence(header)).toEqual({ kind: "sandbox", language, height });
  });

  it.each(["ts", "typescript", "bash", "json", "", "text"])(
    "```%s 是普通代码块",
    (header) => {
      expect(classifyFence(header).kind).toBe("code");
    },
  );

  it("非法高度按未指定处理（仍走沙盒）", () => {
    expect(classifyFence("html abc")).toEqual({ kind: "sandbox", language: "html", height: undefined });
    expect(classifyFence("html -5")).toEqual({ kind: "sandbox", language: "html", height: undefined });
  });
});
