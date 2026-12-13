import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import {
  authorizationFailureResponse,
  detailErrorResponse,
} from "~/lib/contracts/api-errors";
import { verifyProjectApiAccessTokenDetailed } from "~/lib/server/project-api-token.server";
import { backendApiBase } from "~/lib/server/auth-backend.server";

interface Target {
  scope: string | null;
  optionalScope?: string;
  path: string;
  maxBodyBytes?: number;
  binaryUpload?: boolean;
  binaryResponse?: boolean;
  sseStream?: boolean;
}

const noStore = { "Cache-Control": "private, no-store" };

function detailJson(status: number, code: string) {
  return Response.json(detailErrorResponse(code), { status, headers: noStore });
}

function authFail(reason: "missing_token" | "invalid_token" | "insufficient_scope") {
  const f = authorizationFailureResponse(reason);
  return Response.json(f.body, { status: f.status, headers: noStore });
}

export function classifyBackendRoute(parts: string[], method: string): Target | null {
  if (
    !parts.length ||
    parts.some((p) => p === "." || p === ".." || p.includes("/") || p.includes("\\"))
  ) {
    return null;
  }

  // 健康探针与站点公共只读
  if (parts.length === 1 && (parts[0] === "healthz" || parts[0] === "readyz") && method === "GET") {
    return { scope: null, path: parts[0] };
  }
  if (parts.length === 2 && parts[0] === "site" && ["config", "home", "stats"].includes(parts[1]) && method === "GET") {
    return { scope: null, path: `site/${parts[1]}` };
  }
  if (parts.length === 1 && parts[0] === "memorials" && method === "GET") {
    return { scope: null, path: "memorials" };
  }

  if (parts.length === 2 && parts[0] === "suspension" && parts[1] === "appeal" && method === "POST") {
    return { scope: "appeals:write", path: "suspension/appeal" };
  }

  // 会话与自身实时权限查询
  if (parts.length === 2 && parts[0] === "auth" && parts[1] === "permissions" && method === "GET") {
    return { scope: "sessions:read", path: "auth/permissions" };
  }
  if (parts.length === 2 && parts[0] === "auth" && parts[1] === "sessions" && ["GET", "DELETE"].includes(method)) {
    return { scope: method === "GET" ? "sessions:read" : "sessions:write", path: "auth/sessions" };
  }
  if (parts.length === 3 && parts[0] === "auth" && parts[1] === "sessions" && isProjectIdentifier(parts[2], "sess") && method === "DELETE") {
    return { scope: "sessions:write", path: `auth/sessions/${parts[2]}` };
  }

  // App 两步验证（TOTP）：status 只读，其余动作需要 sessions:write
  if (parts.length === 3 && parts[0] === "auth" && parts[1] === "totp") {
    const action = parts[2];
    if (action === "status" && method === "GET") {
      return { scope: "sessions:read", path: "auth/totp/status" };
    }
    if (["setup", "enable", "verify", "disable"].includes(action) && method === "POST") {
      return { scope: "sessions:write", path: `auth/totp/${action}` };
    }
    return null;
  }

  // 名录与个人扩展资料
  if (parts.length === 1 && parts[0] === "profiles" && method === "GET") {
    return { scope: null, optionalScope: "profiles:read", path: "profiles" };
  }
  if (parts.length === 2 && parts[0] === "profiles" && parts[1] === "me") {
    if (method === "GET") return { scope: "profiles:read", path: "profiles/me" };
    if (method === "PATCH" || method === "DELETE") return { scope: "profiles:write", path: "profiles/me" };
  }
  if (parts.length === 3 && parts[0] === "profiles" && parts[1] === "me" && parts[2] === "panic" && method === "POST") {
    return { scope: "profiles:write", path: "profiles/me/panic" };
  }
  if (parts.length === 3 && parts[0] === "profiles" && parts[1] === "me" && parts[2] === "home" && method === "PUT") {
    return { scope: "profiles:write", path: "profiles/me/home" };
  }
  if (parts.length === 3 && parts[0] === "profiles" && parts[1] === "me" && parts[2] === "decor" && method === "PUT") {
    return { scope: "profiles:write", path: "profiles/me/decor" };
  }
  if (parts.length === 4 && parts[0] === "profiles" && isProjectIdentifier(parts[1], "user") && parts[2] === "decor" && parts[3] === "messages") {
    if (method === "GET") return { scope: null, optionalScope: "profiles:read", path: `profiles/${parts[1]}/decor/messages` };
    if (method === "POST") return { scope: "social:write", path: `profiles/${parts[1]}/decor/messages` };
  }
  if (parts.length === 2 && parts[0] === "profiles" && isProjectIdentifier(parts[1], "user") && method === "GET") {
    return { scope: null, optionalScope: "profiles:read", path: `profiles/${parts[1]}` };
  }

  // 准入答题
  if (parts.length === 2 && parts[0] === "quiz" && parts[1] === "gate" && method === "GET") {
    return { scope: "quiz:read", path: "quiz/gate" };
  }
  if (parts.length === 3 && parts[0] === "quiz" && parts[1] === "gate" && parts[2] === "submissions" && method === "POST") {
    return { scope: "quiz:write", path: "quiz/gate/submissions" };
  }

  // 广场帖子、草稿、Tag、图片上传/读取、不感兴趣、举报与评论串
  if (parts.length === 1 && parts[0] === "tags" && method === "GET") {
    return { scope: null, path: "tags" };
  }
  if (parts.length === 1 && parts[0] === "files" && method === "POST") {
    // 与后端 UploadFile 的上限保持一致：音频 15MB + multipart 头部余量
    return { scope: "posts:write", path: "files", binaryUpload: true, maxBodyBytes: 16_000_000 };
  }
  if (parts.length === 2 && parts[0] === "files" && isProjectIdentifier(parts[1], "file") && method === "GET") {
    return { scope: null, path: `files/${parts[1]}`, binaryResponse: true };
  }
  if (parts.length === 1 && parts[0] === "posts") {
    if (method === "GET") return { scope: null, optionalScope: "posts:read", path: "posts" };
    if (method === "POST") return { scope: "posts:write", path: "posts" };
  }
  if (parts.length === 2 && parts[0] === "posts" && parts[1] === "drafts" && method === "GET") {
    return { scope: "posts:read", path: "posts/drafts" };
  }
  if (parts.length === 2 && parts[0] === "posts" && isProjectIdentifier(parts[1], "post")) {
    if (method === "GET") return { scope: null, optionalScope: "posts:read", path: `posts/${parts[1]}` };
    if (method === "DELETE") return { scope: "posts:write", path: `posts/${parts[1]}` };
  }
  if (parts.length === 3 && parts[0] === "posts" && isProjectIdentifier(parts[1], "post") && parts[2] === "not-interested" && ["POST", "DELETE"].includes(method)) {
    return { scope: "posts:write", path: `posts/${parts[1]}/not-interested` };
  }
  if (parts.length === 3 && parts[0] === "posts" && isProjectIdentifier(parts[1], "post") && parts[2] === "like" && ["POST", "DELETE"].includes(method)) {
    return { scope: "posts:write", path: `posts/${parts[1]}/like` };
  }
  if (parts.length === 3 && parts[0] === "posts" && isProjectIdentifier(parts[1], "post") && parts[2] === "bookmark" && ["POST", "DELETE"].includes(method)) {
    return { scope: "posts:read", path: `posts/${parts[1]}/bookmark` };
  }
  if (parts.length === 1 && parts[0] === "bookmarks" && method === "GET") {
    return { scope: "posts:read", path: "bookmarks" };
  }
  if (parts.length === 3 && parts[0] === "posts" && isProjectIdentifier(parts[1], "post") && parts[2] === "comments") {
    if (method === "GET") return { scope: null, optionalScope: "posts:read", path: `posts/${parts[1]}/comments` };
    if (method === "POST") return { scope: "posts:write", path: `posts/${parts[1]}/comments` };
  }
  if (parts.length === 4 && parts[0] === "posts" && isProjectIdentifier(parts[1], "post") && parts[2] === "comments" && isProjectIdentifier(parts[3], "cmt") && method === "DELETE") {
    return { scope: "posts:write", path: `posts/${parts[1]}/comments/${parts[3]}` };
  }
  if (parts.length === 5 && parts[0] === "posts" && isProjectIdentifier(parts[1], "post") && parts[2] === "comments" && isProjectIdentifier(parts[3], "cmt") && parts[4] === "like" && ["POST", "DELETE"].includes(method)) {
    return { scope: "posts:write", path: `posts/${parts[1]}/comments/${parts[3]}/like` };
  }
  if (parts.length === 2 && parts[0] === "users" && parts[1] === "mentions" && method === "GET") {
    return { scope: "profiles:read", path: "users/mentions" };
  }
  if (parts.length === 1 && parts[0] === "reports" && method === "POST") {
    return { scope: "social:write", path: "reports" };
  }

  // 漂流瓶
  if (parts.length === 2 && parts[0] === "meet" && parts[1] === "bottles") {
    if (method === "GET") return { scope: "meet:read", path: "meet/bottles" };
    if (method === "POST") return { scope: "meet:write", path: "meet/bottles" };
  }
  if (parts.length === 3 && parts[0] === "meet" && parts[1] === "bottles" && isProjectIdentifier(parts[2], "btl") && method === "DELETE") {
    return { scope: "meet:write", path: `meet/bottles/${parts[2]}` };
  }

  // 好友与聊天
  if (parts.length === 1 && parts[0] === "friends" && method === "GET") {
    return { scope: "social:read", path: "friends" };
  }
  if (parts.length === 1 && parts[0] === "friend-requests" && method === "POST") {
    return { scope: "social:write", path: "friend-requests" };
  }
  if (parts.length === 2 && parts[0] === "chat" && parts[1] === "conversations") {
    if (method === "GET") return { scope: "chat:read", path: "chat/conversations" };
    if (method === "POST") return { scope: "chat:write", path: "chat/conversations" };
  }
  if (parts.length === 3 && parts[0] === "chat" && parts[1] === "conversations" && isProjectIdentifier(parts[2], "conv") && method === "DELETE") {
    return { scope: "chat:write", path: `chat/conversations/${parts[2]}` };
  }
  if (parts.length === 4 && parts[0] === "chat" && parts[1] === "conversations" && isProjectIdentifier(parts[2], "conv") && parts[3] === "messages") {
    if (method === "GET") return { scope: "chat:read", path: `chat/conversations/${parts[2]}/messages` };
    if (method === "POST") return { scope: "chat:write", path: `chat/conversations/${parts[2]}/messages` };
  }
  if (parts.length === 4 && parts[0] === "chat" && parts[1] === "conversations" && isProjectIdentifier(parts[2], "conv") && parts[3] === "archive" && ["POST", "DELETE"].includes(method)) {
    return { scope: "chat:write", path: `chat/conversations/${parts[2]}/archive` };
  }
  if (parts.length === 2 && parts[0] === "chat" && parts[1] === "events" && method === "GET") {
    return { scope: "chat:read", path: "chat/events", sseStream: true };
  }

  // 鱼板币与工单
  if (parts.length === 1 && parts[0] === "coins" && method === "GET") {
    return { scope: "coins:read", path: "coins" };
  }
  if (parts.length === 2 && parts[0] === "coins" && parts[1] === "checkins" && method === "POST") {
    return { scope: "coins:write", path: "coins/checkins" };
  }
  if (parts.length === 4 && parts[0] === "coins" && parts[1] === "tasks" && isProjectIdentifier(parts[2], "task") && parts[3] === "claim" && method === "POST") {
    return { scope: "coins:write", path: `coins/tasks/${parts[2]}/claim` };
  }
  if (parts.length === 1 && parts[0] === "tickets") {
    if (method === "GET") return { scope: "tickets:read", path: "tickets" };
    if (method === "POST") return { scope: "tickets:write", path: "tickets" };
  }
  if (parts.length === 3 && parts[0] === "tickets" && isProjectIdentifier(parts[1], "tkt") && parts[2] === "close" && method === "POST") {
    return { scope: "tickets:write", path: `tickets/${parts[1]}/close` };
  }

  // 站内通知中心（REST + 实时 SSE 流，支持未过门禁成员接收系统/工单通知）
  if (parts.length === 1 && parts[0] === "notifications" && method === "GET") {
    return { scope: "profiles:read", path: "notifications" };
  }
  if (parts.length === 2 && parts[0] === "notifications" && parts[1] === "unread-count" && method === "GET") {
    return { scope: "profiles:read", path: "notifications/unread-count" };
  }
  if (parts.length === 2 && parts[0] === "notifications" && parts[1] === "events" && method === "GET") {
    return { scope: "profiles:read", path: "notifications/events", sseStream: true };
  }
  if (parts.length === 2 && parts[0] === "notifications" && parts[1] === "read-all" && method === "POST") {
    return { scope: "profiles:write", path: "notifications/read-all" };
  }
  if (parts.length === 2 && parts[0] === "notifications" && parts[1] === "read" && method === "DELETE") {
    return { scope: "profiles:write", path: "notifications/read" };
  }
  if (parts.length === 3 && parts[0] === "notifications" && isProjectIdentifier(parts[1], "noti") && parts[2] === "read" && method === "POST") {
    return { scope: "profiles:write", path: `notifications/${parts[1]}/read` };
  }
  if (parts.length === 2 && parts[0] === "notifications" && isProjectIdentifier(parts[1], "noti") && method === "DELETE") {
    return { scope: "profiles:write", path: `notifications/${parts[1]}` };
  }

  // 管理后台（严格要求 admin:read / admin:write scope）
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "overview" && method === "GET") {
    return { scope: "admin:read", path: "admin/overview" };
  }
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "notifications" && method === "POST") {
    return { scope: "admin:write", path: "admin/notifications" };
  }
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "users" && method === "GET") {
    return { scope: "admin:read", path: "admin/users" };
  }
  if (parts.length === 3 && parts[0] === "admin" && parts[1] === "users" && isProjectIdentifier(parts[2], "user") && method === "PATCH") {
    return { scope: "admin:write", path: `admin/users/${parts[2]}` };
  }
  if (parts.length === 4 && parts[0] === "admin" && parts[1] === "users" && isProjectIdentifier(parts[2], "user") && parts[3] === "roles" && method === "PUT") {
    return { scope: "admin:write", path: `admin/users/${parts[2]}/roles` };
  }
  if (parts.length === 3 && parts[0] === "admin" && parts[1] === "rbac" && parts[2] === "roles" && method === "GET") {
    return { scope: "admin:read", path: "admin/rbac/roles" };
  }
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "reports" && method === "GET") {
    return { scope: "admin:read", path: "admin/reports" };
  }
  if (parts.length === 3 && parts[0] === "admin" && parts[1] === "reports" && isProjectIdentifier(parts[2], "rpt") && method === "PATCH") {
    return { scope: "admin:write", path: `admin/reports/${parts[2]}` };
  }
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "tickets" && method === "GET") {
    return { scope: "admin:read", path: "admin/tickets" };
  }
  if (parts.length === 4 && parts[0] === "admin" && parts[1] === "tickets" && isProjectIdentifier(parts[2], "tkt") && parts[3] === "replies" && method === "POST") {
    return { scope: "admin:write", path: `admin/tickets/${parts[2]}/replies` };
  }
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "config") {
    if (method === "GET") return { scope: "admin:read", path: "admin/config" };
    if (method === "PUT") return { scope: "admin:write", path: "admin/config" };
  }
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "coin-tasks") {
    if (method === "GET") return { scope: "admin:read", path: "admin/coin-tasks" };
    if (method === "POST") return { scope: "admin:write", path: "admin/coin-tasks", maxBodyBytes: 20_000 };
  }
  if (parts.length === 3 && parts[0] === "admin" && parts[1] === "coin-tasks" && isProjectIdentifier(parts[2], "task") && method === "PATCH") {
    return { scope: "admin:write", path: `admin/coin-tasks/${parts[2]}` };
  }
  if (parts.length === 2 && parts[0] === "admin" && parts[1] === "quiz" && method === "GET") {
    return { scope: "admin:read", path: "admin/quiz" };
  }
  if (parts.length === 3 && parts[0] === "admin" && parts[1] === "quiz" && isProjectIdentifier(parts[2], "qst") && method === "PATCH") {
    return { scope: "admin:write", path: `admin/quiz/${parts[2]}` };
  }

  return null;
}

