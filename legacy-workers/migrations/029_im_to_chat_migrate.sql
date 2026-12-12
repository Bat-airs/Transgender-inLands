-- 旧 im_* 数据平移到 conversations / chat_members / chat_messages。
-- 一次性执行；可重复执行（INSERT OR IGNORE + 只处理还没搬过的 thread）。
--
-- 注意：
-- 1. 旧 im_threads 没有 kind，一律当 dm。
-- 2. 旧 b64 图片/语音搬进 chat_uploads 的 r2_key 是空的（当初 D1 内联，没进 R2），
--    所以消息只保留 kind 与 body 摘要，附件本体标成已丢失，前端显示「旧版图片已过期」。
-- 3. 其他消息原样搬，created_at 已经是毫秒，直接用。

INSERT OR IGNORE INTO conversations (id, kind, title, notice, owner_id, created_by, created_at, last_at, last_text, dissolved)
SELECT t.id, 'dm', '', '', '', t.a_id, t.created_at, t.last_at,
       COALESCE((SELECT substr(m.body, 1, 80) FROM im_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1), ''),
       0
FROM im_threads t;

INSERT OR IGNORE INTO chat_members (conv_id, user_id, role, nick, joined_at, last_read_at, muted, pinned, left_at)
SELECT t.id, t.a_id, 'member', '', t.created_at, 0, 0, 0, NULL FROM im_threads t;
INSERT OR IGNORE INTO chat_members (conv_id, user_id, role, nick, joined_at, last_read_at, muted, pinned, left_at)
SELECT t.id, t.b_id, 'member', '', t.created_at, 0, 0, 0, NULL FROM im_threads t;

INSERT OR IGNORE INTO chat_messages (id, conv_id, from_id, kind, body, reply_to, mentions,
  att_id, att_name, att_mime, att_size, dur_ms, created_at, recalled_at)
SELECT m.id, m.thread_id, m.from_id,
       CASE WHEN m.kind IN ('image', 'voice') THEN m.kind ELSE 'text' END,
       CASE WHEN m.kind = 'text' THEN m.body ELSE '' END,
       '', '',
       '', '', '', 0,
       COALESCE(m.dur_ms, 0), m.created_at, NULL
FROM im_messages m;

-- 已读位置：旧模型按条记 read_at，搬成「该会话最后一条己方之外消息的时间」当水位。
UPDATE chat_members
SET last_read_at = COALESCE((
  SELECT MAX(m.created_at) FROM im_messages m
  WHERE m.thread_id = chat_members.conv_id AND m.from_id != chat_members.user_id AND m.read_at IS NOT NULL
), 0)
WHERE EXISTS (SELECT 1 FROM im_threads t WHERE t.id = chat_members.conv_id);
