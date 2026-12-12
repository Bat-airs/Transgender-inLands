-- 030：QQ 式群权限 + 群机器人 + 表情包收藏
--
-- 权限矩阵（群主 / 管理员 / 成员）落在 conversations 的几个开关上，
-- 单人禁言落在 chat_members.muted_until，判定统一走 src/chat.js 的 permsOf()。
-- 机器人消息用 chat_messages.bot = 1 + from_id 全 0 作哨兵，不再造假的用户行。

-- 全员禁言：1 = 只有群主和管理员能发言
ALTER TABLE conversations ADD COLUMN mute_all INTEGER NOT NULL DEFAULT 0;
-- 谁可以邀请好友进群：'admin'（默认）| 'all'
ALTER TABLE conversations ADD COLUMN invite_mode TEXT NOT NULL DEFAULT 'admin';
-- 谁可以改群名/群公告：'admin'（默认）| 'all'
ALTER TABLE conversations ADD COLUMN edit_mode TEXT NOT NULL DEFAULT 'admin';
-- 管理员上限：群主设置管理员时不能超过
ALTER TABLE conversations ADD COLUMN max_admins INTEGER NOT NULL DEFAULT 5;
-- 群机器人：入群欢迎 + 斜杠命令
ALTER TABLE conversations ADD COLUMN bot_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE conversations ADD COLUMN bot_nick TEXT NOT NULL DEFAULT '群岛助手';

-- 单人禁言：到期毫秒时间戳，0 = 没被禁言
ALTER TABLE chat_members ADD COLUMN muted_until INTEGER NOT NULL DEFAULT 0;

-- 机器人发的消息
ALTER TABLE chat_messages ADD COLUMN bot INTEGER NOT NULL DEFAULT 0;

-- 群解散后保留 3 天：这三天里原成员还能看记录、导出、下载附件，到期由清理任务删干净
ALTER TABLE conversations ADD COLUMN dissolved_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN purged_at INTEGER NOT NULL DEFAULT 0;

-- 表情包：用户收藏的图片，本体复用 chat_uploads（键 sticker/<id>），这里只做收藏夹
CREATE TABLE IF NOT EXISTS chat_stickers (
  user_id    TEXT NOT NULL,
  upload_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, upload_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_stickers_user ON chat_stickers(user_id, created_at DESC);
