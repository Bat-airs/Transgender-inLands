-- 错误记录：线上出 500 时能查到「哪条路径、谁、什么堆栈、多久一次」。
--
-- 为什么要有：src/index.js 的兜底只有一句 console.error(e)，本地能看终端，
-- 线上 wrangler tail 一关这次 500 就没了。用户来说「点了个按钮就报错」，
-- 运维手上没有任何东西可查。全站 20 多处 catch(e) 里也只有这一处会写 stderr。
--
-- 合并策略：主键就是 hash，"方法 + 路径 + 错误消息" 的指纹。
-- 同一个错误反复触发只会 let count++ 并推进 last_at，不会把表撑爆，
-- 也就不会把真正的新错误挤出列表（这是设计里唯一需要小心的地方）。
--
-- 所以这里**故意不用自增 id 当主键**：如果用 id 主键 + hash 普通列，
-- 每次写入都得先 SELECT 一次看有没有同一个 hash，多一次往返还容易撞并发。
-- hash 当主键的话一条 UPSERT 就同时完成「插入」和「累加」。
--
-- 保留期由 src/cleanup.js 管（30 天），后台「系统 → 错误」页签可视化。
CREATE TABLE IF NOT EXISTS error_log (
  hash     TEXT PRIMARY KEY,           -- sha256(method + path + msg) 前 32 位
  path     TEXT NOT NULL DEFAULT '',
  method   TEXT NOT NULL DEFAULT '',
  user_id  TEXT NOT NULL DEFAULT '',   -- 出错时的登录用户，没登录是空串
  msg      TEXT NOT NULL DEFAULT '',
  stack    TEXT NOT NULL DEFAULT '',   -- 截断到 2000 字，够定位到文件行号
  count    INTEGER NOT NULL DEFAULT 1, -- 累计触发次数
  first_at INTEGER NOT NULL,
  last_at  INTEGER NOT NULL
);

-- 列表默认按最近一次排序
CREATE INDEX IF NOT EXISTS idx_error_log_last ON error_log(last_at DESC);
-- 「最烦人的错误排前面」
CREATE INDEX IF NOT EXISTS idx_error_log_count ON error_log(count DESC);
