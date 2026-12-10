import { now, json, err, hasBannedWord, audit } from './lib.js';
import { currentUser } from './auth.js';
import { isAdmin } from './profiles.js';
import { coinApply } from './coins.js';
import { POST_BOARDS, BOARD_KEYS, boardName, boardMaxChars, boardAllowsFiles, CRISIS_BOARD, isCrisisBoard } from './boards.js';
import { notifyCrisis } from './crisis.js';
import { isShadowed } from './shadow.js';
import { enqueueTriage } from './triage.js';

export { POST_BOARDS, BOARD_KEYS, boardName } from './boards.js';

// 带图发帖消耗的鱼板币（纯文字免费）
export const POST_IMAGE_COST = 1;

const PAGE = 20;
const MAX_IMAGES = 4;
const IMG_MAX = 500 * 1024;
const IMG_B64_MAX = 720000;

// 只有小说岛能带附件，限制见 FILE_RULES；一条帖子最多 3 个。
export const MAX_FILES = 3;
// 下载扣 1 个鱼板币，作者和管理员免费；在线预览永远免费。
export const FILE_DOWNLOAD_COST = 1;
// 预览最多回这么多字符，4MB 的 txt 全塞给前端会卡死。
const PREVIEW_MAX_CHARS = 200000;
const FILE_RULES = {
  txt: { max: 4 * 1024 * 1024, mime: 'text/plain; charset=utf-8' },
  md: { max: 4 * 1024 * 1024, mime: 'text/markdown; charset=utf-8' },
  epub: { max: 10 * 1024 * 1024, mime: 'application/epub+zip' },
};
const FILE_MAX_DAY = 30;

const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');

