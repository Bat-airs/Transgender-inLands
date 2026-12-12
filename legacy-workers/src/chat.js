// 站内聊天：会话（dm / group）、成员、消息、群管理、权限、机器人、附件、表情包。
// 附件本体进 R2（键 chat/<upload_id>），D1 只存元数据；未读数按成员表里的已读水位算。
// 群权限照 QQ 的规矩做：群主 > 管理员 > 成员，单人禁言 + 全员禁言 + 开关（谁能拉人 / 谁能改资料）。
import { now, uid, json, err, hasBannedWord } from './lib.js';
import { isFriend } from './friends.js';
import { coinApply, coinBalance, groupCreateCost, COIN_ICON, COIN_NAME } from './coins.js';

const BOT_ID = '00000000000000000000000000000000';   // 机器人消息的 from_id 哨兵
const MUTE_ADMIN_MAX = 86400;       // 管理员最长禁言 24 小时（QQ 同款限制）
const MUTE_OWNER_MAX = 30 * 86400;  // 群主最长 30 天

const clampMute = (seconds, isOwner) => {
  const n = Math.trunc(Number(seconds) || 0);
  const max = isOwner ? MUTE_OWNER_MAX : MUTE_ADMIN_MAX;
  if (n <= 0) return 0;            // 0 = 解除
  return Math.min(n, max);
};

const MAX_TEXT = 4000;
const MAX_IMG = 4 * 1024 * 1024;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_VOICE = 5 * 1024 * 1024;
const MAX_MEMBERS = 200;
const DAILY_MSGS = 800;
const DAILY_UPLOADS = 40;
const DAILY_UPLOAD_BYTES = 60 * 1024 * 1024;
const RECALL_WINDOW = 2 * 60e3;       // 2 分钟内可撤回
const GRACE_MS = 3 * 86400e3;         // 群解散后保留 3 天，可看/导出/下载附件

// 解散后还在保留期内：能读、能导出，但不能发消息、不能拉人
const inGrace = (conv, nowMs = Date.now()) =>
  !!conv.dissolved && !conv.purged_at && nowMs < Number(conv.dissolved_at || 0) + GRACE_MS;

const IMG_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VOICE_MIME = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'];
const FILE_EXT = new Set([
  'txt', 'md', 'pdf', 'epub', 'zip', '7z', 'rar', 'doc', 'docx', 'xls', 'xlsx',
  'ppt', 'pptx', 'csv', 'json', 'log', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'mp3', 'wav', 'ogg', 'mp4',
]);

const cleanName = name => String(name || 'file')
  .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  .replace(/^\.+/, '').trim().slice(0, 100) || 'file';
const extOf = name => {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
};

const avatarUrl = (userId, avatarId) => (avatarId ? `/api/u/${userId}/img/${avatarId}` : '');

/* ---------------- 基础查询 ---------------- */

async function convRow(env, id) {
  return env.DB.prepare('SELECT * FROM conversations WHERE id = ?').bind(id).first();
}

async function memberRow(env, convId, userId) {
  return env.DB.prepare('SELECT * FROM chat_members WHERE conv_id = ? AND user_id = ?').bind(convId, userId).first();
}

// 必须是未退群成员；退群/不在群里的一律当作不存在
async function requireMember(env, convId, me) {
  const m = await memberRow(env, convId, me.id);
  if (!m || m.left_at) return null;
  return m;
}

async function membersOf(env, convId) {
  const rows = await env.DB.prepare(`
    SELECT m.*, u.nickname, u.avatar_id, u.status AS user_status, u.uid AS user_uid
    FROM chat_members m JOIN users u ON u.id = m.user_id
    WHERE m.conv_id = ? AND m.left_at IS NULL
    ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.joined_at`).bind(convId).all();
  return rows.results;
}

async function peerOfDm(env, conv, me) {
  const other = await env.DB.prepare(`
    SELECT u.id, u.nickname, u.city, u.avatar_id, u.status, u.uid
    FROM chat_members m JOIN users u ON u.id = m.user_id
    WHERE m.conv_id = ? AND m.user_id != ? AND m.left_at IS NULL LIMIT 1`).bind(conv.id, me.id).first();
  return other || null;
}

async function blocked(env, a, b) {
  return !!(await env.DB.prepare(
    'SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)'
  ).bind(a, b, b, a).first());
}

const mentionIds = raw => {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map(String).filter(v => /^[a-f0-9]{32}$/.test(v)))].slice(0, 30);
};

/* ---------------- 权限：一处判定，前后端共用同一套语义 ---------------- */

// 群权限矩阵。前端只拿这份结果决定按钮显隐，后端每个写操作都重新算一遍，
// 所以伪造请求也没用；dm 不走这里（只有好友能发）。
export function permsOf(conv, member, nowMs = Date.now()) {
  const isOwner = member.role === 'owner';
  const isAdmin = isOwner || member.role === 'admin';
  const mutedUntil = Number(member.muted_until) || 0;
  const silenced = mutedUntil > nowMs;
  const allMuted = !!conv.mute_all && !isAdmin;
  return {
    role: member.role,
    is_owner: isOwner,
    is_admin: isAdmin,
    // 说话
    can_send: !silenced && !allMuted,
    muted_until: silenced ? mutedUntil : 0,
    mute_all: !!conv.mute_all,
    // 拉人 / 改群资料：群主永远可以，开关只约束管理员和成员
    can_invite: isAdmin || conv.invite_mode === 'all',
    can_edit_info: isAdmin || conv.edit_mode === 'all',
    // 管理动作
    can_kick: isAdmin,
    can_mute: isAdmin,
    can_set_admin: isOwner,
    can_transfer: isOwner,
    can_dissolve: isOwner,
    can_edit_perms: isOwner,
    // 给自己看的上下文
    mute_limit: isOwner ? MUTE_OWNER_MAX : MUTE_ADMIN_MAX,
    ranked: (() => {
      const hasBot = !!conv.bot_enabled;
      return hasBot ? '群主、管理员、成员，外加一只机器人' : '群主、管理员、成员';
    })(),
  };
}

// 机器人能不能被当前成员点用：被禁言/全员禁言时也不许用，免得绕过禁言
const botAllowed = (conv, member, nowMs = Date.now()) => {
  if (!conv.bot_enabled) return false;
  return permsOf(conv, member, nowMs).can_send;
};

/* ---------------- 会话列表 ---------------- */

// 请求时顺手清理过期群（每进程 10 分钟最多一次），不依赖 cron 也迟早会清
let lastSweep = 0;
async function sweepPurged(env) {
  const t = Date.now();
  if (t - lastSweep < 600e3) return;
  lastSweep = t;
  try { await purgeExpiredGroups(env); } catch (e) { console.error('purgeExpiredGroups', e); }
}

