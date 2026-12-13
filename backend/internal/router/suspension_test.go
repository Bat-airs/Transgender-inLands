package router

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/config"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/rbac"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
	"github.com/luminet2023/transgender-inlands/backend/migrations"
)

// 只在独立测试数据库中运行，使用每次随机生成的签名密钥和 MTF 身份样本。
func TestSuspensionLifecycle(t *testing.T) {
	dsn := os.Getenv("INLANDS_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("set INLANDS_TEST_MYSQL_DSN to an isolated MySQL database")
	}
	ctx := t.Context()
	st, err := store.Open(ctx, dsn, "", "", migrations.InitSQL)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := rbac.NewService(st).EnsureSeeded(ctx); err != nil {
		t.Fatal(err)
	}
	const audience = "http://localhost:8787"
	verifier, err := auth.NewTokenVerifier(id.MustNew(id.Rt), config.MtfAuthIssuer, audience)
	if err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	router := New(st, verifier, nil, &config.Config{UploadDir: t.TempDir(), AuthSecret: "test-secret-test-secret-test-secret-00"})
	call := func(method, path, body string, claims map[string]any) *httptest.ResponseRecorder {
		now := time.Now().Unix()
		claims["iat"], claims["exp"], claims["jti"] = now, now+60, id.MustNew(id.Jti)
		claims["iss"], claims["aud"] = config.MtfAuthIssuer, audience
		claims["body_sha256"] = auth.SHA256Hex([]byte(body))
		payload, _ := json.Marshal(claims)
		encode := base64.RawURLEncoding.EncodeToString
		data := encode([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + encode(payload)
		mac := hmac.New(sha256.New, verifier.SigningKey())
		mac.Write([]byte(data))
		req := httptest.NewRequest(method, "/backend-api/"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+data+"."+encode(mac.Sum(nil)))
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	check := func(w *httptest.ResponseRecorder, want int) map[string]any {
		t.Helper()
		var result map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if w.Code != want {
			t.Fatalf("HTTP %d, want %d: %v", w.Code, want, result["error"])
		}
		return result
	}
	type session struct{ user, sid string }
	login := func(subject string, admin bool, status string) session {
		t.Helper()
		result := check(call("POST", "auth/callback", "{}", map[string]any{
			"sub": id.MustNew(id.Svc), "scope": "auth:callback", "oidc_issuer": config.MtfAuthIssuer,
			"oidc_subject": subject, "is_admin": admin,
		}), 200)
		state, _ := result["appeal_status"].(string)
		if state != status {
			t.Fatalf("login: got %q, want %q", state, status)
		}
		return session{result["user"].(map[string]any)["user_id"].(string), result["session_id"].(string)}
	}
	as := func(s session, scope string) map[string]any {
		return map[string]any{"sub": s.user, "session_id": s.sid, "scope": scope}
	}
	profile := func(s session, want int) map[string]any {
		t.Helper()
		return check(call("POST", "auth/profile/read", "{}", map[string]any{"sub": id.MustNew(id.Svc),
			"scope": "auth:profile:read", "user_id": s.user, "session_id": s.sid}), want)
	}
	admin := login(id.MustNew(id.User), true, "")
	subject := id.MustNew(id.User)
	one, two := login(subject, false, ""), login(subject, false, "")
	patch := func(body string, want int) {
		t.Helper()
		check(call("PATCH", "admin/users/"+one.user, body, as(admin, "admin:write")), want)
	}
	appeal := func(s session) *httptest.ResponseRecorder {
		return call("POST", "suspension/appeal", `{"message":"  请复核  "}`, as(s, "appeals:write"))
	}
	pending := func() string {
		t.Helper()
		items := check(call("GET", "admin/users?status=pending_appeal&q="+one.user, "", as(admin, "admin:read")), 200)["users"].([]any)
		if len(items) != 1 {
			t.Fatalf("expected one appeal, got %d", len(items))
		}
		row := items[0].(map[string]any)
		if row["appeal_text"] != "请复核" || row["appeal_status"] != "pending" {
			t.Fatal("incorrect appeal")
		}
		return row["suspension_id"].(string)
	}
	check(appeal(one), 401)
	check(call("PATCH", "admin/users/"+admin.user, `{"status":"banned"}`, as(admin, "admin:write")), 422)
	check(call("PATCH", "admin/users/"+one.user, `{"status":"banned"}`, as(two, "admin:write")), 403)
	patch(`{"status":"banned"}`, 200)
	for _, s := range []session{one, two} {
		profile(s, 401)
		check(call("GET", "profiles/me", "", as(s, "profiles:read")), 401)
		if st.StreamSessionActive(ctx, s.sid) {
			t.Fatal("revoked session still streaming")
		}
	}
	a, b := login(subject, false, "eligible"), login(subject, false, "eligible")
	check(call("GET", "profiles/me", "", as(a, "profiles:read")), 403)
	check(call("GET", "admin/users", "", as(a, "admin:read")), 403)
	for _, message := range []string{"   ", strings.Repeat("字", 2001)} {
		check(call("POST", "suspension/appeal", `{"message":"`+message+`"}`, as(a, "appeals:write")), 422)
	}
	results := make(chan int, 2)
	for _, s := range []session{a, b} {
		go func() { results <- appeal(s).Code }()
	}
	x, y := <-results, <-results
	if !(x == 201 && y == 409 || x == 409 && y == 201) {
		t.Fatalf("concurrent submissions: %d %d", x, y)
	}
	if profile(b, 200)["appeal_status"] != "pending" {
		t.Fatal("missing pending status")
	}
	first := pending()
	patch(`{"status":"active"}`, 409)
	patch(`{"suspension_id":"`+first+`","appeal_decision":"rejected"}`, 200)
	patch(`{"suspension_id":"`+first+`","appeal_decision":"approved"}`, 409)
	patch(`{"status":"banned"}`, 409)
	check(appeal(a), 409)
	check(appeal(login(subject, false, "rejected")), 409)
	patch(`{"status":"active"}`, 200)
	profile(a, 401)
	patch(`{"status":"banned"}`, 200)
	c := login(subject, false, "eligible")
	check(appeal(c), 201)
	second := pending()
	patch(`{"suspension_id":"`+first+`","appeal_decision":"approved"}`, 409)
	patch(`{"suspension_id":"`+second+`","appeal_decision":"approved"}`, 200)
	profile(c, 401)
	profile(one, 401)
	profile(login(subject, false, ""), 200)
	var visibility string
	if err := st.DB.QueryRow("SELECT status FROM users WHERE user_id = ?", one.user).Scan(&visibility); err != nil || visibility != "hidden" {
		t.Fatalf("visibility after restoration: %s, %v", visibility, err)
	}

	// 旧版封禁没有独立的暂停记录，升级应撤销旧会话并补齐一次申诉资格。
	legacySubject := id.MustNew(id.User)
	legacy := login(legacySubject, false, "")
	if _, err := st.DB.ExecContext(ctx, "UPDATE users SET status = 'banned' WHERE user_id = ?", legacy.user); err != nil {
		t.Fatal(err)
	}
	upgraded, err := store.Open(ctx, dsn, "", "", migrations.InitSQL)
	if err != nil {
		t.Fatal(err)
	}
	defer upgraded.Close()
	profile(legacy, 401)
	check(appeal(login(legacySubject, false, "eligible")), 201)
	if profile(login(legacySubject, false, "pending"), 200)["appeal_status"] != "pending" {
		t.Fatal("legacy user lost pending appeal")
	}

}
