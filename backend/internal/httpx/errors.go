package httpx

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

type AuthErrorDetail struct {
	Message string  `json:"message"`
	Type    *string `json:"type"`
	Code    string  `json:"code"`
	Param   *string `json:"param"`
}

type AuthErrorResponse struct {
	Error  AuthErrorDetail `json:"error"`
	Status int             `json:"status"`
}

type DetailErrorResponse struct {
	Detail string `json:"detail"`
}

var businessErrorDetails = map[string]string{
	"not_found":              "The requested resource was not found.",
	"invalid_request":        "The request is invalid.",
	"invalid_json":           "The request body must be valid JSON.",
	"request_too_large":      "The request body is too large.",
	"internal_error":         "An unexpected server error occurred.",
	"backend_unavailable":    "The backend service is temporarily unavailable.",
	"invalid_user_id":        "The user identifier is invalid.",
	"invalid_session_id":     "The session identifier is invalid.",
	"sign_out_required":      "Sign out before revoking this session.",
	"forbidden":              "You do not have permission to perform this action.",
	"account_banned":         "This account has been suspended.",
	"account_deleted":        "This account has been deleted.",
	"registration_closed":    "New account registration is currently closed.",
	"gate_required":          "Please pass the community onboarding quiz before editing your profile.",
	"invalid_profile":        "The profile contains invalid fields.",
	"banned_content":         "The submitted content violates community safety guidelines.",
	"already_exists":         "The requested resource already exists.",
	"rate_limited":           "Too many requests. Please try again later.",
	"insufficient_coins":     "Insufficient coin balance for this action.",
	"already_checked_in":     "You have already checked in today.",
	"contact_quota_exceeded": "Daily contact reveal quota reached.",
}

func NoStore(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
}

func SendAuthError(c *gin.Context, status int, code, message string) {
	NoStore(c)
	c.AbortWithStatusJSON(status, AuthErrorResponse{
		Error: AuthErrorDetail{
			Message: message,
			Type:    nil,
			Code:    code,
			Param:   nil,
		},
		Status: status,
	})
}

func SendAuthorizationFailure(c *gin.Context, reason string) {
	NoStore(c)
	switch reason {
	case "missing_token":
		c.AbortWithStatusJSON(http.StatusUnauthorized, DetailErrorResponse{Detail: "Unauthorized"})
	case "insufficient_scope":
		SendAuthError(c, http.StatusForbidden, "insufficient_scope", "Token does not include the required scope")
	case "token_revoked":
		SendAuthError(c, http.StatusUnauthorized, "token_revoked", "Authentication session has been revoked")
	default:
		SendAuthError(c, http.StatusUnauthorized, "invalid_token", "Invalid or expired authentication token")
	}
}

func SendDetailError(c *gin.Context, status int, codeOrMessage string) {
	NoStore(c)
	msg, ok := businessErrorDetails[codeOrMessage]
	if !ok {
		if codeOrMessage == "" {
			msg = "The request could not be completed."
		} else {
			msg = codeOrMessage
		}
	}
	c.AbortWithStatusJSON(status, DetailErrorResponse{Detail: msg})
}
