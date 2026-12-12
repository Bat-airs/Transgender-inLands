import { now, uid, json, err, audit, hasBannedWord } from './lib.js';
import { currentUser } from './auth.js';

// 工单：用户提交，管理员在后台回复、推进状态。
// 每张是一条消息流（ticket_messages），user_read_n 记用户看到第几条，用来算未读。
// 消息可带图，存 ticket_images，前端压缩后 base64 进 D1，最多 3 张。
export const TICKET_CATEGORIES = { feedback: '反馈', bug: '故障上报', appeal: '申诉', suggest: '建议', other: '其他' };
export const TICKET_STATUSES = { open: '待处理', working: '处理中', resolved: '已解决', closed: '已关闭' };
const STATUS_ORDER = ['open', 'working', 'resolved', 'closed'];
const PERM_BLOCK = -1;

// 工单黑名单：active = 现在不能发工单 / 回复；until 是到期秒（-1 永久）
export function ticketBlockInfo(me, t = now()) {
  const until = me && me.ticket_block_until;
  if (!until) return { active: false, until: 0, permanent: false, daysLeft: 0 };
  if (until === PERM_BLOCK) return { active: true, until: PERM_BLOCK, permanent: true, daysLeft: 0 };
  if (until > t) return { active: true, until, permanent: false, daysLeft: Math.ceil((until - t) / 86400) };
  return { active: false, until: 0, permanent: false, daysLeft: 0 };
}

const blockMsg = b => b.permanent
  ? '你的工单功能已被管理员关闭（永久）'
  : `你的工单功能已被管理员关闭，还有 ${b.daysLeft} 天`;

const DAILY_LIMIT = 5;     // 每人每天最多新建 5 张
const MAX_OPEN = 10;       // 同时进行中（open/working）最多 10 张
const TITLE_MAX = 60;
const BODY_MAX = 2000;
const MAX_IMAGES = 3;
const IMG_MAX = 500 * 1024;
const IMG_B64_MAX = 720000;

const pub = t => ({
  id: t.id, category: t.category, title: t.title, status: t.status,
  created_at: t.created_at, updated_at: t.updated_at,
  handled_by: t.handled_by, handled_at: t.handled_at,
});

