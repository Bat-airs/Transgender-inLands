import path from "node:path";

/**
 * 请求路径规范化：统一斜杠、折叠 //、解析 . 与 ..，再拿去做鉴权判断。
 *
 * 安全审计 §3：旧代码用未规范化的 pathname 判断「是否管理后台 chunk」，
 * `/assets/./ProtectedAdminWorkspace-*.js` 不匹配防护正则，却在 path.resolve 后
 * 命中真实文件 → 非管理员可下载后台 chunk。规范化必须在鉴权之前完成。
 *
 * 返回 null 表示路径不可用（非法编码 / 含 NUL）。
 */
export function normalizeRequestPath(rawPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(String(rawPath ?? ""));
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const slashed = decoded.replace(/\\/g, "/");
  const normalized = path.posix.normalize(slashed);
  const withLead = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return withLead.length > 1 ? withLead.replace(/\/+$/, "") : withLead;
}