function sniff(b) {
  const at = (i, ...sig) => sig.every((v, k) => b[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return '';
}

function authorOf(r) {
  return {
    id: r.user_id,
    nickname: r.nickname || '未命名',
    city: r.city || '',
    avatar: r.avatar_id ? `/api/u/${r.user_id}/img/${r.avatar_id}` : '',
  };
}

async function attachImages(env, rows) {
  const ids = rows.map(r => r.id);
  const map = new Map();
  if (ids.length) {
    const q = `SELECT id, post_id FROM post_images WHERE post_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at, id`;
    const imgs = await env.DB.prepare(q).bind(...ids).all();
    for (const im of imgs.results) {
      if (!map.has(im.post_id)) map.set(im.post_id, []);
      map.get(im.post_id).push({ id: im.id, url: `/api/posts/img/${im.id}` });
    }
  }
  return map;
}

// 附件元数据，本体在 R2。老库没跑 023 迁移时不能让时间线挂掉。
async function attachFiles(env, rows) {
  const ids = rows.map(r => r.id);
  const map = new Map();
  if (!ids.length) return map;
  try {
    const q = `SELECT id, post_id, name, ext, size FROM post_files WHERE post_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at, id`;
    const res = await env.DB.prepare(q).bind(...ids).all();
    for (const f of res.results) {
      if (!map.has(f.post_id)) map.set(f.post_id, []);
      map.get(f.post_id).push({ id: f.id, name: f.name, ext: f.ext, size: f.size, url: `/api/posts/file/${f.id}` });
    }
  } catch {}
  return map;
}

function shape(rows, imgs, me, mentions, files) {
  return rows.map(r => ({
    id: r.id,
    content: r.content,
    board: r.board || '',
    boardName: boardName(r.board),
    created_at: r.created_at,
    mine: !!me && r.user_id === me.id,
    author: authorOf(r),
    images: imgs.get(r.id) || [],
    files: (files && files.get(r.id)) || [],
    mentions: mentions || {},
  }));
}

async function attachMentions(env, rows) {
  const names = [...new Set(rows.flatMap(r =>
    [...String(r.content || '').matchAll(/@([\u4e00-\u9fa5A-Za-z0-9_]{1,20})/g)].map(m => m[1])))];
  const map = {};
  for (let i = 0; i < names.length; i += 30) {
    const chunk = names.slice(i, i + 30);
    if (!chunk.length) continue;
    // 昵称和 handle 都算，handle 区分大小写
    const q = await env.DB.prepare(`SELECT id, nickname, handle FROM users
      WHERE (nickname IN (${chunk.map(() => '?').join(',')}) OR handle IN (${chunk.map(() => '?').join(',')}))
        AND status = 'active'`).bind(...chunk, ...chunk).all();
    const byName = new Map(), byHandle = new Map();
    for (const u of q.results) {
      if (!byName.has(u.nickname)) byName.set(u.nickname, []);
      byName.get(u.nickname).push(u);
      if (u.handle) {
        if (!byHandle.has(u.handle)) byHandle.set(u.handle, []);
        byHandle.get(u.handle).push(u);
      }
    }
    for (const [n, us] of byName) if (us.length === 1) map[n] = { id: us[0].id, handle: us[0].handle || '' };
    // handle 大小写撞车、或同名多人时不强链
    for (const [h, us] of byHandle) if (us.length === 1) map[h] = { id: us[0].id, handle: us[0].handle };
  }
  return map;
}

/* ---------------- 广场时间线（按板块） ---------------- */
// sos 版只有发帖人和管理员能看，不进公开时间线
// 影子封禁只挡输出：她的帖子别人看不见，但她自己看得见、也照常能读别人的。
// sos 版豁免（她发进 sos 的求助必须照常告警、照常给管理员看见）。
const VISIBLE_POSTS_WHERE = `p.status = 'active' AND u.status = 'active'
      AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?)
      AND u.id NOT IN (SELECT user_id FROM blocks WHERE blocked_id = ?)
      AND (p.board <> '${CRISIS_BOARD}' OR p.user_id = ? OR ? = 1)
      AND (u.id NOT IN (SELECT user_id FROM shadow_bans WHERE lifted_at IS NULL AND expires_at > ?)
           OR p.user_id = ? OR p.board = '${CRISIS_BOARD}')`;

export async function feed(env, me, url) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const want = String(url.searchParams.get('board') || '');
  const board = BOARD_KEYS.has(want) ? want : '';
  const admin = isAdmin(env, me);
  const visArgs = [me.id, me.id, me.id, admin ? 1 : 0, now(), me.id];
  const rows = await env.DB.prepare(`SELECT p.id, p.content, p.board, p.created_at, p.user_id,
      u.nickname, u.city, u.avatar_id
    FROM posts p JOIN users u ON u.id = p.user_id
    WHERE ${VISIBLE_POSTS_WHERE}${board ? ' AND p.board = ?' : ''}
    ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`)
    .bind(...visArgs, ...(board ? [board] : []), PAGE + 1, (page - 1) * PAGE).all();
  const list = rows.results.slice(0, PAGE);
  const imgs = await attachImages(env, list);
  const files = await attachFiles(env, list);
  const mentions = await attachMentions(env, list);

  // 各板块帖子数，给前台角标用，可见性条件同上
  const cnt = await env.DB.prepare(`SELECT p.board, COUNT(*) n
    FROM posts p JOIN users u ON u.id = p.user_id
    WHERE ${VISIBLE_POSTS_WHERE} GROUP BY p.board`).bind(...visArgs).all();
  const byBoard = {};
  let total = 0;
  for (const r of cnt.results) { byBoard[r.board || ''] = r.n; total += r.n; }

  return json({
    list: shape(list, imgs, me, mentions, files),
    page,
    hasMore: rows.results.length > PAGE,
    board,
    boards: POST_BOARDS.map(b => ({ ...b, count: byBoard[b.key] || 0 })),
    total,
  });
}

/* ---------------- 某个人的帖子（资料页用） ---------------- */
export async function userPosts(env, me, userId, url) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const author = await env.DB.prepare('SELECT id, status, reviewed FROM users WHERE id = ?').bind(userId).first();
  if (!author) return err('not found', 404);
  const mine = author.id === me.id;
  const admin = isAdmin(env, me);
  if (!mine && !admin && author.status !== 'active') return json({ list: [], page, hasMore: false });
  if (!mine && !admin) {
    const blocked = await env.DB.prepare(`SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?) LIMIT 1`)
      .bind(me.id, author.id, author.id, me.id).first();
    if (blocked) return json({ list: [], page, hasMore: false });
    // 影子封禁：别人看她的资料页帖子是空的（她自己和 admin 照常）。
    // 硬性豁免与 feed 一致：sos 版对管理员永远可见，所以这里 admin 分支不受影响。
    const sh = await isShadowed(env, author.id);
    if (sh) return json({ list: [], page, hasMore: false });
  }
  const rows = await env.DB.prepare(`SELECT p.id, p.content, p.board, p.created_at, p.user_id,
      u.nickname, u.city, u.avatar_id
    FROM posts p JOIN users u ON u.id = p.user_id
    WHERE p.user_id = ? AND p.status = 'active'${mine || admin ? '' : ` AND p.board <> '${CRISIS_BOARD}'`}
    ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`)
    .bind(userId, PAGE + 1, (page - 1) * PAGE).all();
  const list = rows.results.slice(0, PAGE);
  const imgs = await attachImages(env, list);
  const files = await attachFiles(env, list);
  const mentions = await attachMentions(env, list);
  return json({ list: shape(list, imgs, me, mentions, files), page, hasMore: rows.results.length > PAGE });
}