function sniff(b) {
  const at = (i, ...sig) => sig.every((v, k) => b[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return '';
}

// 校验打包图片，和帖子一个口径：500KB、按字节嗅探真实格式
function parseImages(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_IMAGES) : [];
  const out = [];
  for (const item of list) {
    const type = String(item && item.type || '').toLowerCase();
    if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return { error: '配图只支持 png / jpg / webp / gif' };
    const data = String(item && item.data || '');
    if (!data) return { error: '图片内容为空' };
    if (data.length > IMG_B64_MAX) return { error: '单张图片太大了（500KB 以内）' };
    let bytes;
    try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { return { error: '图片数据坏了' }; }
    if (bytes.length > IMG_MAX) return { error: '单张图片太大了（500KB 以内）' };
    const real = sniff(bytes);
    if (!real) return { error: '这不是有效的图片' };
    out.push({ id: uid(), mime: real, size: bytes.length, b64: data });
  }
  return { list: out };
}

// 一次插入消息 + 它的配图
function msgStmts(env, id, authorType, authorId, body, images, t) {
  const msgId = uid();
  const stmts = [
    env.DB.prepare('INSERT INTO ticket_messages (id, ticket_id, author_type, author_id, body, created_at) VALUES (?,?,?,?,?,?)')
      .bind(msgId, id, authorType, authorId, body, t),
    ...images.map(im => env.DB.prepare('INSERT INTO ticket_images (id, ticket_id, message_id, user_id, mime, size, b64, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(im.id, id, msgId, authorId, im.mime, im.size, im.b64, t)),
  ];
  return stmts;
}

async function imagesByMessage(env, ticketId, urlPrefix) {
  const rows = await env.DB.prepare('SELECT id, message_id FROM ticket_images WHERE ticket_id = ? ORDER BY created_at, rowid')
    .bind(ticketId).all();
  const map = new Map();
  for (const im of rows.results) {
    if (!map.has(im.message_id)) map.set(im.message_id, []);
    map.get(im.message_id).push({ id: im.id, url: urlPrefix + im.id });
  }
  return map;
}

/* ---------------- 用户侧 ---------------- */

export async function createTicket(req, env, me) {
  const block = ticketBlockInfo(me);
  if (block.active) return err(blockMsg(block), 403);
  const b = await req.json().catch(() => ({}));
  if (!TICKET_CATEGORIES[b.category]) return err('选一个工单类别');
  const title = String(b.title || '').trim().slice(0, TITLE_MAX);
  const body = String(b.body || '').trim().slice(0, BODY_MAX);
  if (!title) return err('写个标题（60 字内）');
  if (!body) return err('把情况写清楚再提交（配图不能代替文字）');
  if (hasBannedWord(title + '\n' + body)) return err('内容里有站规禁止的词，换个说法再提交');
  const parsed = parseImages(b.images);
  if (parsed.error) return err(parsed.error, 400);

  const recent = (await env.DB.prepare('SELECT COUNT(*) n FROM tickets WHERE user_id = ? AND created_at > ?')
    .bind(me.id, now() - 86400).first('n')) || 0;
  if (recent >= DAILY_LIMIT) return err('今天提交的工单够多了，明天再来', 429);
  const open = (await env.DB.prepare("SELECT COUNT(*) n FROM tickets WHERE user_id = ? AND status IN ('open','working')")
    .bind(me.id).first('n')) || 0;
  if (open >= MAX_OPEN) return err('还有 ' + open + ' 张工单在进行中，先等处理完再说', 429);

  const id = uid(), t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO tickets (id, user_id, category, title, status, user_read_n, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(id, me.id, b.category, title, 'open', 0, t, t),
    ...msgStmts(env, id, 'user', me.id, body, parsed.list, t),
  ]);
  return json({ ok: true, id });
}

export async function myTickets(env, me) {
  // 未读 = 管理员发言数 - 用户已读条数；按条算，不受秒级时间戳影响
  const rows = await env.DB.prepare(`
    SELECT t.*, (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = t.id AND m.author_type = 'admin') admin_n
    FROM tickets t WHERE t.user_id = ? ORDER BY t.updated_at DESC, t.created_at DESC LIMIT 50`).bind(me.id).all();
  const items = rows.results.map(t => ({ ...pub(t), unread: Math.max(0, (t.admin_n || 0) - (t.user_read_n || 0)) }));
  return json({
    items,
    open: items.filter(t => t.status === 'open' || t.status === 'working').length,
    unread: items.reduce((n, t) => n + t.unread, 0),
    blocked: ticketBlockInfo(me),
    categories: TICKET_CATEGORIES,
    statuses: TICKET_STATUSES,
  });
}

// 导航角标用：所有工单里未读的管理员回复总数
export async function unreadTickets(env, me) {
  const row = await env.DB.prepare(`
    SELECT COALESCE(SUM(CASE WHEN n > user_read_n THEN n - user_read_n ELSE 0 END), 0) n FROM (
      SELECT t.user_read_n,
        (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = t.id AND m.author_type = 'admin') n
      FROM tickets t WHERE t.user_id = ?
    )`).bind(me.id).first();
  return json({ n: (row && row.n) || 0 });
}

export async function ticketDetail(env, me, id) {
  const t = await env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND user_id = ?').bind(id, me.id).first();
  if (!t) return err('工单不存在', 404);
  const msgs = await env.DB.prepare('SELECT id, author_type, body, created_at FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at, rowid LIMIT 200')
    .bind(id).all();
  const imgs = await imagesByMessage(env, id, '/api/tickets/img/');
  // 打开详情即算看过，把已读条数对齐到当前管理员回复数
  await env.DB.prepare(`UPDATE tickets SET user_read_n =
      (SELECT COUNT(*) FROM ticket_messages WHERE ticket_id = ? AND author_type = 'admin') WHERE id = ?`)
    .bind(id, id).run();
  return json({
    ticket: pub(t),
    messages: msgs.results.map(m => ({ ...m, images: imgs.get(m.id) || [] })),
    categories: TICKET_CATEGORIES,
    statuses: TICKET_STATUSES,
  });
}

export async function replyTicket(req, env, me, id) {
  const block = ticketBlockInfo(me);
  if (block.active) return err(blockMsg(block), 403);
  const t = await env.DB.prepare('SELECT id, status FROM tickets WHERE id = ? AND user_id = ?').bind(id, me.id).first();
  if (!t) return err('工单不存在', 404);
  if (t.status === 'closed') return err('工单已关闭，不能再回复；还有问题就新开一张');
  const b = await req.json().catch(() => ({}));
  const body = String(b.body || '').trim().slice(0, BODY_MAX);
  const parsed = parseImages(b.images);
  if (parsed.error) return err(parsed.error, 400);
  if (!body) return err('说点什么再发（配图不能代替文字）');
  if (hasBannedWord(body)) return err('内容里有站规禁止的词');
  const tNow = now();
  await env.DB.batch([
    ...msgStmts(env, id, 'user', me.id, body, parsed.list, tNow),
    env.DB.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').bind(tNow, id),
  ]);
  return json({ ok: true });
}

export async function closeTicket(env, me, id) {
  const t = await env.DB.prepare('SELECT id FROM tickets WHERE id = ? AND user_id = ?').bind(id, me.id).first();
  if (!t) return err('工单不存在', 404);
  await env.DB.prepare("UPDATE tickets SET status = 'closed', updated_at = ? WHERE id = ?").bind(now(), id).run();
  return json({ ok: true });
}

// 工单配图只有本人能看；管理员的走 /admin/api/ticket-img
export async function ticketImage(req, env, id) {
  const row = await env.DB.prepare(`SELECT ti.mime, ti.b64, t.user_id FROM ticket_images ti
      JOIN tickets t ON t.id = ti.ticket_id WHERE ti.id = ?`).bind(id).first();
  if (!row) return err('not found', 404);
  const me = await currentUser(req, env);
  if (!me || me.id !== row.user_id) return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, { headers: { 'content-type': row.mime, 'cache-control': 'private, max-age=3600' } });
}

/* ---------------- 管理员侧 ---------------- */

export async function openTicketCount(env) {
  return (await env.DB.prepare("SELECT COUNT(*) n FROM tickets WHERE status IN ('open','working')").first('n')) || 0;
}

export async function adminListTickets(env, url) {
  const status = (url.searchParams.get('status') || 'open').trim();
  const q = (url.searchParams.get('q') || '').trim();
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const per = 40;
  const where = [], args = [];
  if (STATUS_ORDER.includes(status)) { where.push('t.status = ?'); args.push(status); }
  if (q) {
    where.push('(t.title LIKE ? OR u.nickname LIKE ? OR u.email LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = await env.DB.prepare(`SELECT t.*, u.nickname, u.email, u.uid, u.ticket_block_until,
      (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = t.id AND m.author_type = 'admin') replies
    FROM tickets t LEFT JOIN users u ON u.id = t.user_id ${w}
    ORDER BY t.updated_at DESC LIMIT ? OFFSET ?`).bind(...args, per, (page - 1) * per).all();
  const total = (await env.DB.prepare(`SELECT COUNT(*) n FROM tickets t LEFT JOIN users u ON u.id = t.user_id ${w}`)
    .bind(...args).first('n')) || 0;
  const counts = {};
  for (const st of STATUS_ORDER) {
    counts[st] = (await env.DB.prepare('SELECT COUNT(*) n FROM tickets WHERE status = ?').bind(st).first('n')) || 0;
  }
  return json({
    total, page, pages: Math.max(1, Math.ceil(total / per)), counts, status, q,
    items: rows.results.map(t => ({
      ...pub(t), nickname: t.nickname, email: t.email, uid: t.uid, replies: t.replies || 0,
      blocked: ticketBlockInfo({ ticket_block_until: t.ticket_block_until }).active,
    })),
  });
}

export async function adminTicket(env, url) {
  const id = url.searchParams.get('id') || '';
  const t = await env.DB.prepare(`SELECT t.*, u.nickname, u.email, u.uid,
      u.ticket_block_until, u.ticket_blocked_by, u.ticket_blocked_at
    FROM tickets t LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ?`).bind(id).first();
  if (!t) return err('工单不存在', 404);
  const msgs = await env.DB.prepare('SELECT id, author_type, author_id, body, created_at FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at, rowid LIMIT 300')
    .bind(id).all();
  const imgs = await imagesByMessage(env, id, '/admin/api/ticket-img?id=');
  return json({
    ticket: {
      ...pub(t), nickname: t.nickname, email: t.email, uid: t.uid,
      block: ticketBlockInfo({ ticket_block_until: t.ticket_block_until }),
      blocked_by: t.ticket_blocked_by, blocked_at: t.ticket_blocked_at,
    },
    messages: msgs.results.map(m => ({ ...m, images: imgs.get(m.id) || [] })),
    statuses: TICKET_STATUSES,
    categories: TICKET_CATEGORIES,
  });
}

// 管理员拉黑 / 恢复某人的工单权限，按工单找到用户
export async function adminBlockTicket(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const t = await env.DB.prepare('SELECT user_id FROM tickets WHERE id = ?').bind(id).first();
  if (!t) return err('工单不存在', 404);

  if (b.action === 'unblock') {
    await env.DB.prepare('UPDATE users SET ticket_block_until = NULL, ticket_blocked_by = NULL, ticket_blocked_at = NULL WHERE id = ?')
      .bind(t.user_id).run();
    await audit(env, who, 'ticket_unblock', t.user_id);
    return json({ ok: true, until: null });
  }

  // days: 数字（1–365）或 'forever' / -1
  let until;
  if (b.days === 'forever' || Number(b.days) === -1) until = PERM_BLOCK;
  else {
    const d = Math.round(Number(b.days));
    const days = Number.isFinite(d) ? Math.min(365, Math.max(1, d)) : 7;
    until = now() + days * 86400;
  }
  await env.DB.prepare('UPDATE users SET ticket_block_until = ?, ticket_blocked_by = ?, ticket_blocked_at = ? WHERE id = ?')
    .bind(until, who, now(), t.user_id).run();
  await audit(env, who, 'ticket_block', t.user_id);
  return json({ ok: true, until });
}

export async function adminReplyTicket(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const t = await env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first();
  if (!t) return err('工单不存在', 404);
  const body = String(b.body || '').trim().slice(0, BODY_MAX);
  const parsed = parseImages(b.images);
  if (parsed.error) return err(parsed.error, 400);
  if (!body) return err('写点回复内容再发（配图不能代替文字）');

  // 管理员回话默认把 open 推到 working，也可以显式指定状态
  const status = STATUS_ORDER.includes(b.status) ? b.status : (t.status === 'open' ? 'working' : t.status);
  const tNow = now();
  await env.DB.batch([
    ...msgStmts(env, id, 'admin', who, body, parsed.list, tNow),
    env.DB.prepare('UPDATE tickets SET status = ?, updated_at = ?, handled_by = ?, handled_at = ? WHERE id = ?')
      .bind(status, tNow, who, tNow, id),
  ]);
  await audit(env, who, status !== t.status ? 'ticket_status' : 'ticket_reply', id);
  return json({ ok: true, status });
}

export async function adminTicketImage(env, url) {
  const id = url.searchParams.get('id') || '';
  const row = await env.DB.prepare('SELECT mime, b64 FROM ticket_images WHERE id = ?').bind(id).first();
  if (!row) return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, { headers: { 'content-type': row.mime, 'cache-control': 'private, no-store' } });
}
