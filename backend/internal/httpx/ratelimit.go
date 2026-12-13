package httpx

import (
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
)

// SendRateLimited 统一输出 429：{error:{code:"rate_limited",...}} + Retry-After 头。
func SendRateLimited(c *gin.Context, retryAfter time.Duration, message string) {
	NoStore(c)
	seconds := int(retryAfter / time.Second)
	if seconds < 1 {
		seconds = 1
	}
	c.Header("Retry-After", strconv.Itoa(seconds))
	if message == "" {
		message = "操作太频繁了，请稍后再试。"
	}
	c.AbortWithStatusJSON(http.StatusTooManyRequests, BusinessErrorResponse{
		Error: ErrorBody{
			Message: message,
			Type:    strPtr("rate_limit_error"),
			Code:    "rate_limited",
		},
	})
}
