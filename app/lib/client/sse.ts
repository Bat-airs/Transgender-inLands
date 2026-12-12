import { ApiClientError, ensureClientAccessToken } from "./api";

export type SSEConnectionState = "connecting" | "connected" | "reconnecting";

export interface SSEEventMessage {
  event: string;
  data: string;
}

/**
 * 解析标准 SSE 帧流（支持任意分片、\r\n、多行 data 与注释心跳行）。
 */
export function parseSSEBuffer(buffer: string): {
  events: SSEEventMessage[];
  rest: string;
} {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: SSEEventMessage[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const rawLine of block.split("\n")) {
      if (rawLine.startsWith(":")) continue; // heartbeat comment
      const colonIdx = rawLine.indexOf(":");
      const field = colonIdx === -1 ? rawLine : rawLine.slice(0, colonIdx);
      let value = colonIdx === -1 ? "" : rawLine.slice(colonIdx + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event" && value) {
        eventName = value;
      } else if (field === "data") {
        dataLines.push(value);
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join("\n") });
    }
  }
  return { events, rest };
}

/**
 * 通过 fetch + ReadableStream 建立带 Authorization: Bearer 鉴权的 SSE 长连接，
 * 支持 401 自动调 /api/auth/session 续签令牌以及断线指数退避重连。
 */
export function subscribeBackendSSE(
  path: string,
  options: {
    onEvent: (event: string, data: string) => void;
    onStateChange?: (state: SSEConnectionState) => void;
  },
): () => void {
  const cleanPath = path.replace(/^\/+/, "");
  let closed = false;
  let controller: AbortController | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;

  const scheduleReconnect = () => {
    if (closed) return;
    options.onStateChange?.("reconnecting");
    const delayMs = Math.min(1000 * 2 ** Math.min(attempt, 4), 10_000);
    attempt += 1;
    retryTimer = window.setTimeout(() => {
      void connect(false);
    }, delayMs);
  };

  const connect = async (forceRefresh: boolean) => {
    if (closed) return;
    options.onStateChange?.(attempt === 0 ? "connecting" : "reconnecting");
    controller = new AbortController();

    try {
      const token = await ensureClientAccessToken(forceRefresh);
      if (closed) return;

      const res = await fetch(`/backend-api/${cleanPath}`, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      });

      if (res.status === 401 && !forceRefresh) {
        void connect(true);
        return;
      }
      if (!res.ok || !res.body) {
        scheduleReconnect();
        return;
      }

      attempt = 0;
      options.onStateChange?.("connected");

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSSEBuffer(buffer);
        buffer = parsed.rest;
        for (const ev of parsed.events) {
          options.onEvent(ev.event, ev.data);
        }
      }

      if (!closed) {
        scheduleReconnect();
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "sign_in_required") {
        closed = true;
        return;
      }
      if (!closed) {
        scheduleReconnect();
      }
    }
  };

  void connect(false);

  return () => {
    closed = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    controller?.abort();
  };
}
