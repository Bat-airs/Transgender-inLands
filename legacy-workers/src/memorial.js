import { json, err, now, uid, audit } from './lib.js';

// 纪念墙：匿名名录之外单独公示的逝者，只给看和后台维护，不做用户投稿。

const LIMITS = { name: 40, years: 80, city: 20, note: 600 };
const IMG_MAX = 500 * 1024;
const IMG_B64_MAX = 700000;

function sniff(b) {
  const at = (i, ...sig) => sig.every((v, k) => b[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return '';
}

function clean(b, cur = {}) {
  const out = {};
  out.name = String(b.name ?? cur.name ?? '').trim();
  if (!out.name) return { error: '姓名不能为空' };
  if (out.name.length > LIMITS.name) return { error: `姓名最多 ${LIMITS.name} 字` };

  // 生卒年是自由文本，不限定年份范围：今年、上月走的也该写得进来。
  out.years = String(b.years ?? cur.years ?? '').trim();
  if (out.years.length > LIMITS.years) return { error: `生卒年最多 ${LIMITS.years} 字` };

  out.city = String(b.city ?? cur.city ?? '').trim();
  if (out.city.length > LIMITS.city) return { error: `城市最多 ${LIMITS.city} 字` };

  out.note = String(b.note ?? cur.note ?? '').trim();
  if (out.note.length > LIMITS.note) return { error: `纪念语最多 ${LIMITS.note} 字` };

  // 照片存 memorial_images 的 id，空串表示没有照片
  out.photo = String(b.photo ?? cur.photo ?? '').trim();
  if (out.photo && !/^[a-f0-9]{32}$/.test(out.photo)) return { error: '照片参数不对，重新上传一次' };

  out.sort = Number(b.sort ?? cur.sort ?? 0);
  if (!Number.isInteger(out.sort) || out.sort < -9999 || out.sort > 9999) return { error: '排序要是 -9999 到 9999 的整数' };

  out.visible = (b.visible ?? cur.visible ?? 1) ? 1 : 0;
  return { values: out };
}

const COLS = 'id, name, years, city, note, photo, sort, visible, created_at, updated_at';

const outRow = r => ({ ...r, photoUrl: r.photo ? `/api/memorials/img/${r.photo}` : '' });

async function delPhoto(env, id) {
  if (id) await env.DB.prepare('DELETE FROM memorial_images WHERE id = ?').bind(id).run();
}

export async function publicMemorials(env) {
  const rows = await env.DB.prepare(`SELECT ${COLS} FROM memorials WHERE visible = 1 ORDER BY sort ASC, created_at ASC`).all();
  return json({ items: rows.results.map(outRow) });
}

export async function adminListMemorials(env) {
  const rows = await env.DB.prepare(`SELECT ${COLS} FROM memorials ORDER BY sort ASC, created_at ASC`).all();
  return json({ items: rows.results.map(outRow) });
}

// 照片跟着纪念墙公开；id 随机不可猜，只读
export async function publicMemorialImage(env, id) {
  if (!/^[a-f0-9]{32}$/.test(String(id || ''))) return err('not found', 404);
  const row = await env.DB.prepare('SELECT mime, b64 FROM memorial_images WHERE id = ?').bind(id).first();
  if (!row) return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, { headers: { 'content-type': row.mime, 'cache-control': 'public, max-age=31536000, immutable', 'x-robots-tag': 'noindex' } });
}

// 后台传照片：前端 canvas 压成 JPEG 后发 base64
export async function uploadMemorialImage(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const data = String(b.data || '').replace(/^data:image\/[a-z+]+;base64,/, '');
  if (!data) return err('没有图片内容', 400);
  if (data.length > IMG_B64_MAX) return err('照片太大了（500KB 以内）', 400);
  let bytes;
  try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { return err('图片数据坏了', 400); }
  if (bytes.length > IMG_MAX) return err('照片太大了（500KB 以内）', 400);
  if (!sniff(bytes)) return err('这不是有效的 png / jpg / webp / gif 图片', 400);
  const id = uid();
  await env.DB.prepare('INSERT INTO memorial_images (id, mime, size, b64, created_at) VALUES (?,?,?,?,?)')
    .bind(id, sniff(bytes), bytes.length, data, now()).run();
  await audit(env, who, 'memorial_img_upload', id);
  return json({ ok: true, id, url: `/api/memorials/img/${id}` });
}

export async function saveMemorial(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '').trim();

  if (id) {
    const cur = await env.DB.prepare(`SELECT ${COLS} FROM memorials WHERE id = ?`).bind(id).first();
    if (!cur) return err('这条纪念不存在', 404);
    const c = clean(b, cur);
    if (c.error) return err(c.error);
    const v = c.values;
    if (v.photo && v.photo !== cur.photo) {
      const img = await env.DB.prepare('SELECT id FROM memorial_images WHERE id = ?').bind(v.photo).first();
      if (!img) return err('照片没传上来，重新选一次图片', 400);
    }
    await env.DB.prepare('UPDATE memorials SET name=?, years=?, city=?, note=?, photo=?, sort=?, visible=?, updated_at=? WHERE id=?')
      .bind(v.name, v.years, v.city, v.note, v.photo, v.sort, v.visible, now(), id).run();
    if (cur.photo && cur.photo !== v.photo) await delPhoto(env, cur.photo);
    await audit(env, who, 'memorial_update', id);
    return json({ ok: true, id });
  }

  const c = clean(b);
  if (c.error) return err(c.error);
  const v = c.values;
  if (v.photo) {
    const img = await env.DB.prepare('SELECT id FROM memorial_images WHERE id = ?').bind(v.photo).first();
    if (!img) return err('照片没传上来，重新选一次图片', 400);
  }
  const newId = uid();
  const t = now();
  await env.DB.prepare('INSERT INTO memorials (id, name, years, city, note, photo, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(newId, v.name, v.years, v.city, v.note, v.photo, v.sort, v.visible, t, t).run();
  await audit(env, who, 'memorial_create', newId);
  return json({ ok: true, id: newId });
}

export async function deleteMemorial(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '').trim();
  if (!id) return err('缺少 id');
  const cur = await env.DB.prepare('SELECT id, photo FROM memorials WHERE id = ?').bind(id).first();
  if (!cur) return err('这条纪念不存在', 404);
  await env.DB.prepare('DELETE FROM memorials WHERE id = ?').bind(id).run();
  await delPhoto(env, cur.photo);
  await audit(env, who, 'memorial_delete', id);
  return json({ ok: true });
}
