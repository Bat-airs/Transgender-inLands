package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPublicClientRefresh(t *testing.T) {
	const clientID = "app_T9DdP4daOW0VbgzDfnQ2"
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Error(err)
			return
		}
		if r.PostForm.Get("client_id") != clientID || r.PostForm.Get("grant_type") != "refresh_token" {
			t.Error("refresh request missing public client identity or grant")
		}
		if r.Header.Get("Authorization") != "" || r.PostForm.Has("client_secret") {
			t.Error("public client must not send client authentication")
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"access_token": t.Name()})
	}))
	defer endpoint.Close()
	client := &OIDCClient{clientID: clientID, httpClient: endpoint.Client()}
	if _, err := client.refreshToken(context.Background(), endpoint.URL, t.Name()); err != nil {
		t.Fatal(err)
	}
}
