package notifications

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

type SSEFrame struct {
	Event string
	Data  json.RawMessage
}

type wireEvent struct {
	TargetUserIDs []string        `json:"target_user_ids"`
	Event         string          `json:"event"`
	Data          json.RawMessage `json:"data"`
}

// Hub 管理用户维度通知 SSE 订阅，并通过 Redis Pub/Sub 支持多实例实时推送。
type Hub struct {
	store   *store.Store
	channel string

	mu   sync.RWMutex
	subs map[string]map[chan SSEFrame]struct{}
}

func NewHub(st *store.Store) *Hub {
	prefix := "inlands:"
	if st != nil && st.RedisPrefix != "" {
		prefix = st.RedisPrefix
	}
	hub := &Hub{
		store:   st,
		channel: prefix + "notifications:events",
		subs:    make(map[string]map[chan SSEFrame]struct{}),
	}
	if st != nil && st.Redis != nil {
		go hub.runRedisSubscriber()
	}
	return hub
}

func (hub *Hub) runRedisSubscriber() {
	for {
		ctx := context.Background()
		ps := hub.store.Redis.Subscribe(ctx, hub.channel)
		ch := ps.Channel()
		for msg := range ch {
			var wire wireEvent
			if err := json.Unmarshal([]byte(msg.Payload), &wire); err != nil {
				continue
			}
			hub.dispatchLocal(wire.TargetUserIDs, SSEFrame{
				Event: wire.Event,
				Data:  wire.Data,
			})
		}
		_ = ps.Close()
		log.Printf("[notifications-sse] redis pubsub disconnected, retrying in 2s...")
		time.Sleep(2 * time.Second)
	}
}

func (hub *Hub) Subscribe(userID string) (<-chan SSEFrame, func()) {
	ch := make(chan SSEFrame, 32)
	hub.mu.Lock()
	set := hub.subs[userID]
	if set == nil {
		set = make(map[chan SSEFrame]struct{})
		hub.subs[userID] = set
	}
	set[ch] = struct{}{}
	hub.mu.Unlock()

	var once sync.Once
	cancel := func() {
		once.Do(func() {
			hub.mu.Lock()
			if set := hub.subs[userID]; set != nil {
				delete(set, ch)
				if len(set) == 0 {
					delete(hub.subs, userID)
				}
			}
			hub.mu.Unlock()
			close(ch)
		})
	}
	return ch, cancel
}

func (hub *Hub) dispatchLocal(targetUserIDs []string, frame SSEFrame) {
	seen := make(map[string]bool, len(targetUserIDs))
	hub.mu.RLock()
	defer hub.mu.RUnlock()
	for _, uid := range targetUserIDs {
		if uid == "" || seen[uid] {
			continue
		}
		seen[uid] = true
		for ch := range hub.subs[uid] {
			select {
			case ch <- frame:
			default:
			}
		}
	}
}

func (hub *Hub) Publish(ctx context.Context, targetUserIDs []string, event string, payload any) {
	if hub == nil || len(targetUserIDs) == 0 {
		return
	}
	dataRaw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	frame := SSEFrame{Event: event, Data: dataRaw}
	if hub.store != nil && hub.store.Redis != nil {
		wireRaw, err := json.Marshal(wireEvent{
			TargetUserIDs: targetUserIDs,
			Event:         event,
			Data:          dataRaw,
		})
		if err == nil {
			if pubErr := hub.store.Redis.Publish(ctx, hub.channel, wireRaw).Err(); pubErr == nil {
				return
			}
		}
	}
	hub.dispatchLocal(targetUserIDs, frame)
}

func writeSSEFrame(w http.ResponseWriter, flusher http.Flusher, event string, data []byte) error {
	if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, string(data)); err != nil {
		return err
	}
	flusher.Flush()
	return nil
}
