package community

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

func TestChatHubLocalFanOut(t *testing.T) {
	hub := NewChatHub(nil)

	chA1, cancelA1 := hub.Subscribe("user_a")
	defer cancelA1()
	chA2, cancelA2 := hub.Subscribe("user_a")
	defer cancelA2()
	chB, cancelB := hub.Subscribe("user_b")
	defer cancelB()

	hub.Publish(context.Background(), []string{"user_a", "user_b"}, "message.created", map[string]any{
		"msg_id": "msg_123",
		"body":   "hello sse",
	})

	for name, ch := range map[string]<-chan SSEFrame{"A1": chA1, "A2": chA2, "B": chB} {
		select {
		case frame := <-ch:
			if frame.Event != "message.created" {
				t.Fatalf("%s: unexpected event %q", name, frame.Event)
			}
			var body map[string]any
			if err := json.Unmarshal(frame.Data, &body); err != nil || body["body"] != "hello sse" {
				t.Fatalf("%s: unexpected payload %s", name, string(frame.Data))
			}
		case <-time.After(time.Second):
			t.Fatalf("%s: timed out waiting for SSE event", name)
		}
	}

	// Unsubscribe A1 and ensure A2 still receives without panicking
	cancelA1()
	hub.Publish(context.Background(), []string{"user_a"}, "conversation.created", map[string]any{"conv_id": "conv_1"})
	select {
	case frame := <-chA2:
		if frame.Event != "conversation.created" {
			t.Fatalf("unexpected event %q", frame.Event)
		}
	case <-time.After(time.Second):
		t.Fatalf("A2 timed out after A1 cancel")
	}
}
