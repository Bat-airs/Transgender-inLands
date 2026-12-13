package community

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

type SSEFrame struct {
	Event string
	Data  json.RawMessage
}

type chatWireEvent struct {
	TargetUserIDs []string        `json:"target_user_ids"`
	Event         string          `json:"event"`
	Data          json.RawMessage `json:"data"`
}

// ChatHub 管理用户维度 SSE 订阅，并通过 Redis Pub/Sub 支持多实例事件广播。
type ChatHub struct {
	store   *store.Store
	channel string

	mu   sync.RWMutex
	subs map[string]map[chan SSEFrame]struct{}
}

func NewChatHub(st *store.Store) *ChatHub {
	prefix := "inlands:"
	if st != nil && st.RedisPrefix != "" {
		prefix = st.RedisPrefix
	}
	hub := &ChatHub{
		store:   st,
		channel: prefix + "chat:events",
		subs:    make(map[string]map[chan SSEFrame]struct{}),
	}
	if st != nil && st.Redis != nil {
		go hub.runRedisSubscriber()
	}
	return hub
}

func (hub *ChatHub) runRedisSubscriber() {
	for {
		ctx := context.Background()
		ps := hub.store.Redis.Subscribe(ctx, hub.channel)
		ch := ps.Channel()
		for msg := range ch {
			var wire chatWireEvent
			if err := json.Unmarshal([]byte(msg.Payload), &wire); err != nil {
				continue
			}
			hub.dispatchLocal(wire.TargetUserIDs, SSEFrame{
				Event: wire.Event,
				Data:  wire.Data,
			})
		}
		_ = ps.Close()
		log.Printf("[sse] redis pubsub disconnected, retrying in 2s...")
		time.Sleep(2 * time.Second)
	}
}

func (hub *ChatHub) Subscribe(userID string) (<-chan SSEFrame, func()) {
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

func (hub *ChatHub) dispatchLocal(targetUserIDs []string, frame SSEFrame) {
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
				// 慢客户端丢弃旧帧，避免阻塞广播
			}
		}
	}
}

func (hub *ChatHub) Publish(ctx context.Context, targetUserIDs []string, event string, payload any) {
	if hub == nil || len(targetUserIDs) == 0 {
		return
	}
	dataRaw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	frame := SSEFrame{Event: event, Data: dataRaw}
	if hub.store != nil && hub.store.Redis != nil {
		wireRaw, err := json.Marshal(chatWireEvent{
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

// GET /backend-api/chat/events (user scope: chat:read)
func (h *Handler) StreamChatEvents(c *gin.Context) {
	userID := auth.UserID(c)
	if h.Hub == nil {
		h.Hub = NewChatHub(h.Store)
	}

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		c.AbortWithStatus(http.StatusInternalServerError)
		return
	}
	rc := http.NewResponseController(c.Writer)
	_ = rc.SetWriteDeadline(time.Time{})

	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	readyRaw, _ := json.Marshal(gin.H{
		"connected": true,
		"user_id":   userID,
		"ts":        time.Now().Unix(),
	})
	if err := writeSSEFrame(c.Writer, flusher, "ready", readyRaw); err != nil {
		return
	}

	ch, cancel := h.Hub.Subscribe(userID)
	defer cancel()

	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()

	ctx := c.Request.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case frame, open := <-ch:
			if !open {
				return
			}
			active := h.Store.StreamSessionActive(ctx, auth.SessionID(c))
			if !active && frame.Event != "session.revoked" {
				return
			}
			if err := writeSSEFrame(c.Writer, flusher, frame.Event, frame.Data); err != nil || !active {
				return
			}
		case <-ticker.C:
			if !h.Store.StreamSessionActive(ctx, auth.SessionID(c)) {
				return
			}
			if _, err := fmt.Fprint(c.Writer, ": keepalive\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}
