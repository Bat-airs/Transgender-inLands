import { ApiClientError, parseApiError } from "~/lib/api-error";

export { ApiClientError, type FieldValidationError } from "~/lib/api-error";

export interface TokenIdentity {
  userId: string;
  sessionId: string;
}

let cachedToken: string | null = null;
let cachedIdentity: TokenIdentity | null = null;
let tokenGeneration = 0;
let inflightRefresh: Promise<string> | null = null;
const sessionExpiredListeners = new Set<() => void>();

async function fetchApi(url: string, options: RequestInit) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new ApiClientError(0, "network_error", error.message);
    }
    throw error;
  }
}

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
    const res = await fetchApi("/api/auth/session", {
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
    const res = await fetchApi(`/backend-api/${cleanPath}`, {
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

    if (!res.ok) throw await parseApiError(res);
    return res.json();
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
    const res = await fetchApi("/backend-api/files", {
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
    if (!res.ok) throw await parseApiError(res);
    return res.json();
  }
  throw new ApiClientError(401, "unauthorized", "请重新登录");
}

export async function signOut() {
  clearClientAccessToken();
  try {
    const csrfRes = await fetch("/api/auth/csrf", { credentials: "same-origin" });
    const csrfData = (await csrfRes.json().catch(() => ({}))) as { csrfToken?: string };
    const form = new URLSearchParams();
    if (csrfData.csrfToken) form.set("csrfToken", csrfData.csrfToken);
    form.set("callbackUrl", "/");
    await fetch("/api/auth/signout", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      credentials: "same-origin",
    });
  } finally {
    window.location.href = "/";
  }
}
