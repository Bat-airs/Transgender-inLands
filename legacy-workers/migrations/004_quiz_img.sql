-- 老库补「题目配图」列（只对已有库执行一次；新库 schema.sql 已含）。
-- npx wrangler d1 execute transgender-inlands --local --file=migrations/004_quiz_img.sql
-- npx wrangler d1 execute transgender-inlands --remote --file=migrations/004_quiz_img.sql
ALTER TABLE quiz_questions ADD COLUMN img TEXT NOT NULL DEFAULT '';
