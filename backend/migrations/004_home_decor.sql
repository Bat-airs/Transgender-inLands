-- 个人主页两侧装饰（home_decor）与装饰留言板消息表

CREATE TABLE IF NOT EXISTS decor_messages (
  msg_id VARCHAR(48) PRIMARY KEY,
  owner_id VARCHAR(48) NOT NULL,
  widget_id VARCHAR(64) NOT NULL,
  author_id VARCHAR(48) NOT NULL,
  author_name VARCHAR(120) NOT NULL DEFAULT '',
  content VARCHAR(400) NOT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_decor_msgs_owner (owner_id, widget_id, created_at DESC),
  KEY idx_decor_msgs_author (author_id, created_at DESC),
  CONSTRAINT fk_decor_msgs_owner FOREIGN KEY (owner_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_decor_msgs_author FOREIGN KEY (author_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
