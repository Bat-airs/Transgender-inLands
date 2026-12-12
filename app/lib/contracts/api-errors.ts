export interface StructuredErrorBody {
  message: string;
  type: string | null;
  param: string | null;
  code: string;
}

export interface AuthErrorResponse {
  error: StructuredErrorBody;
  status: number;
}

export interface BusinessErrorResponse {
  error: StructuredErrorBody;
}

/** 保留类型别名，统一指向结构化业务错误响应 */
export type DetailErrorResponse = BusinessErrorResponse;

export type ApiErrorResponse = AuthErrorResponse | BusinessErrorResponse;
export type AuthorizationFailureReason =
  | "missing_token"
  | "invalid_token"
  | "insufficient_scope"
  | "token_revoked";

interface BusinessErrorSpec {
  type: string;
  message: string;
  param?: string | null;
}

const businessErrorCatalog: Record<string, BusinessErrorSpec> = {
  unauthorized: { type: "authentication_error", message: "Unauthorized" },
  Unauthorized: { type: "authentication_error", message: "Unauthorized" },
  not_found: { type: "not_found_error", message: "The requested resource was not found." },
  invalid_request: { type: "invalid_request_error", message: "The request is invalid." },
  invalid_json: { type: "invalid_request_error", message: "The request body must be valid JSON." },
  request_too_large: { type: "invalid_request_error", message: "The request body is too large." },
  internal_error: { type: "api_error", message: "An unexpected server error occurred." },
  backend_unavailable: { type: "api_error", message: "The backend service is temporarily unavailable." },
  invalid_user_id: {
    type: "invalid_request_error",
    message: "The user identifier is invalid.",
    param: "user_id",
  },
  invalid_session_id: {
    type: "invalid_request_error",
    message: "The session identifier is invalid.",
    param: "session_id",
  },
  sign_out_required: {
    type: "invalid_request_error",
    message: "Sign out before revoking this session.",
  },
  forbidden: {
    type: "permission_error",
    message: "You do not have permission to perform this action.",
  },
  account_banned: { type: "permission_error", message: "This account has been suspended." },
  account_deleted: { type: "permission_error", message: "This account has been deleted." },
  registration_closed: {
    type: "permission_error",
    message: "New account registration is currently closed.",
  },
  gate_required: { type: "permission_error", message: "请先完成准入答题以解锁此功能。" },
  invalid_profile: {
    type: "invalid_request_error",
    message: "The profile contains invalid fields.",
  },
  banned_content: {
    type: "invalid_request_error",
    message: "The submitted content violates community safety guidelines.",
  },
  suspension_changed: { type: "conflict_error", message: "暂停或申诉状态已变更，请刷新后查看。" },
  appeal_closed: { type: "conflict_error", message: "本次暂停已提交过申诉，不能重复提交。" },
  already_exists: { type: "conflict_error", message: "The requested resource already exists." },
  rate_limited: { type: "rate_limit_error", message: "Too many requests. Please try again later." },
  insufficient_coins: {
    type: "invalid_request_error",
    message: "Insufficient coin balance for this action.",
  },
  already_checked_in: { type: "conflict_error", message: "You have already checked in today." },
  contact_quota_exceeded: {
    type: "rate_limit_error",
    message: "Daily contact reveal quota reached.",
  },
};

const businessErrorCodesByDetail = new Map<string, string>(
  Object.entries(businessErrorCatalog)
    .filter(([code]) => code !== "Unauthorized")
    .map(([code, spec]) => [spec.message, code]),
);

export function businessErrorCodeFromDetail(detail: string): string | null {
  if (detail === "Unauthorized") return "unauthorized";
  if (detail === "The request could not be completed.") return "request_failed";
  return businessErrorCodesByDetail.get(detail) ?? null;
}

export function authErrorResponse(
  status: number,
  code: string,
  message: string,
): AuthErrorResponse {
  return { error: { message, type: null, param: null, code }, status };
}

export function businessErrorResponse(
  code: string,
  options?: {
    message?: string;
    type?: string;
    param?: string | null;
  },
): BusinessErrorResponse {
  const spec = businessErrorCatalog[code];
  const normalizedCode = code === "Unauthorized" ? "unauthorized" : code || "request_failed";
  return {
    error: {
      message: options?.message ?? spec?.message ?? "The request could not be completed.",
      type: options?.type ?? spec?.type ?? "invalid_request_error",
      param: options?.param !== undefined ? options.param : (spec?.param ?? null),
      code: normalizedCode,
    },
  };
}

/** 统一输出标准结构化业务错误 `{ error: { message, type, param, code } }` */
export function detailErrorResponse(code: string): BusinessErrorResponse {
  return businessErrorResponse(code);
}

export function authorizationFailureResponse(reason: AuthorizationFailureReason): {
  status: number;
  body: ApiErrorResponse;
} {
  switch (reason) {
    case "missing_token":
      return { status: 401, body: businessErrorResponse("unauthorized") };
    case "insufficient_scope":
      return {
        status: 403,
        body: authErrorResponse(
          403,
          "insufficient_scope",
          "Token does not include the required scope",
        ),
      };
    case "token_revoked":
      return {
        status: 401,
        body: authErrorResponse(
          401,
          "token_revoked",
          "Authentication session has been revoked",
        ),
      };
    default:
      return {
        status: 401,
        body: authErrorResponse(
          401,
          "invalid_token",
          "Invalid or expired authentication token",
        ),
      };
  }
}
