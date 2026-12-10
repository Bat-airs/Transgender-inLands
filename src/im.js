// 站内私信：存 D1，文字留 30 天、图片 3 天、语音 7 天。
import { now, uid, json, err, hasBannedWord } from './lib.js';
import { isFriend } from './friends.js';

export const RETENTION = {
  text: 30 * 86400e3,
  image: 3 * 86400e3,
  voice: 7 * 86400e3,
};
const MAX_TEXT = 2000;
const MAX_IMG_B64 = 900 * 1024;      // 约 675KB 原图
const MAX_VOICE_B64 = 3 * 1024 * 1024;
const DAILY_MSGS = 300;
const DAILY_THREADS = 20;
const PURGE_EVERY = 10 * 60e3;

const pair = (a, b) => (a < b ? [a, b] : [b, a]);

async function threadFor(env, me, id) {
  return env.DB.prepare('SELECT * FROM im_threads WHERE id = ? AND (a_id = ? OR b_id = ?)').bind(id, me.id, me.id).first();
}
async function peerOf(env, t, me) {
  const pid = t.a_id === me.id ? t.b_id : t.a_id;
  return env.DB.prepare('SELECT id, nickname, city, avatar_id, status FROM users WHERE id = ?').bind(pid).first();
}
async function blocked(env, a, b) {
  return !!(await env.DB.prepare('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').bind(a, b, b, a).first());
}

// 过期清理：按类型删，最多 10 分钟一次，挂在读写请求上。
export async function purgeExpired(env) {
  try {
    const last = Number(await env.DB.prepare("SELECT v FROM site_config WHERE k = 'im_purge_at'").bind().first('v')) || 0;
    if (Date.now() - last < PURGE_EVERY) return;
    const t = Date.now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM im_messages WHERE kind = 'text' AND created_at < ?").bind(t - RETENTION.text),
      env.DB.prepare("DELETE FROM im_messages WHERE kind = 'image' AND created_at < ?").bind(t - RETENTION.image),
      env.DB.prepare("DELETE FROM im_messages WHERE kind = 'voice' AND created_at < ?").bind(t - RETENTION.voice),
      env.DB.prepare("INSERT INTO site_config (k, v, updated_at) VALUES ('im_purge_at', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at").bind(String(t), t),
    ]);
  } catch (e) {
    console.error('im purge failed', e);
  }
}

const msgOut = r => ({
  id: r.id, thread_id: r.thread_id, from_id: r.from_id, kind: r.kind,
  body: r.body, mime: r.mime, b64: r.b64 || '',
  dur_ms: r.dur_ms || 0, created_at: r.created_at, read_at: r.read_at,
});

export async function listThreads(env, me) {
  await purgeExpired(env);
  const rows = await env.DB.prepare(`
    SELECT t.id, t.last_at,
      u.id AS peer_id, u.nickname, u.city, u.avatar_id, u.status AS peer_status,
      (SELECT m.body FROM im_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_body,
      (SELECT m.kind FROM im_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_kind,
      (SELECT m.from_id FROM im_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_from,
      (SELECT m.created_at FROM im_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC LIMIT 1) AS last_msg_at,
      (SELECT COUNT(*) FROM im_messages m WHERE m.thread_id = t.id AND m.from_id != ? AND m.read_at IS NULL) AS unread
    FROM im_threads t
    JOIN users u ON u.id = CASE WHEN t.a_id = ? THEN t.b_id ELSE t.a_id END
    WHERE (t.a_id = ? OR t.b_id = ?)
    ORDER BY COALESCE(last_msg_at, t.created_at) DESC
    LIMIT 100`).bind(me.id, me.id, me.id, me.id).all();
  const peerIds = rows.results.map(r => r.peer_id);
  let friendSet = new Set();
  if (peerIds.length) {
    const ph = peerIds.map(() => '?').join(',');
    const fr = await env.DB.prepare(`SELECT friend_id FROM friendships WHERE user_id = ? AND friend_id IN (${ph})`).bind(me.id, ...peerIds).all();
    friendSet = new Set(fr.results.map(x => x.friend_id));
  }
  return json({
    threads: rows.results.map(r => ({
      id: r.id,
      unread: r.unread || 0,
      friend: friendSet.has(r.peer_id),
      last: r.last_msg_at ? { body: r.last_body, kind: r.last_kind, from_id: r.last_from, created_at: r.last_msg_at } : null,
      peer: {
        id: r.peer_id, nickname: r.nickname, city: r.city,
        avatar: r.avatar_id ? `/api/u/${r.peer_id}/img/${r.avatar_id}` : '',
        active: r.peer_status === 'active',
      },
    })),
    retention: { text_days: 30, image_days: 3, voice_days: 7 },
  });
}

export async function unreadSummary(env, me) {
  const n = await env.DB.prepare(`
    SELECT COUNT(*) AS n FROM im_messages m JOIN im_threads t ON t.id = m.thread_id
    WHERE (t.a_id = ? OR t.b_id = ?) AND m.from_id != ? AND m.read_at IS NULL`)
    .bind(me.id, me.id, me.id).first('n');
  return json({ unread: n || 0 });
}

