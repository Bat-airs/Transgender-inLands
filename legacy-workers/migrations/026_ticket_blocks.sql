-- 工单黑名单：管理员可以禁止某个用户再提交工单（可选 7 天 / 30 天 / 永久）。
-- ticket_block_until：NULL = 正常；-1 = 永久；其他 = 到期的 Unix 秒。
-- 封禁只影响「发工单 / 回复工单」，历史工单仍可查看。
ALTER TABLE users ADD COLUMN ticket_block_until INTEGER;
ALTER TABLE users ADD COLUMN ticket_blocked_by TEXT;
ALTER TABLE users ADD COLUMN ticket_blocked_at INTEGER;
