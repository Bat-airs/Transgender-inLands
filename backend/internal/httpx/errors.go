package httpx

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

type ErrorBody struct {
	Message string  `json:"message"`
	Type    *string `json:"type"`
	Param   *string `json:"param"`
	Code    string  `json:"code"`
}

// AuthErrorDetail 保留别名以兼容已有引用。
type AuthErrorDetail = ErrorBody

type AuthErrorResponse struct {
	Error  ErrorBody `json:"error"`
	Status int       `json:"status"`
}

// BusinessErrorResponse 为统一业务错误返回格式：
// { "error": { "message", "type", "param", "code" } }
type BusinessErrorResponse struct {
	Error ErrorBody `json:"error"`
}

type businessErrorSpec struct {
	Type    string
	Message string
	Param   string
}

var businessErrorCatalog = map[string]businessErrorSpec{
	"unauthorized":           {Type: "authentication_error", Message: "Unauthorized"},
	"Unauthorized":           {Type: "authentication_error", Message: "Unauthorized"},
	"not_found":              {Type: "not_found_error", Message: "The requested resource was not found."},
	"invalid_request":        {Type: "invalid_request_error", Message: "The request is invalid."},
	"invalid_json":           {Type: "invalid_request_error", Message: "The request body must be valid JSON."},
	"request_too_large":      {Type: "invalid_request_error", Message: "The request body is too large."},
	"internal_error":         {Type: "api_error", Message: "An unexpected server error occurred."},
	"backend_unavailable":    {Type: "api_error", Message: "The backend service is temporarily unavailable."},
	"invalid_user_id":        {Type: "invalid_request_error", Message: "The user identifier is invalid.", Param: "user_id"},
	"invalid_session_id":     {Type: "invalid_request_error", Message: "The session identifier is invalid.", Param: "session_id"},
	"sign_out_required":      {Type: "invalid_request_error", Message: "Sign out before revoking this session."},
	"forbidden":              {Type: "permission_error", Message: "You do not have permission to perform this action."},
	"account_banned":         {Type: "permission_error", Message: "This account has been suspended."},
	"account_deleted":        {Type: "permission_error", Message: "This account has been deleted."},
	"registration_closed":    {Type: "permission_error", Message: "New account registration is currently closed."},
	"gate_required":          {Type: "permission_error", Message: "请先完成准入答题以解锁此功能。"},
	"invalid_profile":        {Type: "invalid_request_error", Message: "The profile contains invalid fields."},
	"banned_content":         {Type: "invalid_request_error", Message: "The submitted content violates community safety guidelines."},
	"suspension_changed":     {Type: "conflict_error", Message: "暂停或申诉状态已变更，请刷新后查看。"},
	"appeal_closed":          {Type: "conflict_error", Message: "本次暂停已提交过申诉，不能重复提交。"},
	"already_exists":         {Type: "conflict_error", Message: "The requested resource already exists."},
	"rate_limited":           {Type: "rate_limit_error", Message: "Too many requests. Please try again later."},
	"insufficient_coins":     {Type: "invalid_request_error", Message: "Insufficient coin balance for this action."},
	"already_checked_in":     {Type: "conflict_error", Message: "You have already checked in today."},
	"condition_not_met":      {Type: "conflict_error", Message: "还没有达成这个任务的条件，继续加油。"},
	"contact_quota_exceeded": {Type: "rate_limit_error", Message: "Daily contact reveal quota reached."},
	"email_invalid":          {Type: "invalid_request_error", Message: "请输入有效的邮箱地址。", Param: "email"},
	"code_invalid":           {Type: "invalid_request_error", Message: "验证码不正确或已过期。", Param: "code"},
	"code_expired":           {Type: "invalid_request_error", Message: "验证码已过期，请重新获取。", Param: "code"},
	"code_rate_limited":      {Type: "rate_limit_error", Message: "请求过于频繁，请稍后再试。"},
	"email_unavailable":      {Type: "api_error", Message: "邮件服务暂时不可用，请稍后再试。"},
	"totp_required":          {Type: "permission_error", Message: "请先完成两步验证。"},
	"totp_already_enabled":   {Type: "conflict_error", Message: "两步验证已经开启。"},
	"totp_setup_required":    {Type: "invalid_request_error", Message: "请先生成两步验证密钥。"},
	"totp_not_enabled":       {Type: "invalid_request_error", Message: "两步验证尚未开启。"},
	"totp_code_invalid":      {Type: "invalid_request_error", Message: "验证码不正确，请重新输入。", Param: "code"},
	"totp_rate_limited":      {Type: "rate_limit_error", Message: "尝试次数过多，请稍后再试。"},
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	v := s
	return &v
}

func defaultErrorTypeAndCode(status int) (errType, errCode string) {
	switch status {
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return "invalid_request_error", "invalid_request"
	case http.StatusUnauthorized:
		return "authentication_error", "unauthorized"
	case http.StatusForbidden:
		return "permission_error", "forbidden"
	case http.StatusNotFound:
		return "not_found_error", "not_found"
	case http.StatusConflict:
		return "conflict_error", "conflict"
	case http.StatusTooManyRequests:
		return "rate_limit_error", "rate_limited"
	default:
		if status >= 500 {
			return "api_error", "internal_error"
		}
		return "invalid_request_error", "request_failed"
	}
}

func NoStore(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
}

func SendAuthError(c *gin.Context, status int, code, message string) {
	NoStore(c)
	c.AbortWithStatusJSON(status, AuthErrorResponse{
		Error: ErrorBody{
			Message: message,
			Type:    nil,
			Param:   nil,
			Code:    code,
		},
		Status: status,
	})
}

func SendAuthorizationFailure(c *gin.Context, reason string) {
	NoStore(c)
	switch reason {
	case "missing_token":
		SendBusinessError(c, http.StatusUnauthorized, "authentication_error", "unauthorized", "", "Unauthorized")
	case "insufficient_scope":
		SendAuthError(c, http.StatusForbidden, "insufficient_scope", "Token does not include the required scope")
	case "token_revoked":
		SendAuthError(c, http.StatusUnauthorized, "token_revoked", "Authentication session has been revoked")
	default:
		SendAuthError(c, http.StatusUnauthorized, "invalid_token", "Invalid or expired authentication token")
	}
}

// SendBusinessError 发送标准结构化业务错误：
// { "error": { "message", "type", "param", "code" } }
func SendBusinessError(c *gin.Context, status int, errType, code, param, message string) {
	NoStore(c)
	defType, defCode := defaultErrorTypeAndCode(status)
	if errType == "" {
		errType = defType
	}
	if code == "" {
		code = defCode
	}
	if message == "" {
		message = "The request could not be completed."
	}
	c.AbortWithStatusJSON(status, BusinessErrorResponse{
		Error: ErrorBody{
			Message: message,
			Type:    strPtr(errType),
			Param:   strPtr(param),
			Code:    code,
		},
	})
}

// SendDetailError 兼容所有业务调用点，统一输出结构化 { "error": { "message", "type", "param", "code" } }。
func SendDetailError(c *gin.Context, status int, codeOrMessage string) {
	if spec, ok := businessErrorCatalog[codeOrMessage]; ok {
		code := codeOrMessage
		if code == "Unauthorized" {
			code = "unauthorized"
		}
		SendBusinessError(c, status, spec.Type, code, spec.Param, spec.Message)
		return
	}
	defType, defCode := defaultErrorTypeAndCode(status)
	msg := codeOrMessage
	if msg == "" {
		msg = "The request could not be completed."
	}
	SendBusinessError(c, status, defType, defCode, "", msg)
}