export async function openThread(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const target = String(b.user_id || '');
  if (!target || target === me.id) return err('不能和自己私信');
  const u = await env.DB.prepare("SELECT id, nickname FROM users WHERE id = ? AND status = 'active' AND reviewed = 1").bind(target).first();
  if (!u) return err('找不到这个人', 404);
  if (await blocked(env, me.id, target)) return err('你们之间已经拉黑，不能私信', 403);
  if (!(await isFriend(env, me.id, target))) return err('私信只能是好友：先发个好友申请，对方同意就能聊了', 403);

  const [a, c] = pair(me.id, target);
  const old = await env.DB.prepare('SELECT id FROM im_threads WHERE a_id = ? AND b_id = ?').bind(a, c).first('id');
  if (old) return json({ thread_id: old });

  const made = await env.DB.prepare('SELECT COUNT(*) n FROM im_threads WHERE (a_id = ? OR b_id = ?) AND created_at > ?').bind(me.id, me.id, Date.now() - 86400e3).first('n');
  if ((made || 0) >= DAILY_THREADS) return err('今天新开的对话太多了，明天再来', 429);

  const id = uid();
  try {
    await env.DB.prepare('INSERT INTO im_threads (id, a_id, b_id, created_at, last_at) VALUES (?,?,?,?,?)')
      .bind(id, a, c, Date.now(), Date.now()).run();
    return json({ thread_id: id, created: true });
  } catch {
    const again = await env.DB.prepare('SELECT id FROM im_threads WHERE a_id = ? AND b_id = ?').bind(a, c).first('id');
    return json({ thread_id: again || id });
  }
}

export async function threadMessages(env, me, id, url) {
  await purgeExpired(env);
  const t = await threadFor(env, me, id);
  if (!t) return err('对话不存在', 404);
  const after = Number(url.searchParams.get('after') || 0);
  let rows;
  if (after) {
    rows = await env.DB.prepare('SELECT * FROM im_messages WHERE thread_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT 200').bind(id, after).all();
  } else {
    rows = await env.DB.prepare('SELECT * FROM (SELECT * FROM im_messages WHERE thread_id = ? ORDER BY created_at DESC LIMIT 200) ORDER BY created_at ASC').bind(id).all();
  }
  const peer = await peerOf(env, t, me);
  return json({
    thread_id: id,
    friend: peer ? await isFriend(env, me.id, peer.id) : false,
    messages: rows.results.map(msgOut),
    peer: peer ? {
      id: peer.id, nickname: peer.nickname, city: peer.city,
      avatar: peer.avatar_id ? `/api/u/${peer.id}/img/${peer.avatar_id}` : '',
      active: peer.status === 'active',
    } : null,
    retention: { text_days: 30, image_days: 3, voice_days: 7 },
  });
}

const badB64 = s => typeof s !== 'string' || !s || !/^[A-Za-z0-9+/=\r\n]+$/.test(s.slice(0, 200));

export async function sendMessage(req, env, me, id) {
  const t = await threadFor(env, me, id);
  if (!t) return err('对话不存在', 404);
  const peer = await peerOf(env, t, me);
  if (!peer) return err('对方账号已不可用', 404);
  if (await blocked(env, me.id, peer.id)) return err('你们之间已经拉黑，不能发消息', 403);
  if (!(await isFriend(env, me.id, peer.id))) return err('你们已经不是好友，不能继续发消息', 403);

  const b = await req.json().catch(() => ({}));
  const kind = b.kind === 'image' || b.kind === 'voice' ? b.kind : 'text';
  let body = '', mime = '', b64 = '', dur = 0;
  if (kind === 'text') {
    body = String(b.body || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_TEXT);
    if (!body) return err('消息不能是空的');
    if (hasBannedWord(body)) return err('消息里有站规禁止的内容');
  } else {
    b64 = String(b.b64 || '');
    if (badB64(b64)) return err('附件数据不对');
    if (kind === 'image') {
      if (!/^image\/(jpeg|png|webp)$/.test(String(b.mime || ''))) return err('只支持 jpg / png / webp 图片');
      if (b64.length > MAX_IMG_B64) return err('这张图太大了');
      mime = b.mime;
    } else {
      if (!/^audio\/(webm|ogg|mp4|mpeg)$/.test(String(b.mime || ''))) return err('语音格式不支持');
      if (b64.length > MAX_VOICE_B64) return err('这段语音太长了');
      mime = b.mime;
      dur = Math.max(0, Math.min(120000, Number(b.dur_ms) || 0));
    }
    body = String(b.body || '').trim().slice(0, 200);
    if (body && hasBannedWord(body)) return err('消息里有站规禁止的内容');
  }

  const sent = await env.DB.prepare('SELECT COUNT(*) n FROM im_messages WHERE from_id = ? AND created_at > ?').bind(me.id, Date.now() - 86400e3).first('n');
  if ((sent || 0) >= DAILY_MSGS) return err('今天发的消息够多了，歇一会儿', 429);

  const mid = uid(), ts = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO im_messages (id, thread_id, from_id, kind, body, mime, b64, dur_ms, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(mid, id, me.id, kind, body, mime, b64, dur, ts),
    env.DB.prepare('UPDATE im_threads SET last_at = ? WHERE id = ?').bind(ts, id),
  ]);
  return json({
    message: { id: mid, thread_id: id, from_id: me.id, kind, body, mime, b64, dur_ms: dur, created_at: ts, read_at: null },
  });
}

export async function markRead(env, me, id) {
  const t = await threadFor(env, me, id);
  if (!t) return err('对话不存在', 404);
  await env.DB.prepare('UPDATE im_messages SET read_at = ? WHERE thread_id = ? AND from_id != ? AND read_at IS NULL')
    .bind(Date.now(), id, me.id).run();
  return json({ ok: true });
}
