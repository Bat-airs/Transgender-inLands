-- 评论点赞表

CREATE TABLE IF NOT EXISTS comment_likes (
  user_id VARCHAR(48) NOT NULL,
  cmt_id VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, cmt_id),
  KEY idx_comment_likes_cmt (cmt_id),
  CONSTRAINT fk_comment_likes_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_comment_likes_cmt FOREIGN KEY (cmt_id) REFERENCES post_comments(cmt_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
