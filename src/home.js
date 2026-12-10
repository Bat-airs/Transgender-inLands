import { json, err, now, audit } from './lib.js';
import { getSiteConfig } from './site.js';

// 主页正文（Markdown）在 site_config.home_md；图片单独存 D1 小表。
export const HOME_MAX = 100000;          // 正文上限 10 万字符
const IMG_MAX = 500 * 1024;              // 单图上限 500KB
const IMG_B64_MAX = 700000;

export async function publicHome(env) {
  const cfg = await getSiteConfig(env);
  return json({ md: cfg.home_md || '' });
}

export async function saveHome(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const md = String(b.md ?? '');
  if (md.length > HOME_MAX) return err('主页内容太长了（10 万字以内）', 400);
  const t = now();
  await env.DB.prepare(
    'INSERT INTO site_config (k, v, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_by=excluded.updated_by, updated_at=excluded.updated_at'
  ).bind('home_md', md, who, t).run();
  await audit(env, who, 'site_config', 'home_md');
  return json({ ok: true, md });
}

function sniff(b) {
  const at = (i, ...sig) => sig.every((v, k) => b[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return '';
}

export async function uploadHomeImage(req, env, who) {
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
  const id = [...crypto.getRandomValues(new Uint8Array(16))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO home_images (id, mime, size, b64, created_at, created_by) VALUES (?,?,?,?,?,?)')
    .bind(id, real, bytes.length, data, now(), who).run();
  return json({ ok: true, id, url: `/api/home/img/${id}` });
}

export async function homeImage(env, id) {
  const row = await env.DB.prepare('SELECT mime, b64 FROM home_images WHERE id = ?').bind(id).first();
  if (!row) return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, {
    headers: { 'content-type': row.mime, 'cache-control': 'public, max-age=31536000, immutable' },
  });
}
