CREATE TABLE IF NOT EXISTS users (
  id                 TEXT PRIMARY KEY,
  uid                TEXT UNIQUE,                  -- 8 位数字，用户之间加好友/找人用
  coins              INTEGER NOT NULL DEFAULT 10,   -- 鱼板币余额（初始 10）
  email              TEXT NOT NULL UNIQUE,
  keycloak_sub       TEXT UNIQUE,                  -- 跨岛账号（Keycloak）sub；空 = 只用邮箱码登录
  email_verified_at  INTEGER NOT NULL,
  nickname           TEXT NOT NULL DEFAULT '',
  handle             TEXT NOT NULL DEFAULT '',      -- 用户名（@名）：英文开头、区分大小写、全站唯一
  city               TEXT NOT NULL DEFAULT '',
  contact_type       TEXT NOT NULL DEFAULT 'qq',
  contact_value      TEXT NOT NULL DEFAULT '',
contacts           TEXT NOT NULL DEFAULT '[]',
  contact_visibility TEXT NOT NULL DEFAULT 'request',
  bio                TEXT,
  intent             TEXT,
  gender             TEXT NOT NULL DEFAULT '',      -- mtf/mtx/ftm/ftx/ally_m/ally_f
  gender_vis         TEXT NOT NULL DEFAULT 'public',
  birthday           TEXT NOT NULL DEFAULT '',      -- YYYY-MM-DD
  birthday_vis       TEXT NOT NULL DEFAULT 'hidden',
  hrt_start          TEXT NOT NULL DEFAULT '',      -- YYYY-MM
  hrt_vis            TEXT NOT NULL DEFAULT 'public',
  twitter            TEXT NOT NULL DEFAULT '',      -- 不含 @
  twitter_vis        TEXT NOT NULL DEFAULT 'hidden',
  region             TEXT NOT NULL DEFAULT '',      -- 市
  district           TEXT NOT NULL DEFAULT '',      -- 区县（只用于匹配，不公开展示）
  album_vis          TEXT NOT NULL DEFAULT 'hidden',
  avatar_id          TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'hidden',
  reviewed           INTEGER NOT NULL DEFAULT 0,
  panic              INTEGER NOT NULL DEFAULT 0,
  consent_at         INTEGER,
  created_at         INTEGER NOT NULL,
  last_active_at     INTEGER,
  ticket_block_until INTEGER,                      -- 工单黑名单：NULL 正常 / -1 永久 / 到期秒
  ticket_blocked_by  TEXT,
  ticket_blocked_at  INTEGER,
  CHECK (contact_visibility IN ('request','public')),
  CHECK (status IN ('active','hidden','banned','deleted'))
);
CREATE INDEX IF NOT EXISTS idx_users_city ON users(city, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_handle ON users(handle) WHERE handle <> '';

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER
);

