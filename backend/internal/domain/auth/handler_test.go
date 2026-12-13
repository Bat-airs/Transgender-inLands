package authdomain

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
)

func TestCallbackRejectsNonMtfIdentities(t *testing.T) {
	for _, issuer := range []string{"local", "https://other.invalid"} {
		w := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(w)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/backend-api/auth/callback", nil)
		ctx.Set(auth.CtxSvcClaims, map[string]any{"oidc_issuer": issuer, "oidc_subject": "test-subject"})
		(&Handler{}).Callback(ctx)
		if w.Code != http.StatusBadRequest {
			t.Errorf("unexpected status for non-MTF identity: %d", w.Code)
		}
	}
}
