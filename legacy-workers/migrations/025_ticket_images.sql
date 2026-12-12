-- 工单配图：每条消息可以带图（前端压缩后 base64 存 D1，最多 3 张、单张 500KB 以内）。
-- 只有工单本人 / 管理员能取图（/api/tickets/img/<id> 与 /admin/api/ticket-img?id=<id>）。
CREATE TABLE IF NOT EXISTS ticket_images (
  id         TEXT PRIMARY KEY,
  ticket_id  TEXT NOT NULL,
  message_id TEXT NOT NULL,
  user_id    TEXT NOT NULL,      -- 上传者：站内 user_id，或管理员标识（admin:username / dev@local）
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_imgs_ticket ON ticket_images(ticket_id);
CREATE INDEX IF NOT EXISTS idx_ticket_imgs_msg ON ticket_images(message_id);
