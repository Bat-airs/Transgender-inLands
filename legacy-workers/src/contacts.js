import { now, uid, json, err, shanghaiDay, hasBannedWord, normContacts, audit } from './lib.js';
import { recordContactView } from './meet.js';
import { onBlockChange } from './trust.js';
import { coinApply } from './coins.js';

const DAILY_REVEALS = 10;
const COOLDOWN = 7 * 86400;
const DAILY_REQUESTS = 20;

async function target(env, id) {
  return env.DB.prepare("SELECT * FROM users WHERE id = ? AND status = 'active' AND reviewed = 1").bind(id).first();
}
async function blocked(env, a, b) {
  return !!(await env.DB.prepare('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').bind(a, b, b, a).first());
}

export async function reveal(env, me, id) {
  const u = await target(env, id);
  if (!u || await blocked(env, me.id, id)) return err('找不到这个人', 404);
  if (u.panic) return json({ state: 'offline' });

  if (u.contact_visibility === 'request') {
    const r = await env.DB.prepare('SELECT status FROM contact_requests WHERE requester_id = ? AND target_id = ?').bind(me.id, id).first();
    if (!r) return json({ state: 'need_request' });
    if (r.status !== 'approved') return json({ state: r.status });
  }

  const day = shanghaiDay();
  const used = (await env.DB.prepare('SELECT count FROM reveal_quota WHERE user_id = ? AND day = ?').bind(me.id, day).first('count')) || 0;
  if (used >= DAILY_REVEALS) return json({ state: 'quota', limit: DAILY_REVEALS });
  await env.DB.prepare('INSERT INTO reveal_quota (user_id, day, count) VALUES (?,?,1) ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1').bind(me.id, day).run();
  // rules.html 承诺过「谁看过你的联系方式都有记录」。这里把它变成真的。
  // 失败的记录不能把「查看」本身打挂，所以 recordContactView 内部吞异常。
  await recordContactView(env, me.id, id, u.contact_type || 'contact');
  return json({ state: 'shown', contact_type: u.contact_type, contact_value: u.contact_value,
    contacts: normContacts(u.contacts, u.contact_type, u.contact_value), left: DAILY_REVEALS - used - 1 });
}

export async function createRequest(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.target_id || '');
  const message = String(b.message || '').trim().slice(0, 140);
  if (!me.consent_at || !me.reviewed) return err('先把自己的资料填好、等审核通过，才能发申请');
  if (now() - me.created_at < COOLDOWN) {
    const d = Math.ceil((COOLDOWN - (now() - me.created_at)) / 86400);
    return err(`新账号前 7 天不能发申请，还有 ${d} 天`);
  }
  if (id === me.id) return err('不能申请自己');
  const u = await target(env, id);
  if (!u || await blocked(env, me.id, id)) return err('找不到这个人', 404);
  if (hasBannedWord(message)) return err('留言里有站规禁止的内容');

  const sent = await env.DB.prepare('SELECT COUNT(*) n FROM contact_requests WHERE requester_id = ? AND created_at > ?').bind(me.id, now() - 86400).first('n');
  if (sent >= DAILY_REQUESTS) return err('今天发的申请够多了，明天再来', 429);

  const old = await env.DB.prepare('SELECT * FROM contact_requests WHERE requester_id = ? AND target_id = ?').bind(me.id, id).first();
  if (old) {
    if (old.status === 'pending') return err('已经申请过了，等对方处理');
    if (old.status === 'approved') return err('对方已经同意了，直接查看联系方式');
    if (old.rejections >= 3) return err('对方已拒绝 3 次，不能再申请');
    await env.DB.prepare("UPDATE contact_requests SET status='pending', message=?, created_at=?, decided_at=NULL WHERE id=?").bind(message, now(), old.id).run();
  } else {
    await env.DB.prepare('INSERT INTO contact_requests (id, requester_id, target_id, message, created_at) VALUES (?,?,?,?,?)').bind(uid(), me.id, id, message, now()).run();
  }
  return json({ ok: true });
}

export async function listRequests(env, me) {
  const incoming = await env.DB.prepare(`SELECT r.id, r.message, r.status, r.created_at, u.id uid, u.nickname, u.city
      FROM contact_requests r JOIN users u ON u.id = r.requester_id
      WHERE r.target_id = ? AND u.status = 'active' ORDER BY r.status = 'pending' DESC, r.created_at DESC LIMIT 100`).bind(me.id).all();
  const outgoing = await env.DB.prepare(`SELECT r.id, r.status, r.created_at, u.id uid, u.nickname, u.city
      FROM contact_requests r JOIN users u ON u.id = r.target_id
      WHERE r.requester_id = ? ORDER BY r.created_at DESC LIMIT 100`).bind(me.id).all();
  return json({ incoming: incoming.results, outgoing: outgoing.results });
}