export async function listConversations(env, me) {
  await sweepPurged(env);
  const rows = await env.DB.prepare(`
    SELECT c.*, m.role, m.nick AS my_nick, m.muted, m.pinned, m.last_read_at, m.left_at,
      (SELECT COUNT(*) FROM chat_messages x
        WHERE x.conv_id = c.id AND x.from_id != ? AND x.created_at > m.last_read_at) AS unread
    FROM conversations c
    JOIN chat_members m ON m.conv_id = c.id AND m.user_id = ?
    WHERE m.left_at IS NULL AND c.purged_at = 0 AND (c.dissolved = 0 OR c.dissolved_at > ?)
    ORDER BY m.pinned DESC, c.last_at DESC
    LIMIT 200`).bind(me.id, me.id, Date.now() - GRACE_MS).all();

  const list = rows.results;
  const dmIds = list.filter(c => c.kind === 'dm').map(c => c.id);
  const peers = new Map();
  if (dmIds.length) {
    const ph = dmIds.map(() => '?').join(',');
    const pr = await env.DB.prepare(`
      SELECT cm.conv_id, u.id, u.nickname, u.city, u.avatar_id, u.status, u.uid
      FROM chat_members cm JOIN users u ON u.id = cm.user_id
      WHERE cm.conv_id IN (${ph}) AND cm.user_id != ? AND cm.left_at IS NULL`).bind(...dmIds, me.id).all();
    for (const p of pr.results) peers.set(p.conv_id, p);
  }

  const groupIds = list.filter(c => c.kind === 'group').map(c => c.id);
  const counts = new Map();
  if (groupIds.length) {
    const ph = groupIds.map(() => '?').join(',');
    const cr = await env.DB.prepare(`
      SELECT conv_id, COUNT(*) AS n FROM chat_members
      WHERE conv_id IN (${ph}) AND left_at IS NULL GROUP BY conv_id`).bind(...groupIds).all();
    for (const c of cr.results) counts.set(c.conv_id, c.n);
  }

  const out = [];
  for (const c of list) {
    if (c.kind === 'dm') {
      const p = peers.get(c.id);
      if (!p) continue;                       // 对方已注销：不展示
      out.push({
        id: c.id, kind: 'dm', title: p.nickname || '对话',
        peer: {
          id: p.id, nickname: p.nickname, city: p.city, uid: p.uid,
          avatar: avatarUrl(p.id, p.avatar_id), active: p.status === 'active',
        },
        last_text: c.last_text, last_at: c.last_at, unread: c.unread || 0,
        muted: !!c.muted, pinned: !!c.pinned, role: c.role,
        friend: await isFriend(env, me.id, p.id),
      });
    } else {
      out.push({
        id: c.id, kind: 'group', title: c.title || '未命名群', notice: c.notice,
        member_count: counts.get(c.id) || 0,
        last_text: c.last_text, last_at: c.last_at,
        unread: c.unread || 0, muted: !!c.muted, pinned: !!c.pinned, role: c.role,
        dissolved: !!c.dissolved,
        grace_until: c.dissolved ? Number(c.dissolved_at) + GRACE_MS : 0,
        bot_enabled: !!c.bot_enabled, bot_nick: c.bot_nick || '群岛助手',
      });
    }
  }
  return json({ conversations: out });
}

export async function unreadTotal(env, me) {
  const r = await env.DB.prepare(`
    SELECT COUNT(*) AS n FROM chat_messages x
    JOIN conversations c ON c.id = x.conv_id
    JOIN chat_members m ON m.conv_id = c.id AND m.user_id = ?
    WHERE m.left_at IS NULL AND c.dissolved = 0 AND c.purged_at = 0 AND m.muted = 0
      AND x.from_id != ? AND x.created_at > m.last_read_at`).bind(me.id, me.id).first();
  return json({ unread: r ? r.n : 0 });
}

/* ---------------- 打开 / 创建会话 ---------------- */

