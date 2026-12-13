-- 用户站内通知表（互动 / 社交 / 系统）

CREATE TABLE IF NOT EXISTS notifications (
  noti_id VARCHAR(48) NOT NULL PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  actor_user_id VARCHAR(48) NULL,
  category VARCHAR(32) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  link VARCHAR(255) NOT NULL DEFAULT '',
  target_type VARCHAR(32) NOT NULL DEFAULT '',
  target_id VARCHAR(48) NOT NULL DEFAULT '',
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  read_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_notifications_user_created (user_id, created_at DESC),
  KEY idx_notifications_user_unread (user_id, is_read, created_at DESC),
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_notifications_actor FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
