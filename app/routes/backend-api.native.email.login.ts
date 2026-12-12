import type { ActionFunctionArgs } from "react-router";
import { BackendAuthError, consumeEmailCode } from "~/lib/server/auth-backend.server";
import {
  issueProjectApiAccessToken,
  userScopesForRole,
} from "~/lib/server/project-api-token.server";
import { authErrorResponse } from "~/lib/contracts/api-errors";

const noStore = { "Cache-Control": "private, no-store" };
const NATIVE_TOKEN_MAX_AGE_SECONDS = 900;

function errorJson(status: number, code: string, message = "Sign-in could not be completed.") {
  return Response.json(authErrorResponse(status, code, message), {
    status,
    headers: noStore,
  });
}

/**
 * POST /backend-api/native/email/login
 *
 * 原生 Android 客户端的邮箱验证码登录：校验验证码、创建应用会话，
 * 直接签发短线 Bearer access token（与站点 Web 会话同构）。
 * 发码仍走公开代理 POST /backend-api/auth/email/send-code。
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return errorJson(405, "method_not_allowed", "Method not allowed.");
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorJson(400, "invalid_json");
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const deviceLabel =
    typeof body.device_label === "string" && body.device_label.trim()
      ? body.device_label.trim().slice(0, 160)
      : "Android";
  if (!email || !code) {
    return errorJson(400, "invalid_request");
  }

  try {
    const session = await consumeEmailCode(email, code, deviceLabel);
    const accessToken = await issueProjectApiAccessToken(
      session.userId,
      session.sessionId,
      userScopesForRole(session.isAdmin),
      NATIVE_TOKEN_MAX_AGE_SECONDS,
    );
    return Response.json(
      {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: NATIVE_TOKEN_MAX_AGE_SECONDS,
        session_id: session.sessionId,
        user: {
          user_id: session.userId,
          name: session.profile.name,
          displayName: session.profile.displayName,
          email: session.profile.email,
          avatar: session.profile.avatar,
        },
        is_admin: session.isAdmin,
        gate_passed: session.gatePassed,
        roles: session.roles,
        permissions: session.permissions,
        profile_version: session.profileVersion,
      },
      { headers: noStore },
    );
  } catch (err) {
    if (err instanceof BackendAuthError) {
      return errorJson(err.status, err.code);
    }
    return errorJson(503, "auth_unavailable");
  }
}
