import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { readAppSession } from "~/lib/server/auth.server";
import {
  BackendAuthError,
  readBackendUserInfo,
  refreshBackendUserInfo,
} from "~/lib/server/auth-backend.server";
import { authErrorResponse } from "~/lib/contracts/api-errors";

const noStore = { "Cache-Control": "private, no-store" };

function errorJson(status: number, code: string, retry = 0) {
  return Response.json(
    {
      ...authErrorResponse(status, code, "Could not update account information."),
      retry_after_ms: retry,
      next_allowed_at: retry ? Date.now() + retry : null,
    },
    {
      status,
      headers: {
        ...noStore,
        ...(retry ? { "Retry-After": String(Math.ceil(retry / 1000)) } : {}),
      },
    },
  );
}

async function handle(request: Request, refresh: boolean) {
  if (refresh) {
    const expectedOrigin = new URL(
      process.env.APP_URL?.trim() || request.url,
    ).origin;
    const reqOrigin = request.headers.get("origin");
    const fetchSite = request.headers.get("sec-fetch-site");
    if (reqOrigin !== expectedOrigin || (fetchSite && fetchSite !== "same-origin")) {
      return errorJson(403, "invalid_origin");
    }
  }

  const session = await readAppSession(request);
  if (session?.appeal_status) return errorJson(403, "account_banned");
  if (!session) {
    return errorJson(401, "invalid_token");
  }

  try {
    const latest = refresh
      ? await refreshBackendUserInfo(
          session.user.user_id,
          session.session_id,
          request.signal,
        )
      : await readBackendUserInfo(session.user.user_id, session.session_id);
    return Response.json(latest, { headers: noStore });
  } catch (err) {
    if (err instanceof BackendAuthError) {
      return errorJson(err.status, err.code, err.retryAfterMs);
    }
    return errorJson(503, "userinfo_unavailable");
  }
}

export async function loader({ request }: LoaderFunctionArgs) {
  return handle(request, false);
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return errorJson(405, "method_not_allowed");
  }
  return handle(request, true);
}
