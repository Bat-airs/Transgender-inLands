package httpx

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestStructuredBusinessErrors(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("not_found business error", func(t *testing.T) {
		r := gin.New()
		r.GET("/x", func(c *gin.Context) {
			SendDetailError(c, http.StatusNotFound, "not_found")
		})
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/x", nil))
		if w.Code != http.StatusNotFound {
			t.Fatalf("expected 404, got %d", w.Code)
		}
		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if _, hasDetail := body["detail"]; hasDetail {
			t.Fatalf("business error must not include legacy top-level detail: %s", w.Body.String())
		}
		errObj, ok := body["error"].(map[string]any)
		if !ok {
			t.Fatalf("expected error object, got %s", w.Body.String())
		}
		if errObj["type"] != "not_found_error" || errObj["code"] != "not_found" || errObj["param"] != nil {
			t.Fatalf("unexpected error object: %+v", errObj)
		}
	})

	t.Run("missing token unauthorized error", func(t *testing.T) {
		r := gin.New()
		r.GET("/x", func(c *gin.Context) {
			SendAuthorizationFailure(c, "missing_token")
		})
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/x", nil))
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401, got %d", w.Code)
		}
		var resp BusinessErrorResponse
		if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		if resp.Error.Code != "unauthorized" || resp.Error.Message != "Unauthorized" || resp.Error.Type == nil || *resp.Error.Type != "authentication_error" {
			t.Fatalf("unexpected missing_token error: %+v", resp)
		}
	})

	t.Run("explicit param business error", func(t *testing.T) {
		r := gin.New()
		r.POST("/x", func(c *gin.Context) {
			SendBusinessError(c, http.StatusBadRequest, "invalid_request_error", "invalid_credentials", "password", "Invalid username or password.")
		})
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/x", nil))
		var resp BusinessErrorResponse
		_ = json.Unmarshal(w.Body.Bytes(), &resp)
		if resp.Error.Message != "Invalid username or password." ||
			resp.Error.Type == nil || *resp.Error.Type != "invalid_request_error" ||
			resp.Error.Param == nil || *resp.Error.Param != "password" ||
			resp.Error.Code != "invalid_credentials" {
			t.Fatalf("unexpected error body: %+v", resp)
		}
	})
}