export async function openDm(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const target = String(b.user_id || '');
  if (!target || target === me.id) return err('不能和自己私信');
  const u = await env.DB.prepare("SELECT id, nickname FROM users WHERE id = ? AND status = 'active' AND reviewed = 1").bind(target).first();
  if (!u) return err('找不到这个人', 404);
  if (await blocked(env, me.id, target)) return err('你们之间已经拉黑，不能私信', 403);
  if (!(await isFriend(env, me.id, target))) return err('私信只能是好友：先发好友申请，对方同意后就能聊了', 403);

  // 会话 id 必须是 32 位 hex（路由正则如此），所以 dm 不能拿 id 当幂等键，
  // 改为「查两人是否已有 dm 会话」——用 kind + 恰好这两名成员来判定。
  const [a, c] = me.id < target ? [me.id, target] : [target, me.id];
  const old = await env.DB.prepare(`
    SELECT c.id FROM conversations c
    WHERE c.kind = 'dm' AND c.dissolved = 0
      AND (SELECT COUNT(*) FROM chat_members m WHERE m.conv_id = c.id) = 2
      AND EXISTS (SELECT 1 FROM chat_members m WHERE m.conv_id = c.id AND m.user_id = ?)
      AND EXISTS (SELECT 1 FROM chat_members m WHERE m.conv_id = c.id AND m.user_id = ?)
    LIMIT 1`).bind(a, c).first();
  if (old) {
    await env.DB.prepare(`INSERT INTO chat_members (conv_id, user_id, role, joined_at, last_read_at, left_at)
      VALUES (?,?, 'member', ?, 0, NULL) ON CONFLICT(conv_id, user_id) DO UPDATE SET left_at = NULL`)
      .bind(old.id, me.id, Date.now()).run();
    return json({ conversation_id: old.id });
  }

  const id = uid(), t = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO conversations (id, kind, title, notice, owner_id, created_by, created_at, last_at, last_text, dissolved)
      VALUES (?, 'dm', '', '', '', ?, ?, ?, '', 0)`).bind(id, me.id, t, t),
    env.DB.prepare(`INSERT INTO chat_members (conv_id, user_id, role, joined_at) VALUES (?,?,'member',?)`).bind(id, a, t),
    env.DB.prepare(`INSERT INTO chat_members (conv_id, user_id, role, joined_at) VALUES (?,?,'member',?)`).bind(id, c, t),
  ]);
  return json({ conversation_id: id, created: true });
}

// 建群：自己当群主，初始成员从好友里挑；收费 GROUP_CREATE_COST 个鱼板币。
// 先校验再扣钱，扣完再建；建群失败要把钱退回去，别让人白花。
export async function createGroup(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const title = String(b.title || '').trim().slice(0, 40) || '新群聊';
  const notice = String(b.notice || '').trim().slice(0, 500);
  const raw = Array.isArray(b.members) ? [...new Set(b.members.map(String))] : [];
  const others = raw.filter(id => id !== me.id && /^[a-f0-9]{32}$/.test(id)).slice(0, MAX_MEMBERS - 1);
  for (const id of others) {
    if (!(await isFriend(env, me.id, id))) return err('只能拉好友进群', 403);
    if (await blocked(env, me.id, id)) return err('你和其中一位已互相拉黑，不能拉进同一个群', 403);
  }

  // 收费：费用由后台站点设置定（group_create_cost，0 = 免费）。余额不足直接拒，别建完再扣。
  const cost = await groupCreateCost(env);
  if (cost > 0) {
    const left = await coinApply(env, me.id, -cost, 'create_group', '');
    if (left === null) {
      const bal = await coinBalance(env, me.id);
      return err(`建群要 ${cost} ${COIN_ICON}${COIN_NAME}，你现在只有 ${bal} 个。签到一天攒 1 个，或者先让朋友建。`, 402);
    }
  }

  const id = uid(), t = Date.now();
  const stmts = [
    env.DB.prepare(`INSERT INTO conversations (id, kind, title, notice, owner_id, created_by, created_at, last_at, last_text, dissolved)
      VALUES (?, 'group', ?, ?, ?, ?, ?, ?, '', 0)`).bind(id, title, notice, me.id, me.id, t, t),
    env.DB.prepare(`INSERT INTO chat_members (conv_id, user_id, role, joined_at) VALUES (?,?,'owner',?)`).bind(id, me.id, t),
    ...others.map(uid2 => env.DB.prepare(`INSERT INTO chat_members (conv_id, user_id, role, joined_at) VALUES (?,?,'member',?)`).bind(id, uid2, t)),
  ];
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    if (cost > 0) await coinApply(env, me.id, cost, 'refund', 'create_group');
    throw e;
  }
  const coins = await coinBalance(env, me.id);
  return json({ conversation_id: id, created: true, members: others.length + 1, cost, coins });
}

/* ---------------- 会话详情 / 消息 ---------------- */

async function convPayload(env, conv, me, member) {
  const base = {
    id: conv.id, kind: conv.kind, title: conv.title, notice: conv.notice,
    owner_id: conv.owner_id, role: member.role, my_nick: member.nick,
    muted: !!member.muted, pinned: !!member.pinned, created_at: conv.created_at,
    last_at: conv.last_at,
    bot_enabled: !!conv.bot_enabled, bot_nick: conv.bot_nick || '群岛助手',
    mute_all: !!conv.mute_all, invite_mode: conv.invite_mode || 'admin',
    edit_mode: conv.edit_mode || 'admin', max_admins: Number(conv.max_admins) || 5,
  };
  if (conv.kind === 'dm') {
    const p = await peerOfDm(env, conv, me);
    if (!p) return null;
    return {
      ...base,
      title: p.nickname || '对话',
      peer: {
        id: p.id, nickname: p.nickname, city: p.city, uid: p.uid,
        avatar: avatarUrl(p.id, p.avatar_id), active: p.status === 'active',
        friend: await isFriend(env, me.id, p.id),
      },
    };
  }
  const members = await membersOf(env, conv.id);
  const perms = permsOf(conv, member);
  return {
    ...base,
    perms,
    members: members.map(m => ({
      id: m.user_id, nickname: m.nickname, nick: m.nick,
      avatar: avatarUrl(m.user_id, m.avatar_id), role: m.role,
      active: m.user_status === 'active', joined_at: m.joined_at,
      muted_until: Number(m.muted_until) || 0,
    })),
    member_count: members.length,
  };
}

export async function conversationDetail(env, me, id) {
  const conv = await convRow(env, id);
  if (!conv) return err('会话不存在', 404);
  const grace = inGrace(conv);
  if (conv.dissolved && !grace) return err('群已解散，记录也过期清理了', 404);
  if (conv.purged_at) return err('群已解散，记录也过期清理了', 404);
  const m = await requireMember(env, id, me);
  if (!m) return err('你不在这个会话里', 403);
  const payload = await convPayload(env, conv, me, m);
  if (!payload) return err('会话已不可用', 404);
  return json(grace ? { ...payload, grace_until: Number(conv.dissolved_at) + GRACE_MS } : payload);
}

const msgOut = r => ({
  id: r.id, conv_id: r.conv_id, from_id: r.from_id, kind: r.kind, body: r.body,
  bot: !!r.bot, bot_nick: r.bot ? r.bot_nick || '' : '',
  reply_to: r.reply_to, mentions: r.mentions ? JSON.parse(r.mentions) : [],
  att: r.att_id ? {
    id: r.att_id, name: r.att_name, mime: r.att_mime, size: r.att_size,
    url: `/api/chat/att/${r.att_id}`,
  } : null,
  dur_ms: r.dur_ms || 0, created_at: r.created_at, recalled_at: r.recalled_at,
  reply: r.reply_id ? {
    id: r.reply_id, from_id: r.reply_from, body: r.reply_body, kind: r.reply_kind,
  } : null,
});

export async function messages(req, env, me, id, url) {
  const conv = await convRow(env, id);
  if (!conv) return err('会话不存在', 404);
  const grace = inGrace(conv);
  if ((conv.dissolved && !grace) || conv.purged_at) return err('群已解散，记录也过期清理了', 404);
  const m = await requireMember(env, id, me);
  if (!m) return err('你不在这个会话里', 403);

  const before = Number(url.searchParams.get('before') || 0);
  const after = Number(url.searchParams.get('after') || 0);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));

  let rows;
  const base = `
    SELECT x.*, r.id AS reply_id, r.from_id AS reply_from, r.body AS reply_body, r.kind AS reply_kind
    FROM chat_messages x LEFT JOIN chat_messages r ON r.id = x.reply_to AND x.reply_to != ''
    WHERE x.conv_id = ?`;
  if (after) {
    rows = await env.DB.prepare(`${base} AND x.created_at > ? ORDER BY x.created_at ASC LIMIT ?`).bind(id, after, limit).all();
  } else if (before) {
    rows = await env.DB.prepare(`${base} AND x.created_at < ? ORDER BY x.created_at DESC LIMIT ?`).bind(id, before, limit).all();
    rows = { results: rows.results.reverse() };
  } else {
    rows = await env.DB.prepare(`${base} ORDER BY x.created_at DESC LIMIT ?`).bind(id, limit).all();
    rows = { results: rows.results.reverse() };
  }

  const payload = await convPayload(env, conv, me, m);
  if (!payload) return err('会话已不可用', 404);
  const canSend = conv.kind === 'dm' || (payload.perms ? payload.perms.can_send : true);
  return json({
    conversation: grace ? { ...payload, grace_until: Number(conv.dissolved_at) + GRACE_MS } : payload,
    messages: rows.results.map(msgOut), has_more: rows.results.length === limit,
    readonly: grace || !canSend,
  });
}

/* ---------------- 发消息 ---------------- */

export async function sendMessage(req, env, me, id) {
  const conv = await convRow(env, id);
  if (!conv) return err('会话不存在', 404);
  if (conv.dissolved && !inGrace(conv)) return err('群已解散，记录也过期清理了', 404);
  if (conv.dissolved) return err('这个群已经解散了，不能再发言', 403);
  const member = await requireMember(env, id, me);
  if (!member) return err('你不在这个会话里', 403);
  const b = await req.json().catch(() => ({}));

  // 斜杠命令交给机器人：先于「禁言检查」以外的所有校验，但必须自己也能发言，
  // 否则禁言的人靠机器人@全体就能刷屏了。
  if (conv.kind === 'group' && conv.bot_enabled && typeof b.body === 'string' && b.body.trim().startsWith('/')) {
    if (botAllowed(conv, member)) {
      const all = await membersOf(env, conv.id);
      const r = await runBotCommand(env, conv, member, all, b.body);
      if (r) {
        const sent = await botSay(env, id, conv.bot_nick || '群岛助手', r.text);
        await env.DB.prepare('UPDATE chat_members SET last_read_at = ? WHERE conv_id = ? AND user_id = ?')
          .bind(sent.at, id, me.id).run();
        return json({ message: msgOut({
          id: sent.id, conv_id: id, from_id: BOT_ID, kind: 'text', body: r.text,
          reply_to: '', mentions: '', att_id: '', bot: 1, created_at: sent.at, recalled_at: null,
        }) });
      }
    }
  }

  if (conv.kind === 'dm') {
    const peer = await peerOfDm(env, conv, me);
    if (!peer) return err('对方账号已不可用', 404);
    if (await blocked(env, me.id, peer.id)) return err('你们之间已经拉黑，不能发消息', 403);
    if (!(await isFriend(env, me.id, peer.id))) return err('你们已经不是好友，不能继续发消息', 403);
  }

  const kind = ['text', 'image', 'file', 'voice'].includes(b.kind) ? b.kind : 'text';
  const body = String(b.body || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_TEXT);
  const replyTo = /^[a-f0-9]{32}$/.test(String(b.reply_to || '')) ? String(b.reply_to) : '';
  const mentions = conv.kind === 'group' ? mentionIds(b.mentions) : [];

  // 群权限：单人禁言 / 全员禁言都要拦住，任何输入方式（含附件）一视同仁
  if (conv.kind === 'group') {
    const p = permsOf(conv, member);
    if (!p.can_send) {
      if (p.mute_all) return err('全员禁言中，只有群主和管理员能发言', 403);
      const left = Math.max(1, Math.ceil((p.muted_until - Date.now()) / 60000));
      return err(`你还在禁言中，还有 ${left} 分钟`, 403);
    }
  }

  if (kind === 'text' && !body) return err('消息不能是空的');
  if (body && hasBannedWord(body)) return err('消息里有站规禁止的内容');

  const sent = await env.DB.prepare('SELECT COUNT(*) n FROM chat_messages WHERE from_id = ? AND created_at > ?')
    .bind(me.id, Date.now() - 86400e3).first('n');
  if ((sent || 0) >= DAILY_MSGS) return err('今天发的消息够多了，歇一会儿', 429);

  // 附件：先走 /api/chat/upload 拿 att_id，这里只做绑定与归属校验
  let att = null;
  if (kind !== 'text') {
    const attId = String(b.att_id || '');
    if (!/^[a-f0-9]{32}$/.test(attId)) return err('附件无效，请重新上传');
    att = await env.DB.prepare('SELECT * FROM chat_uploads WHERE id = ? AND user_id = ?').bind(attId, me.id).first();
    if (!att) return err('附件无效，请重新上传');
    if (att.conv_id && att.conv_id !== id) return err('这个附件属于别的会话', 403);
    if (kind === 'image' && !IMG_MIME.includes(att.mime)) return err('图片格式不支持');
    if (kind === 'voice' && !VOICE_MIME.includes(att.mime)) return err('语音格式不支持');
  }

  if (replyTo) {
    const r = await env.DB.prepare('SELECT id FROM chat_messages WHERE id = ? AND conv_id = ?').bind(replyTo, id).first();
    if (!r) return err('引用的消息不见了');
  }

  const mid = uid(), ts = Date.now();
  const preview = kind === 'text' ? body.slice(0, 80)
    : kind === 'image' ? '[图片]'
    : kind === 'voice' ? '[语音]'
    : '[文件] ' + cleanName(att ? att.name : '');

  const stmts = [
    env.DB.prepare(`INSERT INTO chat_messages (id, conv_id, from_id, kind, body, reply_to, mentions,
      att_id, att_name, att_mime, att_size, dur_ms, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
      mid, id, me.id, kind, body, replyTo, JSON.stringify(mentions),
      att ? att.id : '', att ? att.name : '', att ? att.mime : '', att ? att.size : 0,
      Math.max(0, Math.min(300000, Number(b.dur_ms) || 0)), ts),
    env.DB.prepare('UPDATE conversations SET last_at = ?, last_text = ? WHERE id = ?').bind(ts, preview, id),
    env.DB.prepare('UPDATE chat_members SET last_read_at = ? WHERE conv_id = ? AND user_id = ?').bind(ts, id, me.id),
  ];
  if (att) stmts.push(env.DB.prepare('UPDATE chat_uploads SET conv_id = ? WHERE id = ?').bind(id, att.id));
  await env.DB.batch(stmts);

  return json({
    message: {
      id: mid, conv_id: id, from_id: me.id, kind, body, bot: false,
      reply_to: replyTo, mentions, att: att ? {
        id: att.id, name: att.name, mime: att.mime, size: att.size, url: `/api/chat/att/${att.id}`,
      } : null,
      dur_ms: Math.max(0, Math.min(300000, Number(b.dur_ms) || 0)),
      created_at: ts, recalled_at: null,
    },
  });
}