/* ---------------- 发帖 ---------------- */
export async function createPost(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const content = String(b.content ?? '').replace(/\r\n?/g, '\n').trim();
  const board = String(b.board ?? '').trim();
  if (!BOARD_KEYS.has(board)) return err('先选一个岛再发（页面是旧的？刷新一下就有岛的选择）');
  const maxChars = boardMaxChars(board);
  const len = [...content].length;
  if (!len) return err('写点什么再发');
  if (len > maxChars) return err(`最多 ${maxChars} 字`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(content)) return err('内容里有不支持的控制字符');
  if (hasBannedWord(content)) return err('内容里有站规禁止的词（代购、中介、付费等），改一下再发');

  const u = await env.DB.prepare('SELECT id, nickname, status FROM users WHERE id = ?').bind(me.id).first();
  if (!u || u.status !== 'active') return err('账号状态异常，暂时不能发帖', 403);
  if (!u.nickname) return err('先填好昵称和资料再发帖', 403);

  const t = now();
  const recent = (await env.DB.prepare('SELECT COUNT(*) n FROM posts WHERE user_id = ? AND created_at > ?').bind(me.id, t - 86400).first('n')) || 0;
  if (recent >= 20) return err('今天发得有点多，明天再来');
  const last = await env.DB.prepare('SELECT created_at FROM posts WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').bind(me.id).first('created_at');
  if (last && t - last < 3) return err('发慢一点，歇两秒再发');

  const rawImgs = Array.isArray(b.images) ? b.images.slice(0, MAX_IMAGES) : [];
  const images = [];
  for (const item of rawImgs) {
    const type = String(item && item.type || '').toLowerCase();
    if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return err('只支持 png / jpg / webp / gif', 400);
    const data = String(item && item.data || '');
    if (!data) return err('图片内容为空', 400);
    if (data.length > IMG_B64_MAX) return err('单张图片太大了（500KB 以内）', 400);
    let bytes;
    try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { return err('图片数据坏了', 400); }
    if (bytes.length > IMG_MAX) return err('单张图片太大了（500KB 以内）', 400);
    const real = sniff(bytes);
    if (!real) return err('这不是有效的图片', 400);
    images.push({ id: newId(), mime: real, size: bytes.length, b64: data });
  }

  // 附件只认本人上传、还没被别的帖子领走的 id
  const rawFiles = Array.isArray(b.files) ? [...new Set(b.files.map(String))] : [];
  if (rawFiles.length > MAX_FILES) return err(`一条帖子最多带 ${MAX_FILES} 个附件`);
  if (rawFiles.length && !boardAllowsFiles(board)) return err('这个岛不能带附件，去小说岛发吧');
  if (rawFiles.length) {
    const rows = await env.DB.prepare(`SELECT id FROM post_files
      WHERE id IN (${rawFiles.map(() => '?').join(',')}) AND user_id = ? AND post_id IS NULL`)
      .bind(...rawFiles, me.id).all();
    if (rows.results.length !== rawFiles.length) return err('附件失效了，重新选一下再发', 400);
  }

  const id = newId();
  // 带图扣 1 个鱼板币；不够就拦下，帖子图片都不写
  let coins = null;
  if (images.length) {
    coins = await coinApply(env, me.id, -POST_IMAGE_COST, 'post_image', id);
    if (coins === null) return err(`鱼板币不够：带图发帖要 ${POST_IMAGE_COST} 个 🍥，先去签到攒一点吧`, 403);
  }
  const stmts = [
    env.DB.prepare('INSERT INTO posts (id, user_id, content, board, status, created_at) VALUES (?,?,?,?,?,?)')
      .bind(id, me.id, content, board, 'active', t),
    ...images.map(im => env.DB.prepare('INSERT INTO post_images (id, post_id, user_id, mime, size, b64, created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(im.id, id, me.id, im.mime, im.size, im.b64, t)),
    ...rawFiles.map(fid => env.DB.prepare('UPDATE post_files SET post_id = ? WHERE id = ? AND user_id = ? AND post_id IS NULL')
      .bind(id, fid, me.id)),
  ];
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    // 帖子没写成，把扣的币退回去
    if (images.length) await coinApply(env, me.id, POST_IMAGE_COST, 'refund', id).catch(() => {});
    throw e;
  }
  // 发进 sos 版就落告警，失败不影响发帖。
  // 关键词检索已关闭，别的版不再靠正文命中告警。
  const inCrisis = isCrisisBoard(board);
  if (inCrisis) {
    try {
      await notifyCrisis(env, {
        postId: id, userId: me.id, content,
        source: 'board',
        origin: new URL(req.url).origin,
      });
    } catch (e) {
      console.error('[CRISIS] 告警落库/发信失败', e && e.message);
    }
  }
  await audit(env, me.id, 'post_create', id);
  // AI 分诊：只入队，不调用模型（接口留着）。入队失败不影响发帖。
  // ctx 没有时（测试直接调）退化为同步入队，同样吞异常。
  try {
    await enqueueTriage(env, 'post', id, me.id, content);
  } catch (e) {
    console.error('[TRIAGE] 发帖入队失败（不影响发帖）', e && e.message);
  }
  return json({
    ok: true, id,
    images: images.map(im => ({ id: im.id, url: `/api/posts/img/${im.id}` })),
    files: rawFiles.map(fid => ({ id: fid, url: `/api/posts/file/${fid}` })),
    crisis: inCrisis,
    ...(coins === null ? {} : { coins }),
  });
}

/* ---------------- 删帖 ---------------- */
export async function deletePost(env, me, id) {
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post) return err('帖子不存在', 404);
  if (post.user_id !== me.id && !isAdmin(env, me)) return err('不能删别人的帖子', 403);
  let fileRows = [];
  try { fileRows = (await env.DB.prepare('SELECT id FROM post_files WHERE post_id = ?').bind(id).all()).results; } catch {}
  await env.DB.batch([
    env.DB.prepare('DELETE FROM post_images WHERE post_id = ?').bind(id),
    env.DB.prepare('DELETE FROM post_files WHERE post_id = ?').bind(id),
    env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id),
  ]);
  await dropFileBlobs(env, fileRows);
  await audit(env, me.id, 'post_delete', id);
  return json({ ok: true });
}

