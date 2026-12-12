// 鱼板币（🍥）：新用户初始 10 个，每日签到 +1。
// 余额在 users.coins，增减一律走 coinApply 并写流水，别直接 UPDATE。
import { now, json, err, uid, shanghaiDay } from './lib.js';

export const COIN_START = 10;
export const COIN_NAME = '鱼板币';
export const COIN_ICON = '🍥';
export const CHECKIN_GAIN = 1;
// 建群收费：不收钱的话群会滥起来，而且这是站内唯一能一次拉进几十人的动作
export const GROUP_CREATE_COST = 5;

const REASON_LABEL = {
  signup: '注册赠送',
  checkin: '每日签到',
  admin: '管理调整',
  spend: '消费',
  refund: '退回',
  post_image: '带图发帖',
  download: '下载附件',
  create_group: '建群',
  meet_bottle: '漂流瓶扔瓶子',
  report: '举报（超出免费额度）',
};
export const coinReasonLabel = r => REASON_LABEL[r] || r || '变动';

export async function coinBalance(env, userId) {
  const n = await env.DB.prepare('SELECT coins FROM users WHERE id = ?').bind(userId).first('coins');
  return Number(n) || 0;
}

// 建群实际收费：后台站点设置里的 group_create_cost 说了算（0 = 免费）。
// 直接读 site_config 表，不 import site.js —— site.js 反过来 import 了本文件，互相 import 会成环。
export async function groupCreateCost(env) {
  try {
    const v = await env.DB.prepare("SELECT v FROM site_config WHERE k = 'group_create_cost'").first('v');
    if (v === null || v === undefined) return GROUP_CREATE_COST;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 999 ? n : GROUP_CREATE_COST;
  } catch { return GROUP_CREATE_COST; }
}

// 原子增减，余额不足返回 null 且不写流水。
export async function coinApply(env, userId, delta, reason, ref = '') {
  const d = Math.trunc(Number(delta) || 0);
  if (!d) return coinBalance(env, userId);
  const r = await env.DB.prepare('UPDATE users SET coins = coins + ? WHERE id = ? AND coins + ? >= 0')
    .bind(d, userId, d).run();
  if (!r.meta || !r.meta.changes) return null;
  const bal = await coinBalance(env, userId);
  await env.DB.prepare('INSERT INTO coin_txns (id, user_id, delta, reason, ref, balance, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(uid(), userId, d, reason, String(ref || ''), bal, now()).run();
  return bal;
}

// 注册记一笔初始 10 个，流水从第一天就有据可查。
export async function coinSignupBonus(env, userId) {
  await env.DB.prepare('INSERT INTO coin_txns (id, user_id, delta, reason, ref, balance, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(uid(), userId, COIN_START, 'signup', '', COIN_START, now()).run();
}

export async function getCoins(env, me) {
  const coins = await coinBalance(env, me.id);
  const today = shanghaiDay();
  const checked = !!(await env.DB.prepare("SELECT 1 ok FROM coin_txns WHERE user_id = ? AND reason = 'checkin' AND ref = ? LIMIT 1")
    .bind(me.id, today).first());
  const rows = await env.DB.prepare('SELECT delta, reason, balance, created_at FROM coin_txns WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30')
    .bind(me.id).all();
  return json({
    coins, start: COIN_START, name: COIN_NAME, icon: COIN_ICON, gain: CHECKIN_GAIN,
    today, checked,
    txns: rows.results.map(t => ({
      delta: t.delta, reason: t.reason, label: coinReasonLabel(t.reason),
      balance: t.balance, at: t.created_at,
    })),
  });
}

export async function checkin(env, me) {
  const today = shanghaiDay();
  const done = await env.DB.prepare("SELECT 1 ok FROM coin_txns WHERE user_id = ? AND reason = 'checkin' AND ref = ? LIMIT 1")
    .bind(me.id, today).first();
  if (done) return err('今天已经签到过了，明天再来～', 400);
  const bal = await coinApply(env, me.id, CHECKIN_GAIN, 'checkin', today);
  return json({ ok: true, coins: bal, gained: CHECKIN_GAIN });
}