/* ---------------- 已读 / 撤回 / 表情回应 ---------------- */

export async function markRead(env, me, id) {
  const m = await requireMember(env, id, me);
  if (!m) return err('会话不存在', 404);
  const last = await env.DB.prepare('SELECT MAX(created_at) AS t FROM chat_messages WHERE conv_id = ?').bind(id).first('t');
  await env.DB.prepare('UPDATE chat_members SET last_read_at = ? WHERE conv_id = ? AND user_id = ?')
    .bind(last || Date.now(), id, me.id).run();
  return json({ ok: true });
}

export async function recallMessage(env, me, convId, mid) {
  const m = await requireMember(env, convId, me);
  if (!m) return err('会话不存在', 404);
  const msg = await env.DB.prepare('SELECT * FROM chat_messages WHERE id = ? AND conv_id = ?').bind(mid, convId).first();
  if (!msg) return err('消息不存在', 404);
  if (msg.from_id !== me.id && m.role === 'member') return err('只能撤回自己的消息', 403);
  if (msg.from_id === me.id && Date.now() - msg.created_at > RECALL_WINDOW) return err('超过 2 分钟，撤不回来了', 400);
  if (msg.recalled_at) return json({ ok: true, already: true });

  await env.DB.batch([
    env.DB.prepare("UPDATE chat_messages SET body = '', recalled_at = ?, att_id = '', att_name = '' WHERE id = ?").bind(Date.now(), mid),
    env.DB.prepare('UPDATE conversations SET last_text = ? WHERE id = ?').bind('[消息已撤回]', convId),
  ]);
  return json({ ok: true });
}

/* ---------------- 群管理 ---------------- */

async function requireGroupAdmin(env, convId, me) {
  const conv = await convRow(env, convId);
  if (!conv || conv.kind !== 'group' || conv.dissolved) return { error: err('群聊不存在', 404) };
  const m = await requireMember(env, convId, me);
  if (!m) return { error: err('你不在这个群里', 403) };
  if (m.role !== 'owner' && m.role !== 'admin') return { error: err('只有群主和管理员能做这个', 403) };
  return { conv, member: m };
}

