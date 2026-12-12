import {
  BackendAuthError,
  notifyBackendBackchannelLogout,
} from "~/lib/server/auth-backend.server";
import {
  LogoutTokenError,
  verifyOidcLogoutToken,
  type VerifiedLogoutToken,
  type VerifyLogoutTokenOptions,
} from "~/lib/server/oidc-backchannel-logout.server";

const MAX_BODY_BYTES = 64 * 1024;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
} as const;

function jsonResp(status: number, body: Record<string, unknown>, extraHeaders?: Record<string, string>) {
  return Response.json(body, {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      ...(extraHeaders ?? {}),
    },
  });
}

async function readTextLimited(request: Request, maxBytes: number): Promise<string | null> {
  const cl = Number(request.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > maxBytes) {
    return null;
  }
  if (!request.body) {
    return "";
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

export interface BackchannelLogoutDeps {
  verifyToken?: (token: string, options?: VerifyLogoutTokenOptions) => Promise<VerifiedLogoutToken>;
  revokeOnBackend?: typeof notifyBackendBackchannelLogout;
  verifyOptions?: VerifyLogoutTokenOptions;
}

/**
 * OpenID Connect Back-Channel Logout 1.0 RP 端点。
 *
 * 在 IDP（如 Keycloak）中配置 Backchannel Logout URL 为：
 *   https://<APP_DOMAIN>/api/auth/backchannel-logout
 */
export async function handleBackchannelLogoutRequest(
  request: Request,
  deps: BackchannelLogoutDeps = {},
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResp(
      405,
      {
        error: "method_not_allowed",
        error_description: "Back-channel logout endpoint requires HTTP POST.",
      },
      { Allow: "POST" },
    );
  }

  const contentType = (request.headers.get("content-type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") {
    return jsonResp(400, {
      error: "invalid_request",
      error_description: "Content-Type must be application/x-www-form-urlencoded.",
    });
  }

  const rawBody = await readTextLimited(request, MAX_BODY_BYTES);
  if (rawBody === null) {
    return jsonResp(400, {
      error: "invalid_request",
      error_description: "Request body is too large.",
    });
  }

  const form = new URLSearchParams(rawBody);
  const logoutToken = form.get("logout_token")?.trim() ?? "";
  if (!logoutToken) {
    return jsonResp(400, {
      error: "invalid_request",
      error_description: "Missing logout_token form parameter.",
    });
  }

  const verify = deps.verifyToken ?? verifyOidcLogoutToken;
  const revoke = deps.revokeOnBackend ?? notifyBackendBackchannelLogout;

  let verified: VerifiedLogoutToken;
  try {
    verified = await verify(logoutToken, deps.verifyOptions);
  } catch (err) {
    if (err instanceof LogoutTokenError) {
      return jsonResp(err.status, {
        error: err.code,
        error_description: err.message,
      });
    }
    return jsonResp(400, {
      error: "invalid_logout_token",
      error_description: "Failed to validate logout_token.",
    });
  }

  try {
    await revoke({
      issuer: verified.issuer,
      subject: verified.subject,
      sid: verified.sid,
      jti: verified.jti,
      exp: verified.exp,
    });
  } catch (err) {
    if (err instanceof BackendAuthError && err.status >= 400 && err.status < 500) {
      return jsonResp(400, {
        error: err.code,
        error_description:
          err.code === "logout_token_replayed"
            ? "Logout token has already been used."
            : "Back-channel logout request was rejected.",
      });
    }
    console.error(
      "[oidc-backchannel-logout] backend revocation failed:",
      err instanceof Error ? err.message : "unknown",
    );
    return jsonResp(503, {
      error: "temporarily_unavailable",
      error_description: "Unable to revoke sessions at this time.",
    });
  }

  // OIDC Back-Channel Logout 1.0 Section 2.8:
  // 成功吊销（或目标会话本就不存在）必须返回 HTTP 200 OK + Cache-Control: no-store
  return jsonResp(200, { ok: true });
}
