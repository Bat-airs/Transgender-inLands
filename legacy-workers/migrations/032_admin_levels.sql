-- 后台分级：admins.level，数字越小权限越大。
--
--   0  rootadmin   最高（岛主）
--   1  superadmin  仅次于 root
--   2  admin
--   3  review      和 admin 同级（能力表里两项完全相同）
--   10 user        站内普通用户，**不在 admins 表里**，只用于显示层级
--
-- 为什么要有这个：在这之前 admins 表只有「是/不是管理员」，任何一个管理员
-- 都能建账号、删账号、改站点设置、删用户。风纪（review）这种只该审核内容
-- 的角色没法存在，出事也没有「谁的权限不该做到这一步」可查。
--
-- 迁移纪律（见 README「迁移」一节）：默认值取最低档 3，迁移不给人升级；
-- 唯一例外是把最早建的那个账号升为 0，否则没有任何人能管账号。
ALTER TABLE admins ADD COLUMN level INTEGER NOT NULL DEFAULT 3;

-- 最早创建的那个账号 = 第一个开后台的人 = rootadmin。
-- 用 (created_at, username) 排序保证结果稳定（created_at 同秒时不会随机取）。
UPDATE admins SET level = 0
 WHERE id = (SELECT id FROM admins ORDER BY created_at, username LIMIT 1);

-- 兜底：库里一个人都没有时上面那条 UPDATE 影响 0 行，不用管；
-- 下一个通过 /admin/api/auth/setup 创建的账号，代码里直接写成 level 0。
