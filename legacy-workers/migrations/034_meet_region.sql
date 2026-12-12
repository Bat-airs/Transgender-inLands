-- 漂流瓶：面基广场改成漂流瓶，地区从「省级单级」升级成「省 + 市两级」。
-- 同时去掉「必须审核通过才能进」的门槛（这个不是表结构能管的，见 src/meet.js）。
--
-- 老数据兼容：province 用短名，和 users.city / 原 meet_profiles.city 存的值一致
-- （都是「北京 / 河北 / 内蒙古」这种），所以 city 可以直接搬到 province，
-- 市级先留空 —— 老用户下次进广场时重新选一次市就行，不清不丢。

ALTER TABLE meet_profiles ADD COLUMN province TEXT NOT NULL DEFAULT '';
UPDATE meet_profiles SET province = city WHERE province = '';

ALTER TABLE meet_bottles ADD COLUMN province TEXT NOT NULL DEFAULT '';
UPDATE meet_bottles SET province = city WHERE province = '' AND kind = 'local';
-- 位置瓶原来的 city 装的是省名（老版本就是这么存的），搬到 province 后 city 清空，
-- 免得前端把它当市名显示成「广东 · 广东」。
UPDATE meet_bottles SET city = '' WHERE kind = 'local' AND city = province;
-- 普通瓶本来就不带地区，把残留清干净
UPDATE meet_bottles SET province = '', city = '', district = '' WHERE kind = 'general';

ALTER TABLE meet_intents ADD COLUMN province TEXT NOT NULL DEFAULT '';
UPDATE meet_intents SET province = city WHERE province = '';

CREATE INDEX IF NOT EXISTS idx_meet_bottles_province ON meet_bottles(province, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_meet_profiles_province ON meet_profiles(province);
