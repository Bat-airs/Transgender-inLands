-- 题库扩展：题型（单选/多选/判断/填空）+ 结构化答案。
-- 老库执行一次（新库直接 schema.sql 就带这两列，不用跑这个文件）：
--   npx wrangler d1 execute transgender-inlands --local --file=migrations/002_quiz_types.sql
--   npx wrangler d1 execute transgender-inlands --remote --file=migrations/002_quiz_types.sql
-- 重复执行会报 duplicate column name，是预期结果，忽略即可。
ALTER TABLE quiz_questions ADD COLUMN type TEXT NOT NULL DEFAULT 'single';
ALTER TABLE quiz_questions ADD COLUMN answer TEXT NOT NULL DEFAULT '[]';

-- 老题都是单选：把 answer 按 a 回填成 [a]
UPDATE quiz_questions SET answer = '[' || a || ']'
 WHERE answer IS NULL OR answer = '[]' OR answer = '';
UPDATE quiz_questions SET type = 'single'
 WHERE type IS NULL OR type = '';
