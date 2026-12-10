-- 个人资料增强：性别 / 生日 / HRT / 推特 / 省市 / 相册 / 头像
-- 每个字段带 public|hidden 可见性；头像与相册图片存 profile_images

ALTER TABLE users ADD COLUMN avatar_id     TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN gender        TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN gender_vis    TEXT NOT NULL DEFAULT 'public';
ALTER TABLE users ADD COLUMN birthday      TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN birthday_vis  TEXT NOT NULL DEFAULT 'hidden';
ALTER TABLE users ADD COLUMN hrt_start     TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN hrt_vis       TEXT NOT NULL DEFAULT 'public';
ALTER TABLE users ADD COLUMN twitter       TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN twitter_vis   TEXT NOT NULL DEFAULT 'hidden';
ALTER TABLE users ADD COLUMN region        TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN district      TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN album_vis     TEXT NOT NULL DEFAULT 'hidden';

-- kind: avatar=头像（每人一张） album=相册（最多 9 张）
CREATE TABLE IF NOT EXISTS profile_images (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'album',
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_images_user ON profile_images(user_id, kind, created_at);
