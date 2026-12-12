-- MTF群岛 MySQL 8.4 初始化表结构（全部对外主键均使用 AGENT.md 登记的 <prefix>_<hex> 标识符）

CREATE TABLE IF NOT EXISTS users (
  user_id VARCHAR(48) PRIMARY KEY,
  oidc_issuer VARCHAR(255) NOT NULL,
  oidc_subject VARCHAR(255) NOT NULL,
  name VARCHAR(120) NULL,
  display_name VARCHAR(120) NULL,
  email VARCHAR(320) NULL,
  avatar VARCHAR(2048) NULL,
  profile_version INT NOT NULL DEFAULT 1,
  is_admin TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('active','hidden','banned','deleted') NOT NULL DEFAULT 'hidden',
  reviewed TINYINT(1) NOT NULL DEFAULT 0,
  panic TINYINT(1) NOT NULL DEFAULT 0,
  gate_passed TINYINT(1) NOT NULL DEFAULT 0,
  consent_at BIGINT NULL,
  city VARCHAR(64) NOT NULL DEFAULT '',
  region VARCHAR(64) NOT NULL DEFAULT '',
  district VARCHAR(64) NOT NULL DEFAULT '',
  gender VARCHAR(32) NOT NULL DEFAULT '',
  gender_vis ENUM('public','hidden') NOT NULL DEFAULT 'public',
  bio TEXT NOT NULL,
  intent_json JSON NOT NULL,
  birthday VARCHAR(16) NOT NULL DEFAULT '',
  birthday_vis ENUM('public','hidden') NOT NULL DEFAULT 'hidden',
  hrt_start VARCHAR(16) NOT NULL DEFAULT '',
  hrt_vis ENUM('public','hidden') NOT NULL DEFAULT 'public',
  twitter VARCHAR(64) NOT NULL DEFAULT '',
  twitter_vis ENUM('public','hidden') NOT NULL DEFAULT 'public',
  contacts_json JSON NOT NULL,
  contact_visibility ENUM('request','public') NOT NULL DEFAULT 'request',
  album_vis ENUM('public','hidden') NOT NULL DEFAULT 'public',
  home_md MEDIUMTEXT NOT NULL,
  home_reviewed TINYINT(1) NOT NULL DEFAULT 0,
  coin_balance INT NOT NULL DEFAULT 0,
  last_active_at BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY uq_users_oidc (oidc_issuer, oidc_subject),
  KEY idx_users_status_city (status, reviewed, city)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS auth_sessions (
  session_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  oidc_issuer VARCHAR(255) NOT NULL DEFAULT '',
  oidc_subject VARCHAR(255) NOT NULL DEFAULT '',
  oidc_sid VARCHAR(512) NULL,
  device_label VARCHAR(160) NULL,
  oidc_credentials_enc TEXT NULL,
  suspension_id VARCHAR(48) NULL,
  last_profile_refresh_at BIGINT NOT NULL DEFAULT 0,
  expires_at BIGINT NOT NULL,
  revoked_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  KEY idx_sessions_user (user_id, revoked_at),
  KEY idx_sessions_oidc_sid (oidc_issuer, oidc_subject, oidc_sid(191)),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS site_config (
  k VARCHAR(64) PRIMARY KEY,
  v MEDIUMTEXT NOT NULL,
  updated_by VARCHAR(64) NOT NULL DEFAULT '',
  updated_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS media_files (
  file_id VARCHAR(48) PRIMARY KEY,
  owner_user_id VARCHAR(48) NOT NULL,
  kind VARCHAR(32) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(128) NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_path VARCHAR(512) NOT NULL,
  reviewed TINYINT(1) NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  KEY idx_files_owner_kind (owner_user_id, kind, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS posts (
  post_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  board VARCHAR(32) NOT NULL,
  title VARCHAR(160) NOT NULL DEFAULT '',
  body MEDIUMTEXT NOT NULL,
  tags_json JSON NOT NULL,
  images_json JSON NOT NULL,
  attachments_json JSON NOT NULL,
  comment_count INT NOT NULL DEFAULT 0,
  status ENUM('draft','active','hidden','deleted') NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL DEFAULT 0,
  KEY idx_posts_board_created (board, status, created_at DESC),
  KEY idx_posts_user_created (user_id, status, updated_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS post_tags (
  tag_id VARCHAR(48) PRIMARY KEY,
  name VARCHAR(32) NOT NULL,
  created_by VARCHAR(48) NOT NULL,
  published TINYINT(1) NOT NULL DEFAULT 0,
  use_count INT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  UNIQUE KEY uq_post_tag_name (name),
  KEY idx_post_tags_pub (published, use_count DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS post_tag_links (
  post_id VARCHAR(48) NOT NULL,
  tag_id VARCHAR(48) NOT NULL,
  PRIMARY KEY (post_id, tag_id),
  KEY idx_tag_links_tag (tag_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS post_comments (
  cmt_id VARCHAR(48) PRIMARY KEY,
  post_id VARCHAR(48) NOT NULL,
  parent_cmt_id VARCHAR(48) NULL,
  root_cmt_id VARCHAR(48) NULL,
  reply_to_user_id VARCHAR(48) NULL,
  user_id VARCHAR(48) NOT NULL,
  body TEXT NOT NULL,
  status ENUM('active','deleted') NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  KEY idx_comments_post (post_id, status, created_at ASC),
  KEY idx_comments_root (root_cmt_id, created_at ASC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS post_not_interested (
  user_id VARCHAR(48) NOT NULL,
  post_id VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, post_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS friendships (
  user_a VARCHAR(48) NOT NULL,
  user_b VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_a, user_b)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS friend_requests (
  request_id VARCHAR(48) PRIMARY KEY,
  from_user_id VARCHAR(48) NOT NULL,
  to_user_id VARCHAR(48) NOT NULL,
  message VARCHAR(200) NOT NULL DEFAULT '',
  status ENUM('pending','accepted','rejected') NOT NULL DEFAULT 'pending',
  created_at BIGINT NOT NULL,
  decided_at BIGINT NULL,
  KEY idx_freq_to (to_user_id, status),
  KEY idx_freq_from (from_user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contact_requests (
  request_id VARCHAR(48) PRIMARY KEY,
  from_user_id VARCHAR(48) NOT NULL,
  to_user_id VARCHAR(48) NOT NULL,
  message VARCHAR(200) NOT NULL DEFAULT '',
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  created_at BIGINT NOT NULL,
  decided_at BIGINT NULL,
  KEY idx_creq_to (to_user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contact_views (
  viewer_user_id VARCHAR(48) NOT NULL,
  target_user_id VARCHAR(48) NOT NULL,
  viewed_at BIGINT NOT NULL,
  KEY idx_cviews_target (target_user_id, viewed_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS blocks (
  blocker_user_id VARCHAR(48) NOT NULL,
  target_user_id VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (blocker_user_id, target_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reports (
  report_id VARCHAR(48) PRIMARY KEY,
  reporter_user_id VARCHAR(48) NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id VARCHAR(48) NOT NULL,
  reason VARCHAR(64) NOT NULL,
  detail TEXT NOT NULL,
  status ENUM('open','upheld','dismissed') NOT NULL DEFAULT 'open',
  created_at BIGINT NOT NULL,
  handled_at BIGINT NULL,
  UNIQUE KEY uq_report_once (reporter_user_id, target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS conversations (
  conv_id VARCHAR(48) PRIMARY KEY,
  kind ENUM('dm','group','ticket') NOT NULL,
  title VARCHAR(160) NOT NULL DEFAULT '',
  owner_user_id VARCHAR(48) NULL,
  dm_pair_key VARCHAR(120) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY uq_dm_pair (dm_pair_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_members (
  conv_id VARCHAR(48) NOT NULL,
  user_id VARCHAR(48) NOT NULL,
  role ENUM('owner','admin','member') NOT NULL DEFAULT 'member',
  last_read_at BIGINT NOT NULL DEFAULT 0,
  archived_at BIGINT NULL,
  deleted_at BIGINT NULL,
  cleared_before BIGINT NOT NULL DEFAULT 0,
  joined_at BIGINT NOT NULL,
  PRIMARY KEY (conv_id, user_id),
  KEY idx_chat_members_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_messages (
  msg_id VARCHAR(48) PRIMARY KEY,
  conv_id VARCHAR(48) NOT NULL,
  sender_user_id VARCHAR(48) NOT NULL,
  body TEXT NOT NULL,
  recalled TINYINT(1) NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  KEY idx_chat_msg_conv (conv_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS meet_profiles (
  user_id VARCHAR(48) PRIMARY KEY,
  province VARCHAR(64) NOT NULL DEFAULT '',
  city VARCHAR(64) NOT NULL DEFAULT '',
  district VARCHAR(64) NOT NULL DEFAULT '',
  joined_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS meet_bottles (
  bottle_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  kind ENUM('local','general') NOT NULL DEFAULT 'local',
  province VARCHAR(64) NOT NULL DEFAULT '',
  city VARCHAR(64) NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  status ENUM('active','deleted') NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  KEY idx_bottles_pool (kind, province, status, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tickets (
  ticket_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  conv_id VARCHAR(48) NULL,
  subject VARCHAR(160) NOT NULL,
  status ENUM('open','closed') NOT NULL DEFAULT 'open',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  KEY idx_tickets_user (user_id, updated_at DESC),
  KEY idx_tickets_conv (conv_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ticket_messages (
  msg_id VARCHAR(48) PRIMARY KEY,
  ticket_id VARCHAR(48) NOT NULL,
  sender_user_id VARCHAR(48) NOT NULL,
  is_admin TINYINT(1) NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  KEY idx_tmsg_ticket (ticket_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quiz_questions (
  qst_id VARCHAR(48) PRIMARY KEY,
  legacy_id VARCHAR(64) NOT NULL DEFAULT '',
  theme VARCHAR(32) NOT NULL,
  q_type ENUM('single','multi','bool','fill') NOT NULL DEFAULT 'single',
  prompt TEXT NOT NULL,
  img VARCHAR(512) NOT NULL DEFAULT '',
  options_json JSON NOT NULL,
  answer_json JSON NOT NULL,
  answer_index INT NOT NULL DEFAULT 0,
  explanation TEXT NOT NULL,
  src_name VARCHAR(120) NOT NULL DEFAULT '',
  src_url VARCHAR(512) NOT NULL DEFAULT '',
  score INT NOT NULL DEFAULT 1,
  weight INT NOT NULL DEFAULT 1,
  gate_kind ENUM('optional','required','fixed') NOT NULL DEFAULT 'optional',
  status ENUM('active','disabled') NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  KEY idx_quiz_cat_status (theme, status),
  KEY idx_quiz_legacy (legacy_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quiz_attempts (
  attempt_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  theme VARCHAR(120) NOT NULL DEFAULT '',
  question_ids_json JSON NOT NULL,
  score INT NULL,
  max_score INT NOT NULL DEFAULT 5,
  pass_score INT NOT NULL DEFAULT 4,
  passed TINYINT(1) NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  submitted_at BIGINT NULL,
  KEY idx_qatt_user (user_id, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS coin_txns (
  txn_id VARCHAR(48) PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  delta INT NOT NULL,
  balance_after INT NOT NULL,
  reason VARCHAR(64) NOT NULL,
  day_key VARCHAR(16) NULL,
  created_at BIGINT NOT NULL,
  KEY idx_coin_user (user_id, created_at DESC),
  UNIQUE KEY uq_coin_checkin (user_id, reason, day_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS memorials (
  memorial_id VARCHAR(48) PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  dates VARCHAR(64) NOT NULL DEFAULT '',
  tribute TEXT NOT NULL,
  created_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  audit_id VARCHAR(48) PRIMARY KEY,
  actor_id VARCHAR(64) NOT NULL,
  action VARCHAR(64) NOT NULL,
  target VARCHAR(255) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  KEY idx_audit_created (created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