// 改群名 / 公告：受 edit_mode 约束（'all' 时普通成员也能改）
export async function updateGroup(req, env, me, id) {
  const conv = await convRow(env, id);
  if (!conv || conv.kind !== 'group' || conv.dissolved) return err('群聊不存在', 404);
  const member = await requireMember(env, id, me);
  if (!member) return err('你不在这个群里', 403);
  const perms = permsOf(conv, member);
  const b = await req.json().catch(() => ({}));
  const wantsInfo = typeof b.title === 'string' || typeof b.notice === 'string';
  if (wantsInfo && !perms.can_edit_info) return err('群主关掉了「成员可改群资料」', 403);
  const sets = [], binds = [];
  if (typeof b.title === 'string') {
    const t = b.title.trim().slice(0, 40);
    if (!t) return err('群名不能为空');
    sets.push('title = ?'); binds.push(t);
  }
  if (typeof b.notice === 'string') {
    const n = b.notice.trim().slice(0, 500);
    sets.push('notice = ?'); binds.push(n);
  }
  if (typeof b.muted === 'boolean') {
    await env.DB.prepare('UPDATE chat_members SET muted = ? WHERE conv_id = ? AND user_id = ?')
      .bind(b.muted ? 1 : 0, id, me.id).run();
  }
  if (typeof b.pinned === 'boolean') {
    await env.DB.prepare('UPDATE chat_members SET pinned = ? WHERE conv_id = ? AND user_id = ?')
      .bind(b.pinned ? 1 : 0, id, me.id).run();
  }
  if (sets.length) {
    binds.push(id);
    await env.DB.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
  }
  return json({ ok: true, conv: { id, title: conv.title, notice: conv.notice, my_role: member.role } });
}

export async function addMembers(req, env, me, id) {
  const conv = await convRow(env, id);
  if (!conv || conv.kind !== 'group' || conv.dissolved) return err('群聊不存在', 404);
  const member = await requireMember(env, id, me);
  if (!member) return err('你不在这个群里', 403);
  const p = permsOf(conv, member);
  if (!p.can_invite) return err('群主关掉了「成员可邀请好友」', 403);
  // 管理员不能拉进比「自己不比对方高」之外的限制：成员/管理员都可以拉普通人
  const b = await req.json().catch(() => ({}));
  const ids = Array.isArray(b.members) ? [...new Set(b.members.map(String))] : [];
  if (!ids.length) return err('没选要拉的人');
  const cur = (await membersOf(env, id)).length;
  if (cur + ids.length > MAX_MEMBERS) return err(`群成员上限 ${MAX_MEMBERS} 人`);
  const added = [];
  const t = Date.now();
  for (const uid2 of ids) {
    if (!/^[a-f0-9]{32}$/.test(uid2) || uid2 === me.id) continue;
    const u = await env.DB.prepare("SELECT id, nickname FROM users WHERE id = ? AND status = 'active'").bind(uid2).first();
    if (!u) continue;
    if (await blocked(env, me.id, uid2)) continue;
    await env.DB.prepare(`INSERT INTO chat_members (conv_id, user_id, role, joined_at) VALUES (?,?,'member',?)
      ON CONFLICT(conv_id, user_id) DO UPDATE SET left_at = NULL`).bind(id, uid2, t).run();
    added.push(uid2);
    // 入群欢迎：来这里的人多半刚在站外受了委屈，一句人话比一条系统提示强
    if (conv.bot_enabled) {
      await botSay(env, id, conv.bot_nick || '群岛助手', welcomeText(u.nickname), t + 1);
    }
  }
  return json({ ok: true, added });
}

export async function removeMember(req, env, me, id) {
  const { error, conv, member } = await requireGroupAdmin(env, id, me);
  if (error) return error;
  const b = await req.json().catch(() => ({}));
  const target = String(b.user_id || '');
  if (!target) return err('没指定要移出的人');
  if (target === me.id) return err('要退群请用「退出群聊」');
  const tm = await memberRow(env, id, target);
  if (!tm || tm.left_at) return err('这个人不在群里', 404);
  if (tm.role === 'owner') return err('不能移除群主');
  // QQ 的规矩：管理员不能踢管理员，只有群主可以
  if (tm.role === 'admin' && member.role !== 'owner') return err('管理员不能移除其他管理员', 403);
  await env.DB.prepare('UPDATE chat_members SET left_at = ?, muted_until = 0 WHERE conv_id = ? AND user_id = ?')
    .bind(Date.now(), id, target).run();
  return json({ ok: true });
}

export async function leaveGroup(env, me, id) {
  const conv = await convRow(env, id);
  if (!conv || conv.kind !== 'group' || conv.dissolved) return err('群聊不存在', 404);
  const m = await requireMember(env, id, me);
  if (!m) return err('你不在这个群里', 403);
  if (m.role === 'owner') return err('群主不能直接退群：先转让群主，或直接解散');
  await env.DB.prepare('UPDATE chat_members SET left_at = ? WHERE conv_id = ? AND user_id = ?')
    .bind(Date.now(), id, me.id).run();
  return json({ ok: true });
}

export async function dissolveGroup(env, me, id) {
  const conv = await convRow(env, id);
  if (!conv || conv.kind !== 'group' || (conv.dissolved && !inGrace(conv))) return err('群聊不存在', 404);
  if (conv.owner_id !== me.id) return err('只有群主能解散群', 403);
  if (conv.dissolved) return json({ ok: true, already: true, grace_until: Number(conv.dissolved_at) + GRACE_MS });
  const t = Date.now();
  await env.DB.prepare('UPDATE conversations SET dissolved = 1, dissolved_at = ? WHERE id = ?').bind(t, id).run();
  return json({ ok: true, grace_until: t + GRACE_MS, grace_days: 3 });
}

/* ---------------- 解散后的保留期：导出记录 / 下载全部文件 / 到期清理 ---------------- */

// 导出成纯文本：QQ 群里「导出聊天记录」那件事，这里给一个能直接打开的 .txt
export async function exportConversation(env, me, id) {
  const conv = await convRow(env, id);
  if (!conv) return err('会话不存在', 404);
  if (conv.dissolved && !inGrace(conv)) return err('群已解散，导出口也关了', 404);
  if (conv.purged_at) return err('群已解散，记录也过期清理了', 404);
  const m = await requireMember(env, id, me);
  if (!m) return err('你不在这个会话里', 403);

  const rows = await env.DB.prepare(`
    SELECT x.*, u.nickname FROM chat_messages x LEFT JOIN users u ON u.id = x.from_id
    WHERE x.conv_id = ? ORDER BY x.created_at ASC`).bind(id).all();

  const lines = [];
  const title = conv.kind === 'group' ? (conv.title || '未命名群') : '对话';
  lines.push(`# ${title}`);
  lines.push(`# 导出时间：${new Date().toLocaleString('zh-CN')}`);
  if (conv.dissolved) {
    lines.push(`# 这个群已于 ${new Date(conv.dissolved_at).toLocaleString('zh-CN')} 解散，记录保留至 ${new Date(Number(conv.dissolved_at) + GRACE_MS).toLocaleString('zh-CN')}`);
  }
  lines.push('');
  for (const r of rows.results) {
    const t = new Date(r.created_at).toLocaleString('zh-CN');
    const who = r.bot ? (conv.bot_nick || '群岛助手') : (r.nickname || '已注销用户');
    if (r.recalled_at) { lines.push(`[${t}] ${who}：<消息已撤回>`); continue; }
    if (r.kind === 'text') { lines.push(`[${t}] ${who}：${r.body}`); continue; }
    const label = r.kind === 'image' ? '图片' : r.kind === 'voice' ? '语音' : '文件';
    lines.push(`[${t}] ${who}：[${label}] ${r.att_name || ''} ${r.att_size ? `(${r.att_size} B)` : ''}`.trimEnd());
  }
  lines.push('');
  lines.push('# 附件不在这个文件里：解散后 3 天内原成员可以在群里逐条点开下载。');

  const name = `${title.replace(/[\\/:*?"<>|]/g, '_')}_聊天记录.txt`;
  return new Response('\ufeff' + lines.join('\r\n'), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'cache-control': 'no-store',
    },
  });
}

