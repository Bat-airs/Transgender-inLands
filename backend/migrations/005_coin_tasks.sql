-- 鱼板币运营任务：管理后台发布，按受众（新人/全体）定向，用户领取即发放奖励。
CREATE TABLE IF NOT EXISTS coin_tasks (
  task_id VARCHAR(48) PRIMARY KEY,
  title VARCHAR(120) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  reward INT NOT NULL,
  audience ENUM('all','newcomer') NOT NULL DEFAULT 'all',
  recurring ENUM('once','daily') NOT NULL DEFAULT 'once',
  condition_key ENUM('none','post','comment','signin','profile','expr') NOT NULL DEFAULT 'none',
  condition_count INT NOT NULL DEFAULT 1,
  condition_text VARCHAR(200) NOT NULL DEFAULT '',
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_by VARCHAR(48) NOT NULL DEFAULT 'system',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  KEY idx_coin_tasks_active (active, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
