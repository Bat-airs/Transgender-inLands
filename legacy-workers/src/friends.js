// 好友系统：申请 → 同意 / 拒绝 → 互加好友；私信只在好友之间发。
// 关系存两行（a→b、b→a），列表查询不用 OR，删除时两行一起删。
import { now, uid, json, err, hasBannedWord, audit } from './lib.js';

const DAILY_REQUESTS = 30;
const MAX_REJECTIONS = 3;

async function blocked(env, a, b) {
  return !!(await env.DB.prepare('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)')
    .bind(a, b, b, a).first());
}

export async function isFriend(env, a, b) {
  if (!a || !b || a === b) return false;
  return !!(await env.DB.prepare('SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ?').bind(a, b).first());
}

// 'self' | 'friend' | 'outgoing'（等对方）| 'incoming'（等我）| 'none'
export async function relation(env, meId, otherId) {
  if (!meId || !otherId) return 'none';
  if (meId === otherId) return 'self';
  if (await isFriend(env, meId, otherId)) return 'friend';
  const out = await env.DB.prepare("SELECT status FROM friend_requests WHERE from_id = ? AND to_id = ?").bind(meId, otherId).first();
  if (out && out.status === 'pending') return 'outgoing';
  const inc = await env.DB.prepare("SELECT status FROM friend_requests WHERE from_id = ? AND to_id = ?").bind(otherId, meId).first();
  if (inc && inc.status === 'pending') return 'incoming';
  return 'none';
}

function publicCard(u) {
  return {
    id: u.id,
    nickname: u.nickname || '',
    city: u.city || '',
    avatar: u.avatar_id ? `/api/u/${u.id}/img/${u.avatar_id}` : '',
  };
}

export async function sendRequest(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.target_id || '');
  const message = String(b.message || '').trim().slice(0, 140);
  if (!/^[a-f0-9]{32}$/.test(id)) return err('参数不对');
  if (id === me.id) return err('不能加自己为好友');
  if (!me.nickname) return err('先把自己的资料填好，别人才认得出你');
  if (!me.reviewed) return err('等你的资料审核通过后，才能加好友');

  const u = await env.DB.prepare("SELECT id, status, reviewed FROM users WHERE id = ? AND status = 'active' AND reviewed = 1").bind(id).first();
  if (!u) return err('找不到这个人', 404);
  if (await blocked(env, me.id, id)) return err('你们之间已经拉黑，不能加好友', 403);
  if (await isFriend(env, me.id, id)) return err('你们已经是好友了');
  if (hasBannedWord(message)) return err('留言里有站规禁止的内容');

  const sent = await env.DB.prepare('SELECT COUNT(*) n FROM friend_requests WHERE from_id = ? AND created_at > ?')
    .bind(me.id, now() - 86400).first('n');
  if ((sent || 0) >= DAILY_REQUESTS) return err('今天加的人够多了，明天再来', 429);

  const inc = await env.DB.prepare("SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'")
    .bind(id, me.id).first();
  if (inc) return err('对方已经向你发了好友申请，去「好友」页处理');

  const out = await env.DB.prepare('SELECT * FROM friend_requests WHERE from_id = ? AND to_id = ?').bind(me.id, id).first();
  if (out) {
    if (out.status === 'pending') return err('已经申请过了，等对方处理');
    if ((out.rejections || 0) >= MAX_REJECTIONS) return err('对方已经拒绝多次，不能再申请');
    await env.DB.prepare("UPDATE friend_requests SET status = 'pending', message = ?, created_at = ?, decided_at = NULL WHERE id = ?")
      .bind(message, now(), out.id).run();
  } else {
    await env.DB.prepare('INSERT INTO friend_requests (id, from_id, to_id, message, created_at) VALUES (?,?,?,?,?)')
      .bind(uid(), me.id, id, message, now()).run();
  }
  await audit(env, me.id, 'friend_request', id);
  return json({ ok: true });
}

export async function decideFriendRequest(req, env, me, id) {
  const b = await req.json().catch(() => ({}));
  const approve = b.approve === true;
  const r = await env.DB.prepare("SELECT * FROM friend_requests WHERE id = ? AND to_id = ? AND status = 'pending'").bind(id, me.id).first();
  if (!r) return err('申请不存在或已经处理过了', 404);

  if (!approve) {
    await env.DB.prepare("UPDATE friend_requests SET status = 'rejected', rejections = rejections + 1, decided_at = ? WHERE id = ?")
      .bind(now(), id).run();
    await audit(env, me.id, 'friend_reject', r.from_id);
    return json({ ok: true, status: 'rejected' });
  }

  const from = await env.DB.prepare('SELECT id, status, reviewed FROM users WHERE id = ?').bind(r.from_id).first();
  if (!from || from.status !== 'active' || !from.reviewed) return err('对方账号已不可用', 404);
  if (await blocked(env, me.id, r.from_id)) return err('你们之间已经拉黑，不能加好友', 403);

  const t = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE friend_requests SET status = 'accepted', decided_at = ? WHERE id = ?").bind(t, id),
    env.DB.prepare('INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) VALUES (?,?,?)').bind(me.id, r.from_id, t),
    env.DB.prepare('INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) VALUES (?,?,?)').bind(r.from_id, me.id, t),
  ]);
  await audit(env, me.id, 'friend_accept', r.from_id);
  return json({ ok: true, status: 'accepted' });
}

export async function listFriends(env, me) {
  const friends = await env.DB.prepare(`SELECT f.friend_id AS id, f.created_at AS since,
      u.nickname, u.city, u.avatar_id, u.panic
    FROM friendships f JOIN users u ON u.id = f.friend_id
    WHERE f.user_id = ? AND u.status = 'active'
    ORDER BY f.created_at DESC LIMIT 300`).bind(me.id).all();

  const incoming = await env.DB.prepare(`SELECT r.id AS req_id, r.message, r.created_at AS req_at,
      u.id, u.nickname, u.city, u.avatar_id
    FROM friend_requests r JOIN users u ON u.id = r.from_id
    WHERE r.to_id = ? AND r.status = 'pending' AND u.status = 'active'
    ORDER BY r.created_at DESC LIMIT 100`).bind(me.id).all();

  const outgoing = await env.DB.prepare(`SELECT r.id AS req_id, r.status, r.rejections, r.created_at AS req_at,
      u.id, u.nickname, u.city, u.avatar_id
    FROM friend_requests r JOIN users u ON u.id = r.to_id
    WHERE r.from_id = ? AND r.status IN ('pending','rejected') AND u.status = 'active'
    ORDER BY r.created_at DESC LIMIT 100`).bind(me.id).all();

  return json({
    friends: friends.results.map(f => ({ ...publicCard(f), since: f.since, offline: !!f.panic })),
    incoming: incoming.results.map(r => ({ req_id: r.req_id, message: r.message || '', created_at: r.req_at, ...publicCard(r) })),
    outgoing: outgoing.results.map(r => ({ req_id: r.req_id, status: r.status, created_at: r.req_at, ...publicCard(r) })),
  });
}

export async function removeFriend(env, me, id) {
  if (!/^[a-f0-9]{32}$/.test(id)) return err('参数不对');
  if (!(await isFriend(env, me.id, id))) return err('你们不是好友', 404);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM friendships WHERE user_id = ? AND friend_id = ?').bind(me.id, id),
    env.DB.prepare('DELETE FROM friendships WHERE user_id = ? AND friend_id = ?').bind(id, me.id),
  ]);
  await audit(env, me.id, 'friend_remove', id);
  return json({ ok: true });
}