// 到期清理：删消息、删附件（R2 + 元数据）、把群标记 purged。
// 由 index.js 的 scheduled handler 每天跑一次；也可以在后台手动触发。
export async function purgeExpiredGroups(env) {
  const cutoff = Date.now() - GRACE_MS;
  const rows = await env.DB.prepare(
    'SELECT id FROM conversations WHERE dissolved = 1 AND purged_at = 0 AND dissolved_at > 0 AND dissolved_at < ? LIMIT 50'
  ).bind(cutoff).all();
  let groups = 0, files = 0;
  for (const c of rows.results) {
    const atts = await env.DB.prepare("SELECT r2_key FROM chat_uploads WHERE conv_id = ? AND r2_key != ''").bind(c.id).all();
    for (const a of atts.results) {
      if (env.FILES) { try { await env.FILES.delete(a.r2_key); files++; } catch {} }
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM chat_messages WHERE conv_id = ?').bind(c.id),
      env.DB.prepare('DELETE FROM chat_uploads WHERE conv_id = ?').bind(c.id),
      env.DB.prepare("UPDATE conversations SET purged_at = ?, last_text = '' WHERE id = ?").bind(Date.now(), c.id),
    ]);
    groups++;
  }
  return { groups, files };
}

/* ---------------- 表情包 ---------------- */

export async function listStickers(env, me) {
  const rows = await env.DB.prepare(`
    SELECT s.upload_id, u.name, u.mime, u.size, s.created_at
    FROM chat_stickers s JOIN chat_uploads u ON u.id = s.upload_id
    WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 200`).bind(me.id).all();
  return json({
    stickers: rows.results.map(r => ({
      id: r.upload_id, name: r.name, mime: r.mime, size: r.size,
      url: `/api/chat/att/${r.upload_id}`, at: r.created_at,
    })),
  });
}

// 收藏一张已经上传的图（自己传的、且是图片）；聊天里长按/点「存表情」走这里
export async function addSticker(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const uploadId = String(b.upload_id || '');
  if (!/^[a-f0-9]{32}$/.test(uploadId)) return err('附件无效');
  const up = await env.DB.prepare('SELECT * FROM chat_uploads WHERE id = ?').bind(uploadId).first();
  if (!up) return err('附件不存在', 404);
  if (!up.mime.startsWith('image/')) return err('只有图片能存成表情');
  if (up.user_id !== me.id) {
    // 别人发的图也能存，但得和我在同一个会话里
    if (!up.conv_id || !(await requireMember(env, up.conv_id, me))) return err('不能存这个附件', 403);
  }
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM chat_stickers WHERE user_id = ?').bind(me.id).first('n');
  if ((n || 0) >= 200) return err('表情收藏满了（200 张），先删几张', 429);
  await env.DB.prepare('INSERT OR IGNORE INTO chat_stickers (user_id, upload_id, created_at) VALUES (?,?,?)')
    .bind(me.id, uploadId, Date.now()).run();
  return json({ ok: true });
}

export async function removeSticker(env, me, uploadId) {
  await env.DB.prepare('DELETE FROM chat_stickers WHERE user_id = ? AND upload_id = ?').bind(me.id, uploadId).run();
  return json({ ok: true });
}

export async function transferOwner(req, env, me, id) {
  const conv = await convRow(env, id);
  if (!conv || conv.kind !== 'group' || conv.dissolved) return err('群聊不存在', 404);
  if (conv.owner_id !== me.id) return err('只有群主能转让', 403);
  const b = await req.json().catch(() => ({}));
  const target = String(b.user_id || '');
  const tm = await memberRow(env, id, target);
  if (!tm || tm.left_at) return err('这个人不在群里', 404);
  await env.DB.batch([
    env.DB.prepare('UPDATE conversations SET owner_id = ? WHERE id = ?').bind(target, id),
    env.DB.prepare("UPDATE chat_members SET role = 'member' WHERE conv_id = ? AND user_id = ?").bind(id, me.id),
    env.DB.prepare("UPDATE chat_members SET role = 'owner' WHERE conv_id = ? AND user_id = ?").bind(id, target),
  ]);
  return json({ ok: true });
}

export async function setMemberRole(req, env, me, id) {
  const conv = await convRow(env, id);
  if (!conv || conv.kind !== 'group' || conv.dissolved) return err('群聊不存在', 404);
  const mine = await requireMember(env, id, me);
  if (!mine) return err('你不在这个群里', 403);
  if (mine.role !== 'owner') return err('只有群主能设置管理员', 403);
  const b = await req.json().catch(() => ({}));
  const target = String(b.user_id || '');
  const role = b.role === 'admin' ? 'admin' : 'member';
  const tm = await memberRow(env, id, target);
  if (!tm || tm.left_at) return err('这个人不在群里', 404);
  if (tm.role === 'owner') return err('群主角色不能改');

  // 管理员人数上限（QQ 群里也有这条，防止管理员遍地都是）
  if (role === 'admin' && tm.role !== 'admin') {
    const admins = await env.DB.prepare(
      "SELECT COUNT(*) n FROM chat_members WHERE conv_id = ? AND role = 'admin' AND left_at IS NULL"
    ).bind(id).first('n');
    const cap = Math.min(20, Math.max(1, Number(conv.max_admins) || 5));
    if ((admins || 0) >= cap) return err(`管理员最多 ${cap} 个，先撤掉一个再加`, 400);
  }

  await env.DB.prepare('UPDATE chat_members SET role = ? WHERE conv_id = ? AND user_id = ?').bind(role, id, target).run();
  if (role === 'admin') {
    await botSay(env, id, conv.bot_nick || '群岛助手', `${tm.nick || '有人'} 被设为管理员。`, Date.now(), me.id);
  } else if (tm.role === 'admin') {
    await botSay(env, id, conv.bot_nick || '群岛助手', `${tm.nick || '有人'} 的管理员被撤了。`, Date.now(), me.id);
  }
  return json({ ok: true, role });
}

