-- 广场改板块版：每帖归一个板块（医疗 / 交友 / 化妆 / 今天也很可爱呢 / 游戏 / 小说岛 / 网站运营）
-- 空串 = 老帖子没分板块，只在「全部」里出现
ALTER TABLE posts ADD COLUMN board TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_posts_board ON posts(board, created_at DESC);
