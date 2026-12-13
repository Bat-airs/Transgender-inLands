// Package ratelimit 提供基于 Redis 的简单固定窗口限流（写接口防刷屏/磁盘填充）。
package ratelimit

import (
	"context"
	"time"

	"github.com/redis/go-redis/v9"
)

// Result 描述一次限额判定。
type Result struct {
	Allowed    bool
	RetryAfter time.Duration
	Remaining  int64
}

// Allow 在 window 内最多允许 limit 次；key 由调用方拼好（含 prefix 与主体）。
// Redis 不可用时放行（限流是加固项，不能把站点打死）。
func Allow(ctx context.Context, rdb *redis.Client, prefix, key string, limit int64, window time.Duration) Result {
	if rdb == nil || limit <= 0 || window <= 0 {
		return Result{Allowed: true, Remaining: limit}
	}
	fullKey := prefix + "rl:" + key
	n, err := rdb.Incr(ctx, fullKey).Result()
	if err != nil {
		return Result{Allowed: true, Remaining: limit}
	}
	if n == 1 {
		_ = rdb.Expire(ctx, fullKey, window).Err()
	}
	if n > limit {
		ttl, err := rdb.TTL(ctx, fullKey).Result()
		if err != nil || ttl < 0 {
			ttl = window
		}
		return Result{Allowed: false, RetryAfter: ttl, Remaining: 0}
	}
	return Result{Allowed: true, Remaining: limit - n}
}
