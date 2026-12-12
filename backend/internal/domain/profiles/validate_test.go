package profiles

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
)

func TestPatchMe422FieldValidation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.PATCH("/test", func(c *gin.Context) {
		var req patchMeReq
		if !httpx.BindJSONStrict(c, &req, true) {
			return
		}
		if errs := ValidatePatchMe(&req); len(errs) > 0 {
			httpx.SendValidationErrors(c, errs)
			return
		}
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	// 1) 用户提供的真实样例：birthday 为 "2000-12"（缺少日），必须返回 422 并精准指出 body.birthday
	sample := `{"city":"上海","region":"漫步","district":"233","gender":"mtf","gender_vis":"public","bio":"233","hrt_start":"2000-12","hrt_vis":"public","birthday":"2000-12","birthday_vis":"hidden","twitter":"5","twitter_vis":"public","intent":["chat"],"contacts":[{"type":"tg","value":"1321332"}],"contact_visibility":"request"}`
	req := httptest.NewRequest(http.MethodPatch, "/test", bytes.NewBufferString(sample))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422, got %d: %s", w.Code, w.Body.String())
	}
	var resp httpx.ValidationErrorResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if len(resp.Errors) != 1 || resp.Errors[0].Field != "birthday" || resp.Errors[0].Location != "body.birthday" {
		t.Fatalf("expected single birthday field error, got %+v", resp)
	}
	if resp.Error.Type == nil || *resp.Error.Type != "invalid_request_error" || resp.Error.Param == nil || *resp.Error.Param != "birthday" {
		t.Fatalf("expected structured error object pointing to birthday, got %+v", resp.Error)
	}

	// 2) 多字段同时出错（含嵌套对象 contacts[0].value 和 intent[0]）
	multi := `{"city":"火星","birthday":"2099-01-01","intent":["invalid_intent"],"contacts":[{"type":"tg","value":""}]}`
	req2 := httptest.NewRequest(http.MethodPatch, "/test", bytes.NewBufferString(multi))
	req2.Header.Set("Content-Type", "application/json")
	w2 := httptest.NewRecorder()
	r.ServeHTTP(w2, req2)
	if w2.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422, got %d: %s", w2.Code, w2.Body.String())
	}
	var resp2 httpx.ValidationErrorResponse
	_ = json.Unmarshal(w2.Body.Bytes(), &resp2)
	if len(resp2.Errors) != 4 {
		t.Fatalf("expected 4 field errors, got %+v", resp2.Errors)
	}

	// 3) 未知/受保护字段（如企图改 email）返回 422 并指出 field=email
	unknown := `{"email":"hack@example.com"}`
	req3 := httptest.NewRequest(http.MethodPatch, "/test", bytes.NewBufferString(unknown))
	req3.Header.Set("Content-Type", "application/json")
	w3 := httptest.NewRecorder()
	r.ServeHTTP(w3, req3)
	if w3.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 for unknown field, got %d: %s", w3.Code, w3.Body.String())
	}
	var resp3 httpx.ValidationErrorResponse
	_ = json.Unmarshal(w3.Body.Bytes(), &resp3)
	if len(resp3.Errors) != 1 || resp3.Errors[0].Field != "email" {
		t.Fatalf("expected email unknown_field error, got %+v", resp3)
	}
}
