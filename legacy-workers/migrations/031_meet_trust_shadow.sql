-- 031：面基广场 + 信誉分 + 联系方式查看记录 + 影子封禁 + 举报去重 + AI 分诊队列
-- 全部 IF NOT EXISTS，重复执行安全。

-- ============ 1. 举报去重 ============
-- 以前 reports 没有唯一约束，一个人对同一目标连点 20 次就是 20 条举报，
-- 信誉分一旦读举报数就被灌废。这里先清历史重复（按 reporter+target 只留最早一条），
-- 再建唯一索引；重复举报不再新增行，改成 dup_n 累加（重复本身是骚扰信号）。
DELETE FROM reports
 WHERE reporter_id IS NOT NULL
   AND id NOT IN (SELECT MIN(id) FROM reports WHERE reporter_id IS NOT NULL GROUP BY reporter_id, target_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_unique ON reports(reporter_id, target_id);

-- 重复举报单独计数：重复本身是骚扰信号（值得管理员看一眼），但不能变成 20 条举报。
CREATE TABLE IF NOT EXISTS report_dups (
  reporter_id TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  n           INTEGER NOT NULL DEFAULT 0,
  last_at     INTEGER NOT NULL,
  PRIMARY KEY (reporter_id, target_id)
);

-- ============ 2. 联系方式查看记录 ============
-- rules.html 原本承诺「谁看过你的联系方式都有记录」，但库里只有 reveal_quota（只存次数），
-- 从来没记过「谁」。这张表把承诺变成真的。单向透明：被看的人能看到谁看过自己。
CREATE TABLE IF NOT EXISTS contact_views (
  id         TEXT PRIMARY KEY,
  viewer_id  TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  field      TEXT NOT NULL DEFAULT 'contact',   -- contact | contacts | <具体联系方式标签>
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_views_target ON contact_views(target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_views_viewer ON contact_views(viewer_id, created_at DESC);

-- ============ 3. 信誉分 ============
-- 初版只有三个档：normal（正常）/ watch（观察，无实际惩罚，只排后面）/ limited（受限）。
-- 分数不公开：公开就等于给攻击者一个靶子，也会变成公开排名。
CREATE TABLE IF NOT EXISTS trust_score (
  user_id    TEXT PRIMARY KEY,
  score      INTEGER NOT NULL DEFAULT 60,
  band       TEXT NOT NULL DEFAULT 'normal',
  updated_at INTEGER NOT NULL,
  CHECK (band IN ('normal','watch','limited'))
);

CREATE TABLE IF NOT EXISTS trust_events (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  delta      INTEGER NOT NULL,
  reason     TEXT NOT NULL,          -- report_upheld | block_3 | request_rejected | active_week | admin
  ref        TEXT NOT NULL DEFAULT '',
  score      INTEGER NOT NULL,       -- 变动后的分数
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trust_events_user ON trust_events(user_id, created_at DESC);

-- ============ 4. 影子封禁 ============
-- 效果：她自己的内容别人看不见（帖子/瓶子/申请），但她照常能读所有内容。
-- 默认 7 天（site_config.shadow_days），管理员可以在后台逐个改期限或立即解除。
-- 硬性豁免（写在 src/shadow.js 里，不是查询里加个条件）：sos 板块、crisis_alerts 告警、
-- 工单、管理员通知——这四条路径不受影子封禁影响。
CREATE TABLE IF NOT EXISTS shadow_bans (
  user_id    TEXT PRIMARY KEY,
  reason     TEXT NOT NULL DEFAULT '',
  by_admin   TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  lifted_at  INTEGER,
  lifted_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_shadow_active ON shadow_bans(lifted_at, expires_at);

-- ============ 5. 面基广场 ============
-- 加入广场 = 同意「至少对同城所有已加入者可见」；想更私密就用 visibility='circle'。
-- district 只用于匹配、不公开展示（见 users.district 的注释），所以这里也是：只有双方
-- 都开了 use_district 才按区县过滤，且只在服务端用，不回给前端。
CREATE TABLE IF NOT EXISTS meet_profiles (
  user_id      TEXT PRIMARY KEY,
  city         TEXT NOT NULL DEFAULT '',
  district     TEXT NOT NULL DEFAULT '',
  -- 可见性不在这里：那是每个瓶子自己的属性（meet_bottles.vis），
  -- 同一个人可能这条想给全城看、下一条只想给熟人看。
  use_district INTEGER NOT NULL DEFAULT 0,       -- 1=愿意按区县匹配（服务端用，不外传）
  safety_ack_at INTEGER NOT NULL DEFAULT 0,      -- 读过一次线下安全提示的时间（减速带，不是免责勾选）
  joined_at    INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meet_bottles (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  content    TEXT NOT NULL,
  -- local = 带位置的（限本城看，同时最多 2 个活跃，防刷屏；旅游的人在别市也能扔）
  -- general = 普通瓶子，不带位置，跨城可见
  kind       TEXT NOT NULL DEFAULT 'local',
  -- 谁能看见这个瓶子。每次扔的时候单独选，不跟着账号走：
  -- 同一个人可能这条想给全城看、下一条只想给熟人看。
  vis        TEXT NOT NULL DEFAULT 'public',   -- public=同城/跨城可见 | circle=仅我的社交圈
  city       TEXT NOT NULL DEFAULT '',
  district   TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'active',   -- active | hidden | removed
  report_n   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (kind IN ('local','general')),
  CHECK (vis IN ('public','circle'))
);
CREATE INDEX IF NOT EXISTS idx_meet_bottles_city ON meet_bottles(city, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_meet_bottles_user ON meet_bottles(user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_meet_bottles_kind ON meet_bottles(kind, status, created_at DESC);

-- 线下邀约留痕：双方各过一次确认页，留一条时间戳（谁、什么时候、约在哪个区）。
-- 不是免责声明，是出事时能证明平台记录过双方自愿、约在公共场所。
CREATE TABLE IF NOT EXISTS meet_intents (
  id         TEXT PRIMARY KEY,
  bottle_id  TEXT NOT NULL DEFAULT '',
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  city       TEXT NOT NULL DEFAULT '',
  district   TEXT NOT NULL DEFAULT '',
  confirmed_at INTEGER NOT NULL,
  UNIQUE (from_id, to_id, bottle_id)
);
CREATE INDEX IF NOT EXISTS idx_meet_intents_to ON meet_intents(to_id, confirmed_at DESC);

-- ============ 6. AI 分诊队列 ============
-- 模型只做分流，不做判决：level 只允许 normal / watch（观察 = 什么都不变，只进人工队列）。
-- 影子封禁和封号只能由人工触发。engine='' 表示还没跑过模型（默认状态，接口留着不调用）。
CREATE TABLE IF NOT EXISTS triage_queue (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,               -- post | bottle
  ref_id      TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  level       TEXT NOT NULL DEFAULT 'normal',
  score       INTEGER NOT NULL DEFAULT 0,
  reason      TEXT NOT NULL DEFAULT '',
  tags        TEXT NOT NULL DEFAULT '[]',
  engine      TEXT NOT NULL DEFAULT '',    -- '' = 未跑；'stub' / 'ofox:qwen3.8-flash' 等
  state       TEXT NOT NULL DEFAULT 'pending',  -- pending | reviewed | dismissed
  reviewed_by TEXT,
  reviewed_at INTEGER,
  created_at  INTEGER NOT NULL,
  CHECK (level IN ('normal','watch'))
);
CREATE INDEX IF NOT EXISTS idx_triage_state ON triage_queue(state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_triage_ref ON triage_queue(kind, ref_id);
