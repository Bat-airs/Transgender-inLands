import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequestListener } from "@react-router/node";
import {
  isProtectedAdminProdAssetPath,
  verifyAdminFromNodeRequest,
} from "./admin-asset-guard.mjs";
import { normalizeRequestPath } from "./path-guard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const clientDir = path.join(rootDir, "build/client");
const serverBuildPath = path.join(rootDir, "build/server/index.js");

const MIME_TYPES = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

function getContentType(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

// 只有「看起来就是静态资源」的路径才在缺失时直接 404。
// 注意：React Router v7 的 single-fetch 用 /xxx.data，绝不能按扩展名拦成 404。
const STATIC_EXTENSIONS = new Set(Object.keys(MIME_TYPES));

function looksLikeStaticAsset(pathname) {
  if (pathname.startsWith("/assets/") || pathname.startsWith("/build/")) return true;
  return STATIC_EXTENSIONS.has(path.extname(pathname).toLowerCase());
}

// 一遍过：所有响应都带的基础安全头（HSTS 只在反代给到 https 时加）。
function applyBaseSecurityHeaders(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-src 'self' data: blob: https:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  );
  const proto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
  if (proto === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

function sendNotFound(res) {
  res.statusCode = 404;
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end("Not Found");
}

async function tryServeStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;

  const pathname = normalizeRequestPath((req.url || "/").split("?")[0] || "/");
  if (!pathname) {
    sendNotFound(res);
    return true;
  }

  // 强制拦截受保护的管理后台主组件 chunk：非管理员直接 404（规范化后再判断）
  const isProtectedAdminChunk = isProtectedAdminProdAssetPath(pathname);
  if (isProtectedAdminChunk) {
    const allowed = await verifyAdminFromNodeRequest(req);
    if (!allowed) {
      sendNotFound(res);
      return true;
    }
  }

  const relativePath = pathname.replace(/^\/+/, "");
  if (!relativePath) return false;
  const resolved = path.resolve(clientDir, relativePath);
  if (resolved !== clientDir && !resolved.startsWith(clientDir + path.sep)) {
    sendNotFound(res);
    return true;
  }

  let stat;
  try {
    stat = await fsp.stat(resolved);
  } catch {
    // 静态资源缺失（例如浏览器缓存里的旧 hash 文件）必须回 404，
    // 不能落到 React Router：它对 /assets/* 无路由会抛错，曾把整个进程打挂。
    if (isProtectedAdminChunk || looksLikeStaticAsset(pathname)) {
      sendNotFound(res);
      return true;
    }
    return false;
  }
  if (!stat.isFile()) return false;

  res.statusCode = 200;
  res.setHeader("Content-Type", getContentType(resolved));
  res.setHeader("Content-Length", String(stat.size));
  if (isProtectedAdminChunk) {
    res.setHeader("Cache-Control", "private, no-store");
  } else if (pathname.startsWith("/assets/")) {
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  } else {
    res.setHeader("Cache-Control", "public, max-age=3600");
  }

  if (req.method === "HEAD") {
    res.end();
    return true;
  }

  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(resolved);
    stream.on("error", reject);
    stream.on("end", resolve);
    stream.pipe(res);
  });
  return true;
}

const build = await import(pathToFileURL(serverBuildPath).href);
const rrListener = createRequestListener({
  build,
  mode: process.env.NODE_ENV || "production",
});

const host = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || "3000");

const server = http.createServer(async (req, res) => {
  applyBaseSecurityHeaders(req, res);
  try {
    const handled = await tryServeStatic(req, res);
    if (!handled) {
      // 文档与 .data 响应都带用户态数据（含 accessToken），一律不缓存。
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Vary", "Cookie");
      rrListener(req, res);
    }
  } catch (err) {
    console.error("[prod-server] request error:", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  }
});

server.listen(port, host, () => {
  console.log(`[transgender-inlands] production server listening on http://${host}:${port}`);
});

// 任何单请求的异常都不应该让整站进程退出（曾因一个过期 asset 请求连续重启）。
process.on("unhandledRejection", (reason) => {
  console.error("[prod-server] unhandled rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[prod-server] uncaught exception:", err);
});