async function dropFileBlobs(env, rows) {
  if (!env.FILES || !rows.length) return;
  for (const r of rows) {
    try { await env.FILES.delete('posts/' + r.id); } catch (e) { console.error('[FILES] 删除失败', r.id, e && e.message); }
  }
}

/* ---------------- 岛附件：上传 / 在线看 / 下载 ---------------- */
// 文本统一转成 UTF-8 再存：老小说 txt 不少是 GBK，直接按 UTF-8 送会乱码。
function decodeTextFile(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {}
  for (const enc of ['gb18030', 'big5']) {
    try { return new TextDecoder(enc, { fatal: true }).decode(bytes); } catch {}
  }
  return null;
}

function epubOk(bytes) {
  if (bytes.length < 100) return false;
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) return false;
  // epub 规范：靠第一个条目 mimetype = application/epub+zip 认，按字节比
  const needle = [...new TextEncoder().encode('application/epub+zip')];
  const head = bytes.subarray(0, 1024);
  outer: for (let i = 0; i + needle.length <= head.length; i++) {
    for (let k = 0; k < needle.length; k++) if (head[i + k] !== needle[k]) continue outer;
    return true;
  }
  return false;
}

const cleanFileName = name => String(name || 'file')
  .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  .replace(/^\.+/, '')
  .trim().slice(0, 100) || 'file';

const extOf = name => {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
};

// 清掉两天前传了没发出去的孤儿附件，每次最多 10 个，失败不影响上传
async function cleanOrphans(env, userId) {
  try {
    const rows = await env.DB.prepare(`SELECT id FROM post_files
      WHERE user_id = ? AND post_id IS NULL AND created_at < ? LIMIT 10`).bind(userId, now() - 2 * 86400).all();
    for (const r of rows.results) {
      try { if (env.FILES) await env.FILES.delete('posts/' + r.id); } catch {}
      await env.DB.prepare('DELETE FROM post_files WHERE id = ?').bind(r.id).run();
    }
  } catch {}
}

