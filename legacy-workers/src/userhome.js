import { json, err, now, audit } from './lib.js';
import { currentUser } from './auth.js';
import { profileView } from './profiles.js';

// 个人主页：Markdown + 可视化 HTML/CSS，存了直接 approved，后台还能打回。
// 图片和站点主页一样，base64 直接存 D1（单图 ≤ 500KB）。
export const USER_HOME_MAX = 50000;       // 正文 5 万字符
const HTML_MAX = 80000;                    // 可视化页面 HTML
const CSS_MAX = 40000;                     // 可视化页面 CSS
const PROJECT_MAX = 300000;                // GrapesJS 工程 JSON（可再编辑）
const IMG_MAX = 500 * 1024;
const IMG_B64_MAX = 700000;
const IMG_COUNT_MAX = 20;                 // 每人的图片上限

function sniff(b) {
  const at = (i, ...sig) => sig.every((v, k) => b[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return '';
}

function isAdmin(env, me) {
  if (!me) return false;
  if (env.DEV_MODE === '1') return true;
  const allow = String(env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return allow.includes(String(me.email).toLowerCase());
}

// 可视化页面只认 HTML/CSS，脚本一律剥掉；要跑脚本用 Markdown 里的 html/js 沙盒块
function sanitizeHtml(s) {
  return String(s || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son\w+\s*=\s*'[^']*'/gi, '')
    .replace(/\son\w+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function homeOut(row, withProject) {
  if (!row) {
    const empty = { md: '', html: '', css: '', status: 'draft', reason: '', updated_at: 0, reviewed_at: null };
    if (withProject) empty.project = '';
    return empty;
  }
  const out = {
    md: row.md || '', html: row.html || '', css: row.css || '',
    status: row.status, reason: row.reason, updated_at: row.updated_at, reviewed_at: row.reviewed_at || null,
  };
  if (withProject) out.project = row.project || '';
  return out;
}

/* ---------------- 自己 ---------------- */

export async function getMyHome(env, me) {
  const row = await env.DB.prepare('SELECT md, html, css, project, status, reason, updated_at, reviewed_at FROM user_home WHERE user_id = ?').bind(me.id).first();
  return json({ home: homeOut(row, true) });
}

export async function saveMyHome(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const md = String(b.md ?? '');
  if (md.length > USER_HOME_MAX) return err('主页内容太长了（5 万字以内）', 400);
  let html = '', css = '', project = '';
  if (b.builder && typeof b.builder === 'object') {
    html = sanitizeHtml(String(b.builder.html || ''));
    css = String(b.builder.css || '');
    project = JSON.stringify(b.builder.project || {});
    if (html.length > HTML_MAX || css.length > CSS_MAX) return err('可视化页面太大了，删掉一些组件再存', 400);
    if (project.length > PROJECT_MAX) return err('可视化工程数据太大，删掉一些组件再存', 400);
  }
  const t = now();
  await env.DB.prepare(`INSERT INTO user_home (user_id, md, html, css, project, status, reason, created_at, updated_at, reviewed_at, reviewed_by)
      VALUES (?, ?, ?, ?, ?, 'approved', '', ?, ?, ?, 'self')
      ON CONFLICT(user_id) DO UPDATE SET
        md = excluded.md, html = excluded.html, css = excluded.css, project = excluded.project,
        status = 'approved', reason = '', updated_at = excluded.updated_at,
        reviewed_at = excluded.reviewed_at, reviewed_by = 'self'`)
    .bind(me.id, md, html, css, project, t, t, t).run();
  await audit(env, me.id, 'user_home_save', String(md.length + html.length));
  return json({ ok: true, status: 'approved', updated_at: t });
}

export async function deleteMyHome(env, me) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_home_images WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM user_home WHERE user_id = ?').bind(me.id),
  ]);
  await audit(env, me.id, 'user_home_delete', null);
  return json({ ok: true });
}

export async function uploadMyHomeImage(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const type = String(b.type || '').toLowerCase();
  if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return err('只支持 png / jpg / webp / gif', 400);
  const data = String(b.data || '');
  if (!data) return err('没有图片内容', 400);
  if (data.length > IMG_B64_MAX) return err('图片太大了（500KB 以内）', 400);
  let bytes;
  try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { return err('图片数据坏了', 400); }
  if (bytes.length > IMG_MAX) return err('图片太大了（500KB 以内）', 400);
  const real = sniff(bytes);
  if (!real) return err('这不是有效的 png / jpg / webp / gif 图片', 400);
  const n = (await env.DB.prepare('SELECT COUNT(*) n FROM user_home_images WHERE user_id = ?').bind(me.id).first('n')) || 0;
  if (n >= IMG_COUNT_MAX) return err(`图片最多 ${IMG_COUNT_MAX} 张，删掉旧图或改用外链`, 400);
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO user_home_images (id, user_id, mime, size, b64, created_at) VALUES (?,?,?,?,?,?)')
    .bind(id, me.id, real, bytes.length, data, now()).run();
  return json({ ok: true, id, url: `/api/u/${me.id}/home/img/${id}` });
}

/* ---------------- 公开读取 ---------------- */

export async function userHomePublic(req, env, userId) {
  const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
  if (!u || u.status === 'deleted' || u.status === 'banned') return err('not found', 404);
  const me = await currentUser(req, env).catch(() => null);
  const owner = me && me.id === userId;
  const admin = isAdmin(env, me);
  const row = await env.DB.prepare('SELECT md, html, css, status, reason, updated_at FROM user_home WHERE user_id = ?').bind(userId).first();
  const visible = row && (row.status === 'approved' || owner || admin);
  const user = {
    id: u.id, uid: u.uid || '', handle: u.handle || '', nickname: u.nickname, city: u.city,
    bio: (owner || admin || u.reviewed) ? (u.bio || '') : '',
  };
  const profile = await profileView(req, env, u, me);
  return json({
    user,
    profile,
    owner: !!owner,
    home: visible ? { md: row.md, html: row.html, css: row.css, status: row.status, updated_at: row.updated_at } : null,
  });
}

export async function userHomeImage(req, env, userId, imgId) {
  const row = await env.DB.prepare('SELECT mime, b64 FROM user_home_images WHERE id = ? AND user_id = ?').bind(imgId, userId).first();
  if (!row) return err('not found', 404);
  const page = await env.DB.prepare('SELECT status FROM user_home WHERE user_id = ?').bind(userId).first();
  const u = await env.DB.prepare('SELECT status FROM users WHERE id = ?').bind(userId).first();
  const me = await currentUser(req, env).catch(() => null);
  const owner = me && me.id === userId;
  const admin = isAdmin(env, me);
  const gone = !u || u.status === 'deleted' || u.status === 'banned';
  if (gone && !owner && !admin) return err('not found', 404);
  const open = page && page.status === 'approved';
  if (!open && !owner && !admin) return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, {
    headers: {
      'content-type': row.mime,
      'cache-control': open ? 'public, max-age=31536000, immutable' : 'private, no-store',
    },
  });
}

/* ---------------- 后台审核 ---------------- */

export async function listHomes(env, url) {
  const status = url.searchParams.get('status') || 'all';
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const per = 20;
  const where = ['approved', 'rejected', 'hidden'].includes(status) ? 'AND h.status = ?' : '';
  const params = where ? [status] : [];
  const rows = await env.DB.prepare(`SELECT h.user_id, h.md, h.html, h.css, h.status, h.reason, h.updated_at, h.reviewed_at,
      u.nickname, u.email, u.status AS user_status
    FROM user_home h JOIN users u ON u.id = h.user_id
    WHERE 1=1 ${where} ORDER BY h.updated_at DESC LIMIT ? OFFSET ?`)
    .bind(...params, per + 1, (page - 1) * per).all();
  const list = rows.results.slice(0, per).map(r => ({
    user_id: r.user_id, nickname: r.nickname, email: r.email, user_status: r.user_status,
    md: r.md, html: r.html, css: r.css, status: r.status, reason: r.reason, updated_at: r.updated_at, reviewed_at: r.reviewed_at,
  }));
  return json({ list, page, hasMore: rows.results.length > per });
}

export async function reviewHome(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const userId = String(b.user_id || '');
  if (!/^[a-f0-9]{32}$/.test(userId)) return err('用户不对', 400);
  const row = await env.DB.prepare('SELECT user_id FROM user_home WHERE user_id = ?').bind(userId).first();
  if (!row) return err('这个用户还没写过主页', 404);
  const approve = b.approve === true;
  const reason = String(b.reason ?? '').trim().slice(0, 200);
  const t = now();
  await env.DB.prepare("UPDATE user_home SET status = ?, reason = ?, reviewed_at = ?, reviewed_by = ? WHERE user_id = ?")
    .bind(approve ? 'approved' : 'rejected', approve ? '' : reason, t, who, userId).run();
  await audit(env, who, approve ? 'user_home_approve' : 'user_home_reject', userId);
  return json({ ok: true, status: approve ? 'approved' : 'rejected' });
}

export async function deleteHome(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const userId = String(b.user_id || '');
  if (!/^[a-f0-9]{32}$/.test(userId)) return err('用户不对', 400);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_home_images WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM user_home WHERE user_id = ?').bind(userId),
  ]);
  await audit(env, who, 'user_home_delete', userId);
  return json({ ok: true });
}