// 单人禁言：seconds = 0 解除；时长按操作者身份封顶（管理员 24h，群主 30 天）
export async function muteMember(req, env, me, id) {
  const { error, conv, member } = await requireGroupAdmin(env, id, me);
  if (error) return error;
  const b = await req.json().catch(() => ({}));
  const target = String(b.user_id || '');
  const tm = await memberRow(env, id, target);
  if (!tm || tm.left_at) return err('这个人不在群里', 404);
  if (tm.user_id === me.id) return err('不能禁言自己');
  if (tm.role === 'owner') return err('不能禁言群主', 403);
  if (tm.role === 'admin' && member.role !== 'owner') return err('管理员不能禁言其他管理员', 403);

  const seconds = clampMute(b.seconds, member.role === 'owner');
  const until = seconds ? Date.now() + seconds * 1000 : 0;
  await env.DB.prepare('UPDATE chat_members SET muted_until = ? WHERE conv_id = ? AND user_id = ?')
    .bind(until, id, target).run();

  const who = tm.nick || '有人';
  const label = seconds
    ? (seconds >= 86400 ? `${Math.round(seconds / 86400)} 天` : seconds >= 3600 ? `${Math.round(seconds / 3600)} 小时` : `${Math.max(1, Math.round(seconds / 60))} 分钟`)
    : '解除';
  await botSay(env, id, conv.bot_nick || '群岛助手',
    seconds ? `${who} 被禁言 ${label}。` : `${who} 被解除禁言。`, Date.now(), me.id);
  return json({ ok: true, muted_until: until, seconds });
}

// 群权限开关：全员禁言 / 谁能拉人 / 谁能改资料 / 管理员上限 / 机器人
export async function setGroupPerms(req, env, me, id) {
  const conv = await convRow(env, id);
  if (!conv || conv.kind !== 'group' || conv.dissolved) return err('群聊不存在', 404);
  const member = await requireMember(env, id, me);
  if (!member) return err('你不在这个群里', 403);
  if (member.role !== 'owner') return err('只有群主能改群权限', 403);

  const b = await req.json().catch(() => ({}));
  const sets = [], binds = [];
  if (typeof b.mute_all === 'boolean') { sets.push('mute_all = ?'); binds.push(b.mute_all ? 1 : 0); }
  if (b.invite_mode === 'admin' || b.invite_mode === 'all') { sets.push('invite_mode = ?'); binds.push(b.invite_mode); }
  if (b.edit_mode === 'admin' || b.edit_mode === 'all') { sets.push('edit_mode = ?'); binds.push(b.edit_mode); }
  if (typeof b.bot_enabled === 'boolean') { sets.push('bot_enabled = ?'); binds.push(b.bot_enabled ? 1 : 0); }
  if (typeof b.bot_nick === 'string') {
    const n = b.bot_nick.trim().slice(0, 12);
    if (n) { sets.push('bot_nick = ?'); binds.push(n); }
  }
  if (b.max_admins !== undefined) {
    const n = Math.trunc(Number(b.max_admins) || 0);
    if (n < 1 || n > 20) return err('管理员上限是 1–20');
    const admins = await env.DB.prepare(
      "SELECT COUNT(*) n FROM chat_members WHERE conv_id = ? AND role = 'admin' AND left_at IS NULL"
    ).bind(id).first('n');
    if ((admins || 0) > n) return err(`现在有 ${admins} 个管理员，先撤掉再降上限`);
    sets.push('max_admins = ?'); binds.push(n);
  }
  if (!sets.length) return err('没有要改的设置');
  binds.push(id);
  await env.DB.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
  return json({ ok: true, perms: permsOf({ ...conv, ...b }, member) });
}

/* ---------------- 群机器人 ---------------- */

const welcomeText = nickname => {
  const who = nickname ? `欢迎 ${nickname}` : '欢迎新朋友';
  return `${who} 进群。\n这里是岛上人比较多的地方，慢慢来，没人催你说话。\n想自己玩就发 /help 看我能干什么。`;
};

const BOT_HELP = [
  '我能做的事（在群里直接发，空格后跟内容）：',
  '/help        看这条',
  '/me          看我在这个群的身份',
  '/quote       随机来一句',
  '/roll 6      掷骰子（默认 100 面）',
  '/pick a b c  从几个里挑一个',
  '/stats       这个群多少人、聊了多少条',
].join('\n');

const QUOTES = [
  '你今天只要没让自己更难受，就算赢了。',
  '不喜欢的人不用处，不喜欢的话不用接。',
  '体检和证件都可以慢慢来，先活舒服。',
  '不用向任何人证明你是你。',
  '累了就躺着，天塌不下来。',
  '群里的意见都只是意见，包括这条。',
];

const cleanForBot = s => String(s || '').replace(/@\[[a-f0-9]{32}:[^\]]*\]/g, '').trim();

