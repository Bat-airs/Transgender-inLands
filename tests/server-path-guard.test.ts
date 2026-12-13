// 安全审计 §3 的回归：路径规范化必须发生在管理 chunk 鉴权之前。
import { describe, expect, it } from "vitest";

import { normalizeRequestPath } from "../server/path-guard.mjs";
import { isProtectedAdminProdAssetPath } from "../server/admin-asset-guard.mjs";

describe("normalizeRequestPath", () => {
  it("把 /assets/./Protected... 折叠成 /assets/Protected...", () => {
    expect(normalizeRequestPath("/assets/./ProtectedAdminWorkspace-abc.js")).toBe(
      "/assets/ProtectedAdminWorkspace-abc.js",
    );
  });

  it("折叠重复斜杠", () => {
    expect(normalizeRequestPath("//assets/ProtectedAdminWorkspace-abc.js")).toBe(
      "/assets/ProtectedAdminWorkspace-abc.js",
    );
  });

  it("把反斜杠当斜杠（浏览器/Windows 语义）", () => {
    expect(normalizeRequestPath("/assets\\ProtectedAdminWorkspace-abc.js")).toBe(
      "/assets/ProtectedAdminWorkspace-abc.js",
    );
  });

  it("消掉 ../ 穿越", () => {
    expect(normalizeRequestPath("/assets/../etc/passwd")).toBe("/etc/passwd");
  });

  it("非法编码返回 null", () => {
    expect(normalizeRequestPath("/assets/%E0%A4%A")).toBeNull();
  });
});

describe("规范化后再鉴权", () => {
  it("所有绕过写法规范化后都会命中受保护路径", () => {
    const bypasses = [
      "/assets/./ProtectedAdminWorkspace-x.js",
      "//assets/ProtectedAdminWorkspace-x.js",
      "/assets//ProtectedAdminWorkspace-x.js",
      "/assets/sub/../ProtectedAdminWorkspace-x.js",
      "/assets\\ProtectedAdminWorkspace-x.js",
    ];
    for (const raw of bypasses) {
      const normalized = normalizeRequestPath(raw);
      expect(normalized, raw).not.toBeNull();
      expect(isProtectedAdminProdAssetPath(normalized!), raw).toBe(true);
    }
  });

  it("普通静态资源不会被误判为受保护", () => {
    expect(isProtectedAdminProdAssetPath(normalizeRequestPath("/assets/u._userId-abc.js")!)).toBe(false);
    expect(isProtectedAdminProdAssetPath(normalizeRequestPath("/logo.png")!)).toBe(false);
  });
});