export async function decide(req, env, me, id) {
  const b = await req.json().catch(() => ({}));
  const approve = b.approve === true;
  const r = await env.DB.prepare('SELECT * FROM contact_requests WHERE id = ? AND target_id = ?').bind(id, me.id).first();
  if (!r) return err('申请不存在', 404);
  if (approve) {
    // 批准后互见，反方向也建一条已批准记录
    await env.DB.batch([
      env.DB.prepare("UPDATE contact_requests SET status='approved', decided_at=? WHERE id=?").bind(now(), id),
      env.DB.prepare(`INSERT INTO contact_requests (id, requester_id, target_id, status, created_at, decided_at) VALUES (?,?,?,'approved',?,?)
          ON CONFLICT(requester_id, target_id) DO UPDATE SET status='approved', decided_at=excluded.decided_at`).bind(uid(), me.id, r.requester_id, now(), now()),
    ]);
  } else {
    await env.DB.prepare("UPDATE contact_requests SET status='rejected', rejections = rejections + 1, decided_at=? WHERE id=?").bind(now(), id).run();
  }
  return json({ ok: true });
}

const REASONS = ['scam', 'harassment', 'spam', 'other'];
// 举报要花积分，但每天留一次免费额度：被骚扰的人往往是新号、没币，
// 如果举报要花钱，第一个受害者反而报不了。核实成立后返还并加奖励。
const REPORT_FREE_PER_DAY = 1;
const REPORT_COST = 5;
const REPORT_UPHELD_BONUS = 3;

export async function report(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.target_id || '');
  if (!REASONS.includes(b.reason)) return err('选一个举报类型');
  if (!(await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(id).first())) return err('找不到这个人', 404);
  if (id === me.id) return err('不能举报自己');

  // 同一个人对同一个目标只算一条。重复点不再新增，只累加 report_dups.n ——
  // 重复举报本身是骚扰信号，但不能让 20 连点变成 20 条举报把信誉分灌废。
  const old = await env.DB.prepare('SELECT id, status FROM reports WHERE reporter_id = ? AND target_id = ?')
    .bind(me.id, id).first();
  const t = now();
  if (old) {
    await env.DB.prepare(`INSERT INTO report_dups (reporter_id, target_id, n, last_at) VALUES (?,?,1,?)
        ON CONFLICT(reporter_id, target_id) DO UPDATE SET n = n + 1, last_at = excluded.last_at`)
      .bind(me.id, id, t).run();
    return json({ ok: true, dup: true, status: old.status });
  }

  // 每天第一次免费，之后收费
  const today = (await env.DB.prepare('SELECT COUNT(*) n FROM reports WHERE reporter_id = ? AND created_at > ?')
    .bind(me.id, t - 86400).first('n')) || 0;
  let coins = null;
  if (today >= REPORT_FREE_PER_DAY) {
    coins = await coinApply(env, me.id, -REPORT_COST, 'report', id);
    if (coins === null) {
      return err(`每天第一次举报免费，之后每次要 ${REPORT_COST} 个 🍥。核实成立会返还并加奖励`, 403);
    }
  }

  try {
    await env.DB.prepare('INSERT INTO reports (id, reporter_id, target_id, reason, detail, created_at) VALUES (?,?,?,?,?,?)')
      .bind(uid(), me.id, id, b.reason, String(b.detail || '').slice(0, 500), t).run();
  } catch (e) {
    // 唯一约束撞了（并发双击）：把币退回去，不要吞掉用户的钱
    if (coins !== null) await coinApply(env, me.id, REPORT_COST, 'refund', id).catch(() => {});
    return json({ ok: true, dup: true });
  }
  await audit(env, me.id, 'report', `${id} ${b.reason}`);
  return json({ ok: true, ...(coins === null ? {} : { coins }) });
}

export async function block(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.target_id || '');
  if (!id || id === me.id) return err('参数不对');
  if (b.undo) {
    await env.DB.prepare('DELETE FROM blocks WHERE user_id=? AND blocked_id=?').bind(me.id, id).run();
  } else {
    await env.DB.prepare('INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?,?,?)').bind(me.id, id, now()).run();
    // ≥3 个不同用户拉黑是信誉分信号。blocks 主键天然去重，trust.js 里自己防重复扣分。
    await onBlockChange(env, id).catch(() => {});
  }
  return json({ ok: true });
}
