-- 帖子点赞与个人书签收藏表

CREATE TABLE IF NOT EXISTS post_likes (
  user_id VARCHAR(48) NOT NULL,
  post_id VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, post_id),
  KEY idx_post_likes_post (post_id),
  CONSTRAINT fk_post_likes_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_post_likes_post FOREIGN KEY (post_id) REFERENCES posts(post_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS post_bookmarks (
  user_id VARCHAR(48) NOT NULL,
  post_id VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, post_id),
  KEY idx_post_bookmarks_user_created (user_id, created_at DESC),
  KEY idx_post_bookmarks_post (post_id),
  CONSTRAINT fk_post_bookmarks_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_post_bookmarks_post FOREIGN KEY (post_id) REFERENCES posts(post_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
