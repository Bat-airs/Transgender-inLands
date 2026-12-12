-- 026_im → QQ 式聊天系统（会话 / 成员 / 消息 / 附件）
--
-- 旧模型：im_threads(a_id,b_id) 写死一对一，im_messages.b64 把图片语音塞进 D1。
-- 新模型：conversations 同时装 dm 和 group；chat_members 管角色、昵称、已读位置；
--         chat_messages 只存文字与附件元数据，图片/文件/语音本体进 R2。
-- 数据迁移见 026_im_chat_migrate.sql（本文件只建表）。

CREATE TABLE IF NOT EXISTS conversations (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'dm',      -- dm | group
  title       TEXT NOT NULL DEFAULT '',        -- 群名；dm 留空，展示对方昵称
  notice      TEXT NOT NULL DEFAULT '',        -- 群公告
  owner_id    TEXT NOT NULL DEFAULT '',        -- 群主；dm 留空
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  last_at     INTEGER NOT NULL DEFAULT 0,      -- 最后一条消息时间，列表排序用
  last_text   TEXT NOT NULL DEFAULT '',        -- 列表预览（截断后的明文摘要）
  dissolved   INTEGER NOT NULL DEFAULT 0       -- 群解散标记
);
CREATE INDEX IF NOT EXISTS idx_conv_kind_last ON conversations(kind, last_at DESC);

-- 成员：dm 两人各一行，群 N 行。last_read_at 是已读水位，未读数按它算，不再逐条写 read_at。
CREATE TABLE IF NOT EXISTS chat_members (
  conv_id      TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  role         TEXT NOT NULL DEFAULT 'member', -- owner | admin | member
  nick         TEXT NOT NULL DEFAULT '',       -- 群昵称
  joined_at    INTEGER NOT NULL,
  last_read_at INTEGER NOT NULL DEFAULT 0,
  muted        INTEGER NOT NULL DEFAULT 0,     -- 免打扰
  pinned       INTEGER NOT NULL DEFAULT 0,     -- 置顶
  left_at      INTEGER,                        -- 退群时间；NULL = 在群里
  PRIMARY KEY (conv_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id, left_at);

CREATE TABLE IF NOT EXISTS chat_messages (
  id          TEXT PRIMARY KEY,
  conv_id     TEXT NOT NULL,
  from_id     TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'text',    -- text | image | file | voice
  body        TEXT NOT NULL DEFAULT '',
  reply_to    TEXT NOT NULL DEFAULT '',        -- 引用的消息 id
  mentions    TEXT NOT NULL DEFAULT '',        -- JSON 数组：被 @ 的 user_id
  -- 附件（kind != text 时用）：本体在 R2，键 chat/<id>，D1 只留元数据
  att_id      TEXT NOT NULL DEFAULT '',
  att_name    TEXT NOT NULL DEFAULT '',
  att_mime    TEXT NOT NULL DEFAULT '',
  att_size    INTEGER NOT NULL DEFAULT 0,
  dur_ms      INTEGER NOT NULL DEFAULT 0,      -- 语音时长
  created_at  INTEGER NOT NULL,                -- 毫秒时间戳
  recalled_at INTEGER                            -- 撤回时间；撤回后 body 清空
);
CREATE INDEX IF NOT EXISTS idx_chat_msgs_conv ON chat_messages(conv_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_msgs_from ON chat_messages(from_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_msgs_created ON chat_messages(created_at);

-- 聊天附件配额：每个用户每天上传多少、总量多少，防刷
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
