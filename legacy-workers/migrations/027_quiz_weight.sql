-- 题目权重：入站卷抽题时按权重加权抽样，数字越大越容易被抽中（默认 1，范围 1–10）。
ALTER TABLE quiz_questions ADD COLUMN weight INTEGER NOT NULL DEFAULT 1;
