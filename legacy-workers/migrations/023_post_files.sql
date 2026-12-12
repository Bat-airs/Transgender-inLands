-- 岛附件：文件本体放 R2（binding FILES），这里只存元数据。
-- post_id 为空 = 已上传但还没随帖子发出去（2 天后由上传接口顺手清理）。
CREATE TABLE IF NOT EXISTS post_files (
  id TEXT PRIMARY KEY,
  post_id TEXT,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_files_post ON post_files(post_id);
CREATE INDEX IF NOT EXISTS idx_post_files_user ON post_files(user_id, created_at);