async function proxy(request: Request, splat: string) {
  const parts = splat.split("/").filter(Boolean);
  const target = classifyBackendRoute(parts, request.method);
  if (!target) {
    return detailJson(404, "not_found");
  }

  const authHeader = request.headers.get("authorization");
  let forwardAuth: string | null = null;
  if (target.scope || (target.optionalScope && authHeader)) {
    const check = await verifyProjectApiAccessTokenDetailed(
      authHeader,
      target.scope ?? target.optionalScope!,
    );
    if (!check.ok) {
      return authFail(check.reason);
    }
    forwardAuth = authHeader;
  }

  let body: BodyInit | undefined;
  let contentType: string | undefined;
  if (["POST", "PUT", "PATCH"].includes(request.method)) {
    const maxBytes = target.maxBodyBytes ?? 2_000_000;
    if (target.binaryUpload) {
      const buf = new Uint8Array(await request.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        return detailJson(413, "request_too_large");
      }
      body = buf;
      contentType = request.headers.get("content-type") ?? undefined;
    } else {
      const text = await request.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) {
        return detailJson(413, "request_too_large");
      }
      body = text;
      contentType = "application/json";
    }
  }

  try {
    const reqUrl = new URL(request.url);
    const upstream = new URL(target.path, backendApiBase());
    upstream.search = reqUrl.search;

    const response = await fetch(upstream, {
      method: request.method,
      headers: {
        Accept: target.sseStream
          ? "text/event-stream"
          : target.binaryResponse
            ? "*/*"
            : "application/json",
        ...(contentType ? { "Content-Type": contentType } : {}),
        ...(forwardAuth ? { Authorization: forwardAuth } : {}),
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal: target.sseStream
        ? request.signal
        : AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
    });

    if (target.sseStream && response.ok && response.body) {
      return new Response(response.body, {
        status: response.status,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }

    if (target.binaryResponse && response.ok) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      return new Response(bytes, {
        status: response.status,
        headers: {
          "Content-Type": response.headers.get("Content-Type") ?? "application/octet-stream",
          "Cache-Control": response.headers.get("Cache-Control") ?? "public, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const payload = await response.text();
    const retryAfter = response.headers.get("Retry-After");
    const requiredAction = response.headers.get("X-Required-Action");
    return new Response(payload, {
      status: response.status,
      headers: {
        ...noStore,
        "Content-Type": "application/json; charset=utf-8",
        ...(retryAfter ? { "Retry-After": retryAfter } : {}),
        ...(requiredAction ? { "X-Required-Action": requiredAction } : {}),
      },
    });
  } catch {
    return detailJson(502, "backend_unavailable");
  }
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  return proxy(request, params["*"] ?? "");
}

export async function action({ request, params }: ActionFunctionArgs) {
  return proxy(request, params["*"] ?? "");
}
