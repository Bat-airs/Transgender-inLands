package httpx

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// FieldError 描述单个出错字段/嵌套对象的精确定位信息。
type FieldError struct {
	Field    string `json:"field"`
	Location string `json:"location"`
	Code     string `json:"code"`
	Message  string `json:"message"`
}

// ValidationErrorResponse 为 HTTP 422 统一响应体：使用标准 error 对象承载首个出错参数，并附带完整 errors 数组。
type ValidationErrorResponse struct {
	Error  ErrorBody    `json:"error"`
	Errors []FieldError `json:"errors"`
}

// Validator 收集单个请求里的全部字段错误，最后一次性返回 422。
type Validator struct {
	errs []FieldError
}

func NewValidator() *Validator {
	return &Validator{errs: make([]FieldError, 0)}
}

func (v *Validator) Add(field, code, message string) {
	loc := "body"
	if field != "" {
		loc = "body." + field
	}
	v.errs = append(v.errs, FieldError{
		Field:    field,
		Location: loc,
		Code:     code,
		Message:  message,
	})
}

func (v *Validator) HasErrors() bool {
	return len(v.errs) > 0
}

func (v *Validator) Errors() []FieldError {
	return v.errs
}

func SendValidationErrors(c *gin.Context, errs []FieldError) {
	NoStore(c)
	parts := make([]string, 0, len(errs))
	for _, e := range errs {
		if e.Field != "" {
			parts = append(parts, fmt.Sprintf("%s: %s", e.Field, e.Message))
		} else {
			parts = append(parts, e.Message)
		}
	}
	msg := "字段校验未通过"
	if len(parts) > 0 {
		msg = "字段校验未通过：" + strings.Join(parts, "；")
	}
	firstParam := ""
	firstCode := "validation_error"
	if len(errs) > 0 {
		firstParam = errs[0].Field
		if errs[0].Code != "" {
			firstCode = errs[0].Code
		}
	}
	c.AbortWithStatusJSON(http.StatusUnprocessableEntity, ValidationErrorResponse{
		Error: ErrorBody{
			Message: msg,
			Type:    strPtr("invalid_request_error"),
			Param:   strPtr(firstParam),
			Code:    firstCode,
		},
		Errors: errs,
	})
}

// BindJSONStrict 解析请求体 JSON；若遇到语法错、字段类型不匹配或未定义/受保护字段，直接返回 422 并指出具体字段。
func BindJSONStrict(c *gin.Context, dst any, disallowUnknown bool) bool {
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, 2<<20))
	if err != nil {
		SendValidationErrors(c, []FieldError{{
			Field:    "",
			Location: "body",
			Code:     "read_error",
			Message:  "无法读取请求体",
		}})
		return false
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		SendValidationErrors(c, []FieldError{{
			Field:    "",
			Location: "body",
			Code:     "empty_body",
			Message:  "请求体不能为空，需要 JSON 对象",
		}})
		return false
	}

	dec := json.NewDecoder(bytes.NewReader(raw))
	if disallowUnknown {
		dec.DisallowUnknownFields()
	}
	if err := dec.Decode(dst); err != nil {
		var typeErr *json.UnmarshalTypeError
		var syntaxErr *json.SyntaxError
		switch {
		case errors.As(err, &typeErr):
			field := typeErr.Field
			if field == "" {
				field = "body"
			}
			SendValidationErrors(c, []FieldError{{
				Field:    field,
				Location: "body." + field,
				Code:     "invalid_type",
				Message:  fmt.Sprintf("字段 %s 类型错误：期望 %s，但收到 %s", field, typeErr.Type.String(), typeErr.Value),
			}})
		case errors.As(err, &syntaxErr):
			SendValidationErrors(c, []FieldError{{
				Field:    "",
				Location: "body",
				Code:     "invalid_json",
				Message:  fmt.Sprintf("JSON 语法错误（第 %d 字节处）", syntaxErr.Offset),
			}})
		case strings.HasPrefix(err.Error(), "json: unknown field "):
			unknown := strings.Trim(strings.TrimPrefix(err.Error(), "json: unknown field "), `"`)
			SendValidationErrors(c, []FieldError{{
				Field:    unknown,
				Location: "body." + unknown,
				Code:     "unknown_field",
				Message:  fmt.Sprintf("不支持的字段 %s", unknown),
			}})
		default:
			SendValidationErrors(c, []FieldError{{
				Field:    "",
				Location: "body",
				Code:     "invalid_json",
				Message:  "请求体必须是合法的 JSON 对象",
			}})
		}
		return false
	}
	return true
}
