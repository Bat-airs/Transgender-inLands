import { businessErrorCodeFromDetail } from "~/lib/contracts/api-errors";

export interface FieldValidationError {
  field: string;
  location: string;
  code: string;
  message: string;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail: string,
    public readonly retryAfterMs: number | null = null,
    public readonly fieldErrors: FieldValidationError[] = [],
    public readonly type: string | null = null,
    public readonly param: string | null = null,
  ) {
    super(detail || code);
  }
}

export interface TokenIdentity {
  userId: string;
  sessionId: string;
}

let cachedToken: string | null = null;
let cachedIdentity: TokenIdentity | null = null;
let tokenGeneration = 0;
let inflightRefresh: Promise<string> | null = null;
const sessionExpiredListeners = new Set<() => void>();

export function onClientSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function notifyClientSessionExpired() {
  for (const listener of sessionExpiredListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

export function setClientAccessToken(
  token: string | null,
  identity: TokenIdentity | null = null,
) {
  if (
    cachedToken === token &&
    cachedIdentity?.userId === identity?.userId &&
    cachedIdentity?.sessionId === identity?.sessionId
  ) {
    return;
  }
  tokenGeneration += 1;
  cachedToken = token;
  cachedIdentity = identity;
  inflightRefresh = null;
}

export function clearClientAccessToken() {
  tokenGeneration += 1;
  cachedToken = null;
  cachedIdentity = null;
  inflightRefresh = null;
}

export function getClientAccessToken(): string | null {
  return cachedToken;
}

export async function ensureClientAccessToken(force = false): Promise<string> {
  return refreshSessionToken(force);
}

async function refreshSessionToken(force = false): Promise<string> {
  if (!force && cachedToken) return cachedToken;
  if (inflightRefresh) return inflightRefresh;

  const gen = tokenGeneration;
  inflightRefresh = (async () => {
    const res = await fetch("/api/auth/session", {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) {
      throw new ApiClientError(res.status, "session_refresh_failed", "会话续签失败");
    }
    const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const user =
      raw?.user && typeof raw.user === "object"
        ? (raw.user as Record<string, unknown>)
        : null;
    const nextToken = raw?.accessToken;
    const nextUserId = user?.user_id;
    const nextSessionId = raw?.session_id;
    if (
      typeof nextToken !== "string" ||
      nextToken.split(".").length !== 3 ||
      typeof nextUserId !== "string" ||
      typeof nextSessionId !== "string"
    ) {
      clearClientAccessToken();
      notifyClientSessionExpired();
      throw new ApiClientError(401, "sign_in_required", "登录状态已过期，请重新登录");
    }
    if (
      cachedIdentity &&
      (cachedIdentity.userId !== nextUserId ||
        cachedIdentity.sessionId !== nextSessionId)
    ) {
      throw new ApiClientError(401, "session_changed", "登录会话已切换，请刷新页面");
    }
    if (gen !== tokenGeneration) {
      throw new ApiClientError(401, "session_changed", "登录状态已变更");
    }
    cachedToken = nextToken;
    cachedIdentity = { userId: nextUserId, sessionId: nextSessionId };
    return nextToken;
  })().finally(() => {
    inflightRefresh = null;
  });

  return inflightRefresh;
}

function parseError(
  status: number,
  parsed: unknown,
  retryAfterHeader: string | null,
): ApiClientError {
  const retrySec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  const retryAfterMs =
    Number.isFinite(retrySec) && retrySec >= 0 ? retrySec * 1000 : null;

  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const rawErrors = Array.isArray(obj.errors)
      ? obj.errors.filter(
          (e): e is FieldValidationError =>
            Boolean(e) &&
            typeof e === "object" &&
            typeof (e as Record<string, unknown>).field === "string" &&
            typeof (e as Record<string, unknown>).message === "string",
        )
      : [];
    if (obj.error && typeof obj.error === "object") {
      const e = obj.error as Record<string, unknown>;
      const code = typeof e.code === "string" ? e.code : "request_failed";
      const message = typeof e.message === "string" ? e.message : code;
      const errType = typeof e.type === "string" ? e.type : null;
      const errParam = typeof e.param === "string" ? e.param : null;
      return new ApiClientError(status, code, message, retryAfterMs, rawErrors, errType, errParam);
    }
    if (typeof obj.detail === "string") {
      const code =
        rawErrors.length > 0
          ? "validation_error"
          : (businessErrorCodeFromDetail(obj.detail) ?? "request_failed");
      return new ApiClientError(status, code, obj.detail, retryAfterMs, rawErrors);
    }
  }
  return new ApiClientError(status, "request_failed", "请求失败", retryAfterMs);
}

export async function backendRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    authenticated?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const authenticated = options.authenticated ?? true;
  const cleanPath = path.replace(/^\/+/, "");

  for (let attempt = 0; attempt < 2; attempt++) {
    const bearer = authenticated ? await refreshSessionToken(attempt === 1) : null;
    const res = await fetch(`/backend-api/${cleanPath}`, {
      method,
      headers: {
        Accept: "application/json",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    });

    if (res.status === 401 && authenticated && attempt === 0) {
      if (cachedToken === bearer) cachedToken = null;
      continue;
    }

    const parsed: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      throw parseError(res.status, parsed, res.headers.get("Retry-After"));
    }
    return parsed as T;
  }

  throw new ApiClientError(401, "unauthorized", "请重新登录");
}

export async function backendUploadFile<T>(
  file: File,
  signal?: AbortSignal,
): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const bearer = await refreshSessionToken(attempt === 1);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/backend-api/files", {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${bearer}`,
      },
      body: form,
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
    if (res.status === 401 && attempt === 0) {
      if (cachedToken === bearer) cachedToken = null;
      continue;
    }
    const parsed: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      throw parseError(res.status, parsed, res.headers.get("Retry-After"));
    }
    return parsed as T;
  }
  throw new ApiClientError(401, "unauthorized", "请重新登录");
}