-- 二次验证（TOTP）：登录后的账号可自行绑定；confirmed=1 才生效
CREATE TABLE IF NOT EXISTS user_totp (
  user_id      TEXT PRIMARY KEY,
  secret       TEXT NOT NULL,          -- base32
  confirmed    INTEGER NOT NULL DEFAULT 0,
  fails        INTEGER NOT NULL DEFAULT 0,
  last_fail_at INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER NOT NULL DEFAULT 0, -- 最后用过的 step，防同一码重放
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, ip_hash TEXT, code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otp_email ON otp_codes(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_otp_ip ON otp_codes(ip_hash, created_at DESC);

-- 仅本地开发用：DEV_MODE=1 时把验证码明文留一份，给 /dev/codes 页面看。
-- 线上 DEV_MODE=0，永远不会写入。
CREATE TABLE IF NOT EXISTS dev_mail (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, code TEXT NOT NULL, created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contact_requests (
  id TEXT PRIMARY KEY, requester_id TEXT NOT NULL, target_id TEXT NOT NULL,
  message TEXT, status TEXT NOT NULL DEFAULT 'pending',
  rejections INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, decided_at INTEGER,
  UNIQUE (requester_id, target_id)
);

CREATE TABLE IF NOT EXISTS blocks (
  user_id TEXT NOT NULL, blocked_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, reporter_id TEXT, target_id TEXT NOT NULL,
  reason TEXT NOT NULL, detail TEXT, status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL, handled_at INTEGER, handled_by TEXT
);

CREATE TABLE IF NOT EXISTS reveal_quota (
  user_id TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY, actor_id TEXT, action TEXT NOT NULL,
  target TEXT, created_at INTEGER NOT NULL
);

-- 准入测试 / 题库练习记录：用于限流与事后审计（不存答案原文，只存得分）
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'gate',
  correct INTEGER NOT NULL, total INTEGER NOT NULL,
  passed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user ON quiz_attempts(user_id, created_at);

-- 题库（由后台维护，首次启动从 src/quiz.js 播种一次）
-- status: active=在用 pending=待审核 off=已下架 rejected=已驳回
CREATE TABLE IF NOT EXISTS quiz_questions (
  id         TEXT PRIMARY KEY,
  cat        TEXT NOT NULL,
  q          TEXT NOT NULL,
  opts       TEXT NOT NULL,            -- JSON 字符串数组（填空题为 []）
  a          INTEGER NOT NULL,         -- 单选题正确项下标（兼容旧列；判断题同单选）
  type       TEXT NOT NULL DEFAULT 'single', -- single=单选 multi=多选 bool=判断 fill=填空
  answer     TEXT NOT NULL DEFAULT '[]',     -- JSON 数组：选项下标（单选/多选/判断）或可接受文本（填空）
  why        TEXT NOT NULL,
  src_name   TEXT NOT NULL DEFAULT '',
  src_url    TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'pending',
  created_by TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  img        TEXT NOT NULL DEFAULT '', -- 题干配图（data URL，前端压缩后 <= ~300KB）
  score      INTEGER NOT NULL DEFAULT 1,          -- 答对得分（分，1–100）
  gate_kind  TEXT NOT NULL DEFAULT 'optional',    -- 入站卷角色：optional=自选 / required=必答 / fixed=必定出现
  weight     INTEGER NOT NULL DEFAULT 1,          -- 抽题权重 1–10，越大越常被抽中（migrations/027）
  CHECK (status IN ('active','pending','off','rejected')),
  CHECK (gate_kind IN ('optional','required','fixed'))
);
CREATE INDEX IF NOT EXISTS idx_quiz_questions_status ON quiz_questions(status, cat);

CREATE TABLE IF NOT EXISTS quiz_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS quiz_edit_log (
  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
  question_id TEXT NOT NULL, before TEXT, after TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quiz_edit_log_q ON quiz_edit_log(question_id, created_at DESC);

-- 邀请码：新用户注册必须凭码；每码可设次数与有效期，可随时停用
CREATE TABLE IF NOT EXISTS invites (
  code       TEXT PRIMARY KEY,
  note       TEXT NOT NULL DEFAULT '',
  max_uses   INTEGER NOT NULL DEFAULT 1,
  uses       INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  disabled   INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_created ON invites(created_at DESC);

CREATE TABLE IF NOT EXISTS invite_uses (
  code       TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  email      TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (code, user_id)
);
CREATE INDEX IF NOT EXISTS idx_invite_uses_user ON invite_uses(user_id);

-- 站点设置：公告、注册开关、是否强制邀请码（后台「设置」页可改）
CREATE TABLE IF NOT EXISTS site_config (
  k          TEXT PRIMARY KEY,
  v          TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

-- 主页图片：后台「主页」编辑器上传的小图，直接存 base64（单图 ≤ 500KB）
CREATE TABLE IF NOT EXISTS home_images (
  id         TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT ''
);

-- 个人主页（用户自由编辑，发布前审核）
CREATE TABLE IF NOT EXISTS user_home (
  user_id     TEXT PRIMARY KEY,
  md          TEXT NOT NULL DEFAULT '',
  html        TEXT NOT NULL DEFAULT '',
  css         TEXT NOT NULL DEFAULT '',
  project     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',
  reason      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by TEXT
);
CREATE TABLE IF NOT EXISTS user_home_images (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_home_images_user ON user_home_images(user_id);

-- 个人资料图片：头像（每人一张）+ 相册（最多 9 张）
CREATE TABLE IF NOT EXISTS profile_images (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'album',  -- avatar | album
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_images_user ON profile_images(user_id, kind, created_at);

-- 广场发帖（板块版时间线）：正文 + 最多 4 张图，每帖归一个板块
-- board 空串 = 没分板块（老帖子），只在「全部」里出现
CREATE TABLE IF NOT EXISTS posts (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  content    TEXT NOT NULL,
  board      TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_board ON posts(board, created_at DESC);

CREATE TABLE IF NOT EXISTS post_images (
  id         TEXT PRIMARY KEY,
  post_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_images_post ON post_images(post_id);

-- 岛附件：本体放 R2（binding FILES），这里只存元数据
-- post_id 为空 = 传了还没发出去（2 天后由上传接口顺手清理）
CREATE TABLE IF NOT EXISTS post_files (
  id         TEXT PRIMARY KEY,
  post_id    TEXT,
  user_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  ext        TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  r2_key     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_files_post ON post_files(post_id);
CREATE INDEX IF NOT EXISTS idx_post_files_user ON post_files(user_id, created_at);

-- 紧急求助告警：发在「紧急求助」版，或别的版命中自杀/自伤关键词时落一条
CREATE TABLE IF NOT EXISTS crisis_alerts (
  id         TEXT PRIMARY KEY,
  post_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'board',   -- board | keyword
  state      TEXT NOT NULL DEFAULT 'open',    -- open | handled
  note       TEXT,
  handled_by TEXT,
  handled_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crisis_state ON crisis_alerts(state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crisis_post ON crisis_alerts(post_id);

-- 聊天系统（会话 / 成员 / 消息），dm 与群聊共用一套表；迁移见 migrations/028、029
CREATE TABLE IF NOT EXISTS conversations (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'dm',      -- dm | group
  title       TEXT NOT NULL DEFAULT '',        -- 群名；dm 留空
  notice      TEXT NOT NULL DEFAULT '',        -- 群公告
  owner_id    TEXT NOT NULL DEFAULT '',        -- 群主
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  last_at     INTEGER NOT NULL DEFAULT 0,
  last_text   TEXT NOT NULL DEFAULT '',
  dissolved   INTEGER NOT NULL DEFAULT 0,
  -- 群权限（QQ 式，见 migrations/030）
  mute_all    INTEGER NOT NULL DEFAULT 0,      -- 全员禁言
  invite_mode TEXT NOT NULL DEFAULT 'admin',   -- 谁能拉人：admin | all
  edit_mode   TEXT NOT NULL DEFAULT 'admin',   -- 谁能改群名公告：admin | all
  max_admins  INTEGER NOT NULL DEFAULT 5,      -- 管理员上限
  bot_enabled INTEGER NOT NULL DEFAULT 1,      -- 群机器人
  bot_nick    TEXT NOT NULL DEFAULT '群岛助手',
  dissolved_at INTEGER NOT NULL DEFAULT 0,     -- 解散时间；之后 3 天还能看/导出
  purged_at    INTEGER NOT NULL DEFAULT 0      -- 到期清理完成的时间
);
CREATE INDEX IF NOT EXISTS idx_conv_kind_last ON conversations(kind, last_at DESC);

-- 成员：dm 两人各一行，群 N 行；last_read_at 是已读水位
CREATE TABLE IF NOT EXISTS chat_members (
  conv_id      TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  role         TEXT NOT NULL DEFAULT 'member', -- owner | admin | member
  nick         TEXT NOT NULL DEFAULT '',
  joined_at    INTEGER NOT NULL,
  last_read_at INTEGER NOT NULL DEFAULT 0,
  muted        INTEGER NOT NULL DEFAULT 0,
  pinned       INTEGER NOT NULL DEFAULT 0,
  muted_until  INTEGER NOT NULL DEFAULT 0,     -- 单人禁言到期时间，0 = 没禁言
  left_at      INTEGER,
  PRIMARY KEY (conv_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id, left_at);

-- 消息：附件本体在 R2（chat/<id>），这里只存元数据
CREATE TABLE IF NOT EXISTS chat_messages (
  id          TEXT PRIMARY KEY,
  conv_id     TEXT NOT NULL,
  from_id     TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'text',    -- text | image | file | voice
  body        TEXT NOT NULL DEFAULT '',
  reply_to    TEXT NOT NULL DEFAULT '',
  mentions    TEXT NOT NULL DEFAULT '',
  att_id      TEXT NOT NULL DEFAULT '',
  att_name    TEXT NOT NULL DEFAULT '',
  att_mime    TEXT NOT NULL DEFAULT '',
  att_size    INTEGER NOT NULL DEFAULT 0,
  dur_ms      INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  recalled_at INTEGER,
  bot         INTEGER NOT NULL DEFAULT 0        -- 机器人发的消息
);
CREATE INDEX IF NOT EXISTS idx_chat_msgs_conv ON chat_messages(conv_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_msgs_from ON chat_messages(from_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_msgs_created ON chat_messages(created_at);

CREATE TABLE IF NOT EXISTS chat_uploads (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  conv_id    TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  mime       TEXT NOT NULL DEFAULT '',
  size       INTEGER NOT NULL DEFAULT 0,
  r2_key     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_uploads_user ON chat_uploads(user_id, created_at DESC);

-- 表情包收藏：图片本体复用 chat_uploads，这里只是「我的收藏」（见 migrations/030）
CREATE TABLE IF NOT EXISTS chat_stickers (
  user_id    TEXT NOT NULL,
  upload_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, upload_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_stickers_user ON chat_stickers(user_id, created_at DESC);

-- 旧版站内私信（保留只读，数据已迁移到 conversations/chat_messages）
CREATE TABLE IF NOT EXISTS im_threads (
  id         TEXT PRIMARY KEY,
  a_id       TEXT NOT NULL,             -- 两人 id 字典序小的一侧
  b_id       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_at    INTEGER NOT NULL,
  UNIQUE(a_id, b_id)
);
CREATE INDEX IF NOT EXISTS idx_im_threads_a ON im_threads(a_id, last_at DESC);
CREATE INDEX IF NOT EXISTS idx_im_threads_b ON im_threads(b_id, last_at DESC);

CREATE TABLE IF NOT EXISTS im_messages (
  id         TEXT PRIMARY KEY,
  thread_id  TEXT NOT NULL,
  from_id    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'text',    -- text / image / voice
  body       TEXT NOT NULL DEFAULT '',        -- 文字内容；图片/语音留空
  mime       TEXT NOT NULL DEFAULT '',
  b64        TEXT NOT NULL DEFAULT '',        -- 图片/语音的 base64 数据
  dur_ms     INTEGER NOT NULL DEFAULT 0,      -- 语音时长
  created_at INTEGER NOT NULL,                -- 毫秒时间戳，便于增量拉取
  read_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_im_messages_thread ON im_messages(thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_im_messages_unread ON im_messages(thread_id, read_at);
CREATE INDEX IF NOT EXISTS idx_im_messages_created ON im_messages(created_at);


-- 纪念墙：站内公示的逝者（姓名/生卒年/城市/纪念语/照片），仅后台维护
CREATE TABLE IF NOT EXISTS memorials (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  years      TEXT NOT NULL DEFAULT '',
  city       TEXT NOT NULL DEFAULT '',
  note       TEXT NOT NULL DEFAULT '',
  photo      TEXT NOT NULL DEFAULT '',          -- memorial_images.id，空 = 没有照片
  sort       INTEGER NOT NULL DEFAULT 0,
  visible    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memorials_vis ON memorials(visible, sort);

-- 纪念墙照片（一张一条，单独存避免撑大 memorials 行；只有后台能上传）
CREATE TABLE IF NOT EXISTS memorial_images (
  id         TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- 好友系统：申请记录 + 双向好友关系（一行一个方向）
CREATE TABLE IF NOT EXISTS friend_requests (
  id         TEXT PRIMARY KEY,
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  message    TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'pending',   -- pending | accepted | rejected
  rejections INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  UNIQUE (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_friend_requests_to ON friend_requests(to_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS friendships (
  user_id    TEXT NOT NULL,
  friend_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_id)
);
CREATE INDEX IF NOT EXISTS idx_friendships_user ON friendships(user_id, created_at DESC);

-- 鱼板币（🍥）流水：每次增减记一行，balance 为变动后余额
CREATE TABLE IF NOT EXISTS coin_txns (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL,           -- signup | checkin | admin | spend | refund
  ref        TEXT NOT NULL DEFAULT '',
  balance    INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coin_txns_user ON coin_txns(user_id, created_at DESC);

-- MTF Auth OIDC 授权码流程的一次性 state/PKCE/nonce 暂存（5 分钟，用后即删）
CREATE TABLE IF NOT EXISTS oidc_states (
  state      TEXT PRIMARY KEY,
  verifier   TEXT NOT NULL,
  nonce      TEXT NOT NULL DEFAULT '',
  invite     TEXT NOT NULL DEFAULT '',
  handle     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 社交账号登录（GitHub / Google / X）：第三方身份 → 本站用户 的映射
-- 一个用户可以有多个第三方身份；provider_uid 是平台侧稳定 id（GitHub 数字 id、Google sub、X id）
CREATE TABLE IF NOT EXISTS oauth_identities (
  provider     TEXT NOT NULL,
  provider_uid TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  email        TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_uid)
);
CREATE INDEX IF NOT EXISTS idx_oauth_identities_user ON oauth_identities(user_id);

-- 社交登录授权码流程的一次性 state（5 分钟，用后即删）；verifier 为空表示该平台不走 PKCE
CREATE TABLE IF NOT EXISTS oauth_social_states (
  state      TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  verifier   TEXT NOT NULL DEFAULT '',
  invite     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 社交账号注册暂存：第三方授权成功、但还没建本站账号（等用户在「继续注册」页填邮箱/跳过，30 分钟）
CREATE TABLE IF NOT EXISTS social_signups (
  ticket       TEXT PRIMARY KEY,
  provider     TEXT NOT NULL,
  provider_uid TEXT NOT NULL,
  name         TEXT NOT NULL DEFAULT '',
  email        TEXT NOT NULL DEFAULT '',   -- 平台返回且已验证的邮箱（可为空）
  invite       TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_social_signups_created ON social_signups(created_at);

-- 后台独立账号（和站内用户分开）：见 migrations/020_admin_auth.sql
CREATE TABLE IF NOT EXISTS admins (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  pass_hash     TEXT NOT NULL,
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER
);
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash   TEXT PRIMARY KEY,
  admin_id     TEXT NOT NULL,
  expires_at   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER,
  ip_hash      TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);
CREATE TABLE IF NOT EXISTS admin_login_attempts (
  id         TEXT PRIMARY KEY,
  ip_hash    TEXT,
  username   TEXT,
  ok         INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_attempts_time ON admin_login_attempts(created_at);

-- 工单：用户反馈 / 故障 / 申诉 / 建议，管理员在后台回复并推进状态（见 migrations/024_tickets.sql）
CREATE TABLE IF NOT EXISTS tickets (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'feedback',  -- feedback / bug / appeal / suggest / other
  title        TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open',      -- open / working / resolved / closed
  user_read_n  INTEGER NOT NULL DEFAULT 0,       -- 用户已经看过的管理员回复条数
  handled_by   TEXT,
  handled_at   INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_user   ON tickets(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, updated_at DESC);
CREATE TABLE IF NOT EXISTS ticket_messages (
  id          TEXT PRIMARY KEY,
  ticket_id   TEXT NOT NULL,
  author_type TEXT NOT NULL,      -- user / admin
  author_id   TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs ON ticket_messages(ticket_id, created_at);

-- 工单配图：每条消息最多 3 张，前端压缩后 base64 存 D1（见 migrations/025_ticket_images.sql）
CREATE TABLE IF NOT EXISTS ticket_images (
  id         TEXT PRIMARY KEY,
  ticket_id  TEXT NOT NULL,
  message_id TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_imgs_ticket ON ticket_images(ticket_id);
CREATE INDEX IF NOT EXISTS idx_ticket_imgs_msg ON ticket_images(message_id);

/* ==================== 面基广场 / 信誉分 / 影子封禁（迁移 031） ==================== */

-- 举报去重：一个人对同一目标连点 20 次只算一条（重复举报记录但不加权，见 contacts.js）
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_unique ON reports(reporter_id, target_id);

-- 重复举报单独计数：重复本身是骚扰信号，但不能变成 20 条举报
CREATE TABLE IF NOT EXISTS report_dups (
  reporter_id TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  n           INTEGER NOT NULL DEFAULT 0,
  last_at     INTEGER NOT NULL,
  PRIMARY KEY (reporter_id, target_id)
);

-- 联系方式查看记录：让 rules.html 那句「谁看过你的联系方式都有记录」变成真的。
-- 只记联系方式类字段的查看，不记看主页/看帖子；单向透明，被看的人能查。
CREATE TABLE IF NOT EXISTS contact_views (
  id         TEXT PRIMARY KEY,
  viewer_id  TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  field      TEXT NOT NULL DEFAULT 'contact',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_views_target ON contact_views(target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_views_viewer ON contact_views(viewer_id, created_at DESC);

-- 信誉分：只有 normal / watch / limited 三档；分数不公开
CREATE TABLE IF NOT EXISTS trust_score (
  user_id    TEXT PRIMARY KEY,
  score      INTEGER NOT NULL DEFAULT 60,
  band       TEXT NOT NULL DEFAULT 'normal',
  updated_at INTEGER NOT NULL,
  CHECK (band IN ('normal','watch','limited'))
);
CREATE TABLE IF NOT EXISTS trust_events (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  ref        TEXT NOT NULL DEFAULT '',
  score      INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trust_events_user ON trust_events(user_id, created_at DESC);

-- 影子封禁：内容别人看不见，但她照常能读。默认 7 天，管理员可逐个改期限。
-- 豁免路径写在 src/shadow.js：sos 板块、crisis_alerts 告警、工单、管理员通知。
CREATE TABLE IF NOT EXISTS shadow_bans (
  user_id    TEXT PRIMARY KEY,
  reason     TEXT NOT NULL DEFAULT '',
  by_admin   TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  lifted_at  INTEGER,
  lifted_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_shadow_active ON shadow_bans(lifted_at, expires_at);

-- 漂流瓶广场：加入 = 至少对同省已加入者可见
-- province = 省 / 直辖市（短名，和 users.city 同一套写法）；city = 市（可空 = 只看全省）
CREATE TABLE IF NOT EXISTS meet_profiles (
  user_id      TEXT PRIMARY KEY,
  province     TEXT NOT NULL DEFAULT '',
  city         TEXT NOT NULL DEFAULT '',
  district     TEXT NOT NULL DEFAULT '',
  use_district INTEGER NOT NULL DEFAULT 0,
  safety_ack_at INTEGER NOT NULL DEFAULT 0,
  joined_at    INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meet_profiles_province ON meet_profiles(province);

CREATE TABLE IF NOT EXISTS meet_bottles (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  content    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'local',
  vis        TEXT NOT NULL DEFAULT 'public',
  province   TEXT NOT NULL DEFAULT '',
  city       TEXT NOT NULL DEFAULT '',
  district   TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'active',
  report_n   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (kind IN ('local','general')),
  CHECK (vis IN ('public','circle'))
);
CREATE INDEX IF NOT EXISTS idx_meet_bottles_province ON meet_bottles(province, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_meet_bottles_city ON meet_bottles(city, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_meet_bottles_user ON meet_bottles(user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_meet_bottles_kind ON meet_bottles(kind, status, created_at DESC);

-- 线下邀约留痕（不是免责声明，是出事时能证明双方自愿、约在公共场所）
CREATE TABLE IF NOT EXISTS meet_intents (
  id         TEXT PRIMARY KEY,
  bottle_id  TEXT NOT NULL DEFAULT '',
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  province   TEXT NOT NULL DEFAULT '',
  city       TEXT NOT NULL DEFAULT '',
  district   TEXT NOT NULL DEFAULT '',
  confirmed_at INTEGER NOT NULL,
  UNIQUE (from_id, to_id, bottle_id)
);
CREATE INDEX IF NOT EXISTS idx_meet_intents_to ON meet_intents(to_id, confirmed_at DESC);

-- AI 分诊队列：level 只允许 normal / watch；影子封禁和封号只能人工触发。
-- engine='' 表示没跑过模型（默认，接口留着不调用）。
CREATE TABLE IF NOT EXISTS triage_queue (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  ref_id      TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  level       TEXT NOT NULL DEFAULT 'normal',
  score       INTEGER NOT NULL DEFAULT 0,
  reason      TEXT NOT NULL DEFAULT '',
  tags        TEXT NOT NULL DEFAULT '[]',
  engine      TEXT NOT NULL DEFAULT '',
  state       TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_at INTEGER,
  created_at  INTEGER NOT NULL,
  CHECK (level IN ('normal','watch'))
);
CREATE INDEX IF NOT EXISTS idx_triage_state ON triage_queue(state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triage_ref ON triage_queue(kind, ref_id);

-- 错误记录：线上 500 / 未捕获异常落库，后台「系统 → 错误」页签看（见 migrations/033_error_log.sql）。
-- 主键是 hash（方法 + 路径 + 消息的指纹）：同一条错误反复触发只累加 count，
-- 一条 UPSERT 同时完成插入与合并，不用先 SELECT。
CREATE TABLE IF NOT EXISTS error_log (
  hash     TEXT PRIMARY KEY,
  path     TEXT NOT NULL DEFAULT '',
  method   TEXT NOT NULL DEFAULT '',
  user_id  TEXT NOT NULL DEFAULT '',
  msg      TEXT NOT NULL DEFAULT '',
  stack    TEXT NOT NULL DEFAULT '',
  count    INTEGER NOT NULL DEFAULT 1,
  first_at INTEGER NOT NULL,
  last_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_error_log_last ON error_log(last_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_log_count ON error_log(count DESC);
