package notifications

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/luminet2023/transgender-inlands/backend/internal/id"
)

func TestSanitizeLink(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"/feed/post_abc", "/feed/post_abc"},
		{"  /account  ", "/account"},
		{"", ""},
		{"https://evil.example/phish", ""},
		{"//evil.example/phish", ""},
		{"javascript:alert(1)", ""},
	}
	for _, tc := range cases {
		if got := SanitizeLink(tc.in); got != tc.want {
			t.Fatalf("SanitizeLink(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestNotificationHubLocalFanOut(t *testing.T) {
	hub := NewHub(nil)
	uid := id.MustNew(id.User)
	ch, cancel := hub.Subscribe(uid)
	defer cancel()

	hub.Publish(context.Background(), []string{uid, uid}, "notification.new", map[string]any{
		"unread_count": 3,
	})

	select {
	case frame := <-ch:
		if frame.Event != "notification.new" {
			t.Fatalf("unexpected event %q", frame.Event)
		}
		var body map[string]any
		if err := json.Unmarshal(frame.Data, &body); err != nil {
			t.Fatalf("unmarshal payload: %v", err)
		}
		if body["unread_count"] != float64(3) {
			t.Fatalf("unexpected unread_count: %v", body["unread_count"])
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for SSE notification frame")
	}

	cancel()
	if _, open := <-ch; open {
		t.Fatal("expected subscription channel to be closed after cancel")
	}
}

func TestNotiIdentifierPrefix(t *testing.T) {
	nid := id.MustNew(id.Noti)
	if !id.IsValid(nid, id.Noti) {
		t.Fatalf("expected valid noti_ id, got %q", nid)
	}
	if id.IsValid(nid, id.Post) {
		t.Fatalf("noti_ id must not validate as post_")
	}
}
