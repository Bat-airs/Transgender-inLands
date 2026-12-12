-- 2026-12-08 准入答题：每题分值 + 题目在卷子里的角色（自选 / 必答 / 必定出现）
-- 老库执行：npx wrangler d1 execute transgender-inlands --remote --file=migrations/018_quiz_gate_kinds.sql
ALTER TABLE quiz_questions ADD COLUMN score INTEGER NOT NULL DEFAULT 1;
ALTER TABLE quiz_questions ADD COLUMN gate_kind TEXT NOT NULL DEFAULT 'optional';
