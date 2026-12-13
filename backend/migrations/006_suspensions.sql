CREATE TABLE IF NOT EXISTS account_suspensions (
  suspension_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  previous_status ENUM('active','hidden') NOT NULL,
  started_at BIGINT NOT NULL,
  ended_at BIGINT NULL,
  active_user_id VARCHAR(48) GENERATED ALWAYS AS (IF(ended_at IS NULL, user_id, NULL)) STORED,
  appeal_status ENUM('eligible','pending','approved','rejected') NOT NULL DEFAULT 'eligible',
  appeal_text TEXT NULL,
  submitted_at BIGINT NULL,
  decided_by VARCHAR(48) NULL,
  decided_at BIGINT NULL,
  UNIQUE KEY uq_active_suspension (active_user_id),
  CONSTRAINT fk_suspension_user FOREIGN KEY (user_id) REFERENCES users(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 历史封禁没有可见性记录，解封时默认隐藏，避免自动公开个人资料。
INSERT INTO account_suspensions (suspension_id, user_id, previous_status, started_at)
SELECT CONCAT('susp_', HEX(RANDOM_BYTES(16))), u.user_id, 'hidden', u.updated_at
FROM users u LEFT JOIN account_suspensions a ON a.active_user_id = u.user_id
WHERE u.status = 'banned' AND a.suspension_id IS NULL;
