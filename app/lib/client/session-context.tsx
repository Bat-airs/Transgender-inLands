import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AppSession } from "~/lib/server/auth.server";
import {
  clearClientAccessToken,
  onClientSessionExpired,
  setClientAccessToken,
} from "~/lib/client/api";

const SessionContext = createContext<AppSession | null>(null);
const SessionRefreshContext = createContext<() => Promise<AppSession | null>>(
  async () => null,
);

export function useAppSession(): AppSession | null {
  return useContext(SessionContext);
}

export function useRefreshAppSession(): () => Promise<AppSession | null> {
  return useContext(SessionRefreshContext);
}

export function AppSessionProvider({
  initialSession,
  children,
}: {
  initialSession: AppSession | null;
  children: (session: AppSession | null) => ReactNode;
}) {
  const [session, setSession] = useState<AppSession | null>(() => initialSession);
  const syncedTokenRef = useRef<string | null | undefined>(undefined);

  // 仅在首屏水合或主动刷新产生新 accessToken 时同步到 api.ts 内存缓存，
  // 避免重渲染把 /api/auth/session 续签后的新令牌覆盖回旧值。
  const currentToken = session?.accessToken ?? null;
  if (typeof window !== "undefined" && syncedTokenRef.current !== currentToken) {
    syncedTokenRef.current = currentToken;
    if (session?.accessToken) {
      setClientAccessToken(session.accessToken, {
        userId: session.user.user_id,
        sessionId: session.session_id,
      });
    } else {
      clearClientAccessToken();
    }
  }

  useEffect(() => {
    return onClientSessionExpired(() => {
      syncedTokenRef.current = null;
      setSession((prev) => (prev === null ? prev : null));
    });
  }, []);

  const refreshAppSession = useCallback(async (): Promise<AppSession | null> => {
    try {
      const res = await fetch("/api/auth/session", {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) return null;
      const next = (await res.json().catch(() => null)) as AppSession | null;
      if (next && next.user && typeof next.accessToken === "string") {
        setSession(next);
        syncedTokenRef.current = next.accessToken;
        setClientAccessToken(next.accessToken, {
          userId: next.user.user_id,
          sessionId: next.session_id,
        });
        return next;
      }
      setSession(null);
      syncedTokenRef.current = null;
      clearClientAccessToken();
      return null;
    } catch {
      return null;
    }
  }, []);

  return (
    <SessionContext.Provider value={session}>
      <SessionRefreshContext.Provider value={refreshAppSession}>
        {children(session)}
      </SessionRefreshContext.Provider>
    </SessionContext.Provider>
  );
}
