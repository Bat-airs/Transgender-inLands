-- 2026-12-08 二次元题：片名统一为官方译名《别当欧尼酱了！》（お兄ちゃんはおしまい！）
UPDATE quiz_questions SET q = REPLACE(q, '《哥哥是妹妹啦！》', '《别当欧尼酱了！》')
WHERE q LIKE '%《哥哥是妹妹啦！》%';