// 机器人发言：from_id 用全 0 哨兵 + bot = 1，消息表结构和普通消息一致，
// 前端凭 from_id === BOT_ID 或 m.bot 认出它，不走成员/好友校验。
async function botSay(env, convId, nick, text, at = Date.now(), byUserId = '') {
  const id = uid();
  const body = String(text || '').slice(0, MAX_TEXT);
  const ts = Math.max(Date.now(), Number(at) || Date.now());
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO chat_messages (id, conv_id, from_id, kind, body, reply_to, mentions,
      att_id, att_name, att_mime, att_size, dur_ms, created_at, bot)
      VALUES (?,?,?, 'text', ?, '', '', '', '', '', 0, 0, ?, 1)`).bind(id, convId, BOT_ID, body, ts),
    env.DB.prepare('UPDATE conversations SET last_at = ?, last_text = ? WHERE id = ?').bind(ts, String(body).slice(0, 80), convId),
  ]);
  return { id, body, nick, at: ts, by: byUserId };
}

// 斜杠命令。返回 null 表示「不是命令，按普通消息发」。
async function runBotCommand(env, conv, member, memberRows, text) {
  const line = cleanForBot(text);
  if (!line.startsWith('/')) return null;
  const [cmdRaw, ...rest] = line.split(/\s+/);
  const cmd = cmdRaw.toLowerCase();
  const arg = rest.join(' ');
  const nick = conv.bot_nick || '群岛助手';

  if (cmd === '/help' || cmd === '/帮助') return { text: BOT_HELP };
  if (cmd === '/me' || cmd === '/我是谁') {
    const p = permsOf(conv, member);
    const role = p.is_owner ? '群主' : p.is_admin ? '管理员' : '成员';
    const mute = p.muted_until ? `，禁言到 ${new Date(p.muted_until).toLocaleString('zh-CN')}` : '';
    return { text: `你是 ${member.nick || '未设群昵称'}（${role}）${mute}。` };
  }
  if (cmd === '/quote' || cmd === '/随机') return { text: QUOTES[Math.floor(Math.random() * QUOTES.length)] };
  if (cmd === '/roll' || cmd === '/掷骰') {
    const n = Math.min(100000, Math.max(2, Math.trunc(Number(arg) || 100)));
    return { text: `🎲 ${1 + Math.floor(Math.random() * n)}（1–${n}）` };
  }
  if (cmd === '/pick' || cmd === '/选') {
    const opts = arg.split(/[,，\s]+/).filter(Boolean).slice(0, 8);
    if (opts.length < 2) return { text: '给我两个以上的选项，用空格或逗号隔开，比如 /pick 火锅 烧烤 面。' };
    return { text: `我选「${opts[Math.floor(Math.random() * opts.length)]}」。` };
  }
  if (cmd === '/stats' || cmd === '/统计') {
    const n = await env.DB.prepare('SELECT COUNT(*) n FROM chat_messages WHERE conv_id = ? AND recalled_at IS NULL').bind(conv.id).first('n');
    const start = new Date(conv.created_at).toLocaleDateString('zh-CN');
    return { text: `这个群 ${start} 建的，现在 ${memberRows.length} 人，一共 ${n || 0} 条消息。` };
  }
  return { text: `不认识的命令：${cmdRaw}。发 /help 看看我会什么。` };
}

/* ---------------- 附件上传 / 下载 ---------------- */

async function uploadQuota(env, userId) {
  const day = now() - 86400;
  const r = await env.DB.prepare(`
    SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM chat_uploads
    WHERE user_id = ? AND created_at > ?`).bind(userId, day).first();
  return { count: r ? r.n : 0, bytes: r ? r.bytes : 0 };
}

// multipart：file + kind(image|file|voice) + conv_id + dur_ms
export async function uploadAttachment(req, env, me, url) {
  if (!env.FILES) return err('附件存储还没配置（R2），先找管理员', 503);
  const convId = String(url.searchParams.get('conv_id') || '');
  const kind = ['image', 'file', 'voice'].includes(url.searchParams.get('kind')) ? url.searchParams.get('kind') : 'file';

  const form = await req.formData().catch(() => null);
  if (!form) return err('上传格式不对', 400);
  const blob = form.get('file');
  if (!blob || typeof blob === 'string') return err('没收到文件', 400);
  if (!blob.size) return err('文件是空的', 400);

  const mime = String(blob.type || '').toLowerCase();
  const name = cleanName(form.get('name') || blob.name || 'file');
  if (kind === 'image') {
    if (!IMG_MIME.includes(mime)) return err('只支持 jpg / png / webp / gif');
    if (blob.size > MAX_IMG) return err('图片不能超过 4MB');
  } else if (kind === 'voice') {
    if (!VOICE_MIME.includes(mime)) return err('语音格式不支持');
    if (blob.size > MAX_VOICE) return err('语音不能超过 5MB');
  } else {
    const ext = extOf(name);
    if (!ext || !FILE_EXT.has(ext)) return err('这个类型的文件不支持发送');
    if (blob.size > MAX_FILE) return err('文件不能超过 20MB');
  }

  if (convId) {
    const m = await requireMember(env, convId, me);
    if (!m) return err('你不在这个会话里', 403);
  }

  const q = await uploadQuota(env, me.id);
  if (q.count >= DAILY_UPLOADS) return err('今天传的附件太多了，明天再来', 429);
  if (q.bytes + blob.size > DAILY_UPLOAD_BYTES) return err('今天的附件总量用完了，明天再来', 429);

  const id = uid(), key = 'chat/' + id;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: mime } });
  try {
    await env.DB.prepare(`INSERT INTO chat_uploads (id, user_id, conv_id, name, mime, size, r2_key, created_at)
      VALUES (?,?,?,?,?,?,?,?)`).bind(id, me.id, convId, name, mime, blob.size, key, now()).run();
  } catch (e) {
    try { await env.FILES.delete(key); } catch {}
    throw e;
  }
  return json({ ok: true, att_id: id, name, mime, size: blob.size, url: `/api/chat/att/${id}` });
}

export async function attachment(req, env, me, attId) {
  const row = await env.DB.prepare('SELECT * FROM chat_uploads WHERE id = ?').bind(attId).first();
  if (!row) return err('not found', 404);
  // 必须和上传者同处一个会话才能取：先看附件绑定的会话，未绑定时（刚传完未发）只给上传者。
  // 群解散后的保留期内仍然能取——那 3 天就是给人把文件存下来的。
  if (row.conv_id) {
    const m = await requireMember(env, row.conv_id, me);
    if (!m) return err('not found', 404);
    const conv = await convRow(env, row.conv_id);
    if (conv && (conv.purged_at || (conv.dissolved && !inGrace(conv)))) return err('not found', 404);
  } else if (row.user_id !== me.id) {
    return err('not found', 404);
  }
  if (!env.FILES) return err('附件存储还没配置（R2）', 503);
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return err('not found', 404);
  const inline = row.mime.startsWith('image/') || row.mime.startsWith('audio/');
  return new Response(obj.body, {
    headers: {
      'content-type': row.mime || 'application/octet-stream',
      'content-disposition': inline
        ? `inline; filename*=UTF-8''${encodeURIComponent(row.name)}`
        : `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      'cache-control': 'private, max-age=86400',
    },
  });
}

/* ---------------- 联系人 ---------------- */

// 好友列表 + 我加入的群，一起给前端画联系人面板
export async function contacts(env, me) {
  const fr = await env.DB.prepare(`
    SELECT u.id, u.nickname, u.city, u.avatar_id, u.status, u.uid, f.created_at AS since
    FROM friendships f JOIN users u ON u.id = f.friend_id
    WHERE f.user_id = ? AND u.status != 'deleted'
    ORDER BY u.nickname`).bind(me.id).all();

  const dmWith = await env.DB.prepare(`
    SELECT cm.user_id AS peer_id, c.id AS conv_id, c.last_at, c.last_text
    FROM chat_members cm JOIN conversations c ON c.id = cm.conv_id
    WHERE cm.user_id != ? AND c.kind = 'dm' AND c.dissolved = 0
      AND cm.conv_id IN (SELECT conv_id FROM chat_members WHERE user_id = ? AND left_at IS NULL)`).bind(me.id, me.id).all();
  const byPeer = new Map(dmWith.results.map(r => [r.peer_id, r]));

  const groups = await env.DB.prepare(`
    SELECT c.id, c.title, c.notice, c.last_at, c.last_text, m.role,
      (SELECT COUNT(*) FROM chat_members x WHERE x.conv_id = c.id AND x.left_at IS NULL) AS member_count
    FROM conversations c JOIN chat_members m ON m.conv_id = c.id AND m.user_id = ?
    WHERE c.kind = 'group' AND c.dissolved = 0 AND m.left_at IS NULL
    ORDER BY c.last_at DESC`).bind(me.id).all();

  return json({
    friends: fr.results.map(u => {
      const dm = byPeer.get(u.id);
      return {
        id: u.id, nickname: u.nickname, city: u.city, uid: u.uid,
        avatar: avatarUrl(u.id, u.avatar_id), active: u.status === 'active',
        since: u.since,
        conversation_id: dm ? dm.conv_id : '',
        last_at: dm ? dm.last_at : 0,
      };
    }),
    groups: groups.results.map(g => ({
      id: g.id, title: g.title || '未命名群', notice: g.notice,
      member_count: g.member_count, role: g.role,
      last_at: g.last_at, last_text: g.last_text,
    })),
  });
}