export async function uploadPostFile(req, env, me) {
  if (!env.FILES) return err('附件存储还没配置（R2），先找管理员', 503);
  const form = await req.formData().catch(() => null);
  if (!form) return err('上传格式不对', 400);
  const blob = form.get('file');
  if (!blob || typeof blob === 'string') return err('没收到文件', 400);
  const name = cleanFileName(form.get('name') || blob.name || 'file');
  const ext = extOf(name);
  const rule = FILE_RULES[ext];
  if (!rule) return err('只支持 .txt / .md / .epub', 400);
  if (!blob.size) return err('文件是空的', 400);
  if (blob.size > rule.max) return err(`.${ext} 不能超过 ${Math.round(rule.max / 1048576)}MB`, 400);

  const u = await env.DB.prepare('SELECT status FROM users WHERE id = ?').bind(me.id).first();
  if (!u || u.status !== 'active') return err('账号状态异常，暂时不能上传', 403);
  const recent = (await env.DB.prepare('SELECT COUNT(*) n FROM post_files WHERE user_id = ? AND created_at > ?').bind(me.id, now() - 86400).first('n')) || 0;
  if (recent >= FILE_MAX_DAY) return err('今天传的附件有点多，明天再来');

  const bytes = new Uint8Array(await blob.arrayBuffer());
  let mime = rule.mime;
  let body;
  if (ext === 'epub') {
    if (!epubOk(bytes)) return err('这不像是完整的 epub 文件', 400);
    body = bytes;
  } else {
    const text = decodeTextFile(bytes);
    if (text == null) return err('这个文件读不出文字，换一个试试', 400);
    if (text.includes('\u0000')) return err('这不像是纯文本文件', 400);
    body = new TextEncoder().encode(text);
  }

  const id = newId();
  const key = 'posts/' + id;
  await env.FILES.put(key, body, { httpMetadata: { contentType: mime } });
  try {
    await env.DB.prepare(`INSERT INTO post_files (id, post_id, user_id, name, ext, mime, size, r2_key, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).bind(id, null, me.id, name, ext, mime, body.length, key, now()).run();
  } catch (e) {
    try { await env.FILES.delete(key); } catch {}
    throw e;
  }
  cleanOrphans(env, me.id).catch(() => {});
  return json({ ok: true, id, name, ext, size: body.length, url: `/api/posts/file/${id}` });
}

// 附件可见性：作者和管理员总能看，sos 版附件不对外。返回 null 表示不给看。
async function fileVisibleRow(env, me, id) {
  const row = await env.DB.prepare(`SELECT pf.name, pf.ext, pf.size, pf.mime, pf.r2_key, p.status, p.user_id, p.board, u.status ustatus
    FROM post_files pf JOIN posts p ON p.id = pf.post_id JOIN users u ON u.id = p.user_id
    WHERE pf.id = ?`).bind(id).first();
  if (!row) return null;
  const owner = row.user_id === me.id;
  const admin = isAdmin(env, me);
  if (row.board === CRISIS_BOARD && !owner && !admin) return null;
  if (row.status !== 'active' || row.ustatus === 'deleted' || row.ustatus === 'banned') return null;
  if (!owner && !admin && row.ustatus !== 'active') return null;
  return row;
}

// 下载：作者和管理员免费，其他人每次扣 1 个鱼板币，余额不足直接 403。
export async function postFile(req, env, id) {
  const me = await currentUser(req, env);
  if (!me) return err('not found', 404);
  const row = await fileVisibleRow(env, me, id);
  if (!row) return err('not found', 404);
  if (!env.FILES) return err('附件存储还没配置（R2）', 503);
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return err('not found', 404);

  const owner = row.user_id === me.id;
  const free = owner || isAdmin(env, me);
  let bal = null;
  if (!free) {
    bal = await coinApply(env, me.id, -FILE_DOWNLOAD_COST, 'download', id);
    if (bal === null) return err(`鱼板币不够：下载要 ${FILE_DOWNLOAD_COST} 个 🍥，在线看是免费的，先去签到攒一点`, 403);
  }
  const headers = {
    'content-type': row.mime,
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
    'cache-control': 'private, max-age=3600',
    'x-coin-cost': free ? '0' : String(FILE_DOWNLOAD_COST),
  };
  if (bal !== null) headers['x-coins'] = String(bal);
  return new Response(obj.body, { headers });
}

// 在线看：txt / md 回文本，免费；epub 只能下载后用阅读器打开
export async function previewPostFile(req, env, id) {
  const me = await currentUser(req, env);
  if (!me) return err('not found', 404);
  const row = await fileVisibleRow(env, me, id);
  if (!row) return err('not found', 404);
  if (row.ext !== 'txt' && row.ext !== 'md') return err('epub 不能在线看，下载后用阅读器打开', 400);
  if (!env.FILES) return err('附件存储还没配置（R2）', 503);
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return err('not found', 404);
  const full = await obj.text();
  const truncated = full.length > PREVIEW_MAX_CHARS;
  return json({
    name: row.name, ext: row.ext, size: row.size, truncated,
    text: truncated ? full.slice(0, PREVIEW_MAX_CHARS) : full,
  });
}

/* ---------------- 帖子图片 ---------------- */
export async function postImage(req, env, id) {
  const me = await currentUser(req, env);
  if (!me) return err('not found', 404);
  const row = await env.DB.prepare(`SELECT pi.mime, pi.b64, p.status, p.user_id, p.board, u.status ustatus, u.reviewed, u.avatar_id
    FROM post_images pi JOIN posts p ON p.id = pi.post_id JOIN users u ON u.id = p.user_id
    WHERE pi.id = ?`).bind(id).first();
  if (!row) return err('not found', 404);
  const owner = row.user_id === me.id;
  const admin = isAdmin(env, me);
  if (row.board === CRISIS_BOARD && !owner && !admin) return err('not found', 404);
  if (row.status !== 'active' || row.ustatus === 'deleted' || row.ustatus === 'banned') return err('not found', 404);
  if (!owner && !admin && row.ustatus !== 'active') return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, {
    headers: { 'content-type': row.mime, 'cache-control': 'private, max-age=3600' },
  });
}

/* ---------------- 后台 ---------------- */
export async function adminListPosts(env, url) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const per = 30;
  const q = (url.searchParams.get('q') || '').trim();
  const wantBoard = (url.searchParams.get('board') || '').trim();
  const board = BOARD_KEYS.has(wantBoard) ? wantBoard : '';
  const conds = [], args = [];
  if (q) { conds.push('(p.content LIKE ? OR u.nickname LIKE ? OR u.email LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (board) { conds.push('p.board = ?'); args.push(board); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const rows = await env.DB.prepare(`SELECT p.id, p.content, p.board, p.created_at, p.user_id, u.nickname, u.email, u.city, u.status ustatus
    FROM posts p JOIN users u ON u.id = p.user_id ${where} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`)
    .bind(...args, per, (page - 1) * per).all();
  const total = (await env.DB.prepare(`SELECT COUNT(*) n FROM posts p JOIN users u ON u.id = p.user_id ${where}`).bind(...args).first('n')) || 0;
  const imgs = await attachImages(env, rows.results);
  const files = await attachFiles(env, rows.results);
  return json({
    total, page, pages: Math.max(1, Math.ceil(total / per)), board,
    boards: POST_BOARDS,
    posts: rows.results.map(r => ({
      ...r,
      boardName: boardName(r.board),
      images: (imgs.get(r.id) || []).map(im => ({ id: im.id, url: '/admin/api/post-img?id=' + im.id })),
      files: (files.get(r.id) || []).map(f => ({ ...f, url: '/admin/api/post-file?id=' + f.id })),
    })),
  });
}

/* ---------------- 后台看帖子配图 / 附件（走后台自己的鉴权，不依赖站内登录） ---------------- */
export async function adminPostImage(env, id) {
  const row = await env.DB.prepare('SELECT mime, b64 FROM post_images WHERE id = ?').bind(id).first();
  if (!row) return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, { headers: { 'content-type': row.mime, 'cache-control': 'private, no-store' } });
}

export async function adminPostFile(env, id) {
  if (!env.FILES) return err('附件存储还没配置（R2）', 503);
  const row = await env.DB.prepare('SELECT name, mime, r2_key FROM post_files WHERE id = ?').bind(id).first();
  if (!row) return err('not found', 404);
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return err('not found', 404);
  return new Response(obj.body, {
    headers: {
      'content-type': row.mime,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      'cache-control': 'private, no-store',
    },
  });
}

export async function adminDeletePost(env, id) {
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(id).first();
  if (!post) return err('帖子不存在', 404);
  let fileRows = [];
  try { fileRows = (await env.DB.prepare('SELECT id FROM post_files WHERE post_id = ?').bind(id).all()).results; } catch {}
  await env.DB.batch([
    env.DB.prepare('DELETE FROM post_images WHERE post_id = ?').bind(id),
    env.DB.prepare('DELETE FROM post_files WHERE post_id = ?').bind(id),
    env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id),
  ]);
  await dropFileBlobs(env, fileRows);
  return json({ ok: true });
}
