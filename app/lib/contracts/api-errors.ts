export interface AuthErrorResponse {
  error: {
    message: string;
    type: null;
    code: string;
    param: null;
  };
  status: number;
}

export interface DetailErrorResponse {
  detail: string;
}

export type ApiErrorResponse = AuthErrorResponse | DetailErrorResponse;
export type AuthorizationFailureReason =
  | "missing_token"
  | "invalid_token"
  | "insufficient_scope"
  | "token_revoked";

const businessErrorDetails = {
  not_found: "The requested resource was not found.",
  invalid_request: "The request is invalid.",
  invalid_json: "The request body must be valid JSON.",
  request_too_large: "The request body is too large.",
  internal_error: "An unexpected server error occurred.",
  backend_unavailable: "The backend service is temporarily unavailable.",
  invalid_user_id: "The user identifier is invalid.",
  invalid_session_id: "The session identifier is invalid.",
  sign_out_required: "Sign out before revoking this session.",
  forbidden: "You do not have permission to perform this action.",
  account_banned: "This account has been suspended.",
  account_deleted: "This account has been deleted.",
  registration_closed: "New account registration is currently closed.",
  gate_required: "Please pass the community onboarding quiz before editing your profile.",
  invalid_profile: "The profile contains invalid fields.",
  banned_content: "The submitted content violates community safety guidelines.",
  already_exists: "The requested resource already exists.",
  rate_limited: "Too many requests. Please try again later.",
  insufficient_coins: "Insufficient coin balance for this action.",
  already_checked_in: "You have already checked in today.",
  contact_quota_exceeded: "Daily contact reveal quota reached.",
} as const;

const businessErrorCodesByDetail = new Map<string, string>(
  Object.entries(businessErrorDetails).map(([code, detail]) => [detail, code]),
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
  return { error: { message, type: null, code, param: null }, status };
}

export function detailErrorResponse(code: string): DetailErrorResponse {
  if (code === "Unauthorized") return { detail: code };
  return {
    detail:
      businessErrorDetails[code as keyof typeof businessErrorDetails] ??
      "The request could not be completed.",
  };
}

export function authorizationFailureResponse(reason: AuthorizationFailureReason): {
  status: number;
  body: ApiErrorResponse;
} {
  switch (reason) {
    case "missing_token":
      return { status: 401, body: detailErrorResponse("Unauthorized") };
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
