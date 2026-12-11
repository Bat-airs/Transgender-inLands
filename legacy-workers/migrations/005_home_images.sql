-- 主页图片：后台「主页」编辑器上传的小图，直接存 base64（单图 ≤ 500KB）
CREATE TABLE IF NOT EXISTS home_images (
  id         TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  b64        TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT ''
);
