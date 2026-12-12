import { now, json, err, CITIES, INTENTS, GENDERS, hasBannedWord, audit, jsonList, normContacts, normContactType, CONTACT_TYPES } from './lib.js';
import { verifyGateToken, hasGatePass } from './quizbank.js';
import { currentUser } from './auth.js';
import { relation } from './friends.js';

const PAGE = 20;

const GENDER_KEYS = Object.keys(GENDERS);
const VIS = new Set(['public', 'hidden']);

export function isAdmin(env, me) {
  if (!me) return false;
  // 只认显式白名单：DEV_MODE 下所有人是「开发管理员」会让本地隐私测试全失真
  const allow = String(env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return allow.includes(String(me.email).toLowerCase());
}

const str = (v, max) => String(v ?? '').trim().slice(0, max);
// 按码点截断，别把多码点表情（🏳️‍⚧️）切成半个
const strChars = (v, max) => [...String(v ?? '').trim()].slice(0, max).join('');

function validBirthday(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return false;
  if (y < 1930 || y > new Date().getUTCFullYear()) return false;
  return dt.getTime() <= Date.now();
}

function validHrtStart(s) {
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2];
  if (y < 1970 || y > new Date().getUTCFullYear() || mo < 1 || mo > 12) return false;
  return Date.UTC(y, mo - 1, 1) <= Date.now();
}

export function publicMe(u) {
  return {
    id: u.id, uid: u.uid || '', handle: u.handle || '', email: u.email, nickname: u.nickname, city: u.city, contact_type: u.contact_type,
    contact_value: u.contact_value, contact_visibility: u.contact_visibility,
    contacts: normContacts(u.contacts, u.contact_type, u.contact_value),
    bio: u.bio || '', intent: jsonList(u.intent), status: u.status,
    reviewed: !!u.reviewed, panic: !!u.panic, consented: !!u.consent_at,
    created_at: u.created_at,
    region: u.region || '', district: u.district || '',
    gender: u.gender || '', gender_label: GENDERS[u.gender] || '', gender_vis: u.gender_vis || 'public',
    birthday: u.birthday || '', birthday_vis: u.birthday_vis || 'hidden',
    hrt_start: u.hrt_start || '', hrt_vis: u.hrt_vis || 'public',
    twitter: u.twitter || '', twitter_vis: u.twitter_vis || 'hidden',
    album_vis: u.album_vis || 'hidden',
    avatar_url: u.avatar_id ? `/api/u/${u.id}/img/${u.avatar_id}` : '',
  };
}

export async function updateProfile(req, env, me) {
  const b = await req.json().catch(() => ({}));

  // 没传的字段保留原值，老前端只传部分字段时不会被清空
  const pick = (k, cur = '') => (b[k] === undefined ? String(cur ?? '') : String(b[k] ?? ''));
  const pickVis = k => {
    if (b[k] === undefined) return me[k] || 'public';
    return VIS.has(b[k]) ? b[k] : null;
  };

  const nickname = strChars(pick('nickname', me.nickname), 20);
  const city = String(b.city === undefined ? me.city : (b.city || ''));
  const region = str(pick('region', me.region), 20);
  const district = str(pick('district', me.district), 20);
  const gender = str(pick('gender', me.gender), 8);
  const gender_vis = pickVis('gender_vis');
  const birthday = str(pick('birthday', me.birthday), 10);
  const birthday_vis = pickVis('birthday_vis');
  const hrt_start = str(pick('hrt_start', me.hrt_start), 7);
  const hrt_vis = pickVis('hrt_vis');
  let twitter = str(pick('twitter', me.twitter), 20).replace(/^@+/, '');
  const twitter_vis = pickVis('twitter_vis');
  const album_vis = pickVis('album_vis');
  // handle 英文开头、区分大小写；没传就保留原值
  const handleRaw = b.handle === undefined ? String(me.handle || '') : String(b.handle ?? '').trim();
  if (handleRaw.length > 20) return err('用户名最多 20 位');
  const handle = handleRaw;
  // handle 一经设定就锁死，本人也不能改
  if (me.handle && handle !== me.handle) {
    return err('用户名一经设定就不能再改了', 403);
  }

  // 优先用 contacts 数组；老前端只传 type/value 时兼容成一条
  let contacts;
  if (Array.isArray(b.contacts)) {
    contacts = normContacts(JSON.stringify(b.contacts), '', '');
  } else {
    const t = normContactType(b.contact_type === undefined ? me.contact_type : b.contact_type);
    const v = str(b.contact_value === undefined ? me.contact_value : b.contact_value, 64);
    contacts = normContacts(me.contacts, t, v);
  }
  const contact_type = contacts[0] ? contacts[0].type : '';
  const contact_value = contacts[0] ? contacts[0].value : '';
  const visibility = b.contact_visibility === undefined
    ? me.contact_visibility
    : (b.contact_visibility === 'public' ? 'public' : 'request');
  const bio = str(b.bio === undefined ? me.bio : b.bio, 300);
  const intent = (Array.isArray(b.intent) ? b.intent : jsonList(me.intent)).filter(k => k in INTENTS);

  if (!nickname) return err('起个昵称吧');
  // 城市 / 联系方式 / 公开同意这三条只是「加好友」的门槛（friends.js:46 按 reviewed 卡），
  // 不是保存资料的硬闸。页面顶部那张卡写的就是「加好友的必填项」，所以这里一条都不能拦保存 ——
  // 否则新人只填个昵称点保存就被 400，而错误落在按钮右边、还在屏幕外，看起来就是「点了没反应」。
  // 城市填了才校验合法性；留空就是「暂不填」，加好友条件里会显示未满足。
  if (city && !CITIES.includes(city)) return err('城市不在列表里');

  // 新字段校验
  if ([gender_vis, birthday_vis, hrt_vis, twitter_vis, album_vis].some(v => v === null)) return err('可见性参数不对');
  if (gender && !GENDER_KEYS.includes(gender)) return err('性别选项不对');
  if (birthday && !validBirthday(birthday)) return err('出生日期不对（格式 YYYY-MM-DD，且不能是未来日期）');
  if (hrt_start && !validHrtStart(hrt_start)) return err('HRT 开始时间不对（格式 YYYY-MM，且不能是未来）');
  if (twitter && !/^[A-Za-z0-9_]{1,15}$/.test(twitter)) return err('推特用户名不对（不含 @，1–15 位字母、数字或下划线）');
  if (handle && !/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(handle)) return err('用户名要以英文字母开头，3–20 位，只能用字母、数字、下划线');
  if (region && !/^[\u4e00-\u9fa5A-Za-z0-9 ·\-]+$/.test(region)) return err('城市名请用中文或字母');
  if (district && !/^[\u4e00-\u9fa5A-Za-z0-9 ·\-]+$/.test(district)) return err('区县名请用中文或字母');
  if ([nickname, bio, contact_value, region, district, twitter].some(hasBannedWord)) {
    return err('资料里有站规禁止的内容（代购、中介、付费等），改一下再提交');
  }
  const customTypes = contacts.map(c => c.type).filter(t => !CONTACT_TYPES[t]);
  if (customTypes.some(hasBannedWord)) return err('联系方式名称里有站规禁止的内容，改一下再提交');
  // handle 全站唯一，区分大小写：SQLite 默认 BINARY 比较，Bat 和 bat 是两个
  if (handle) {
    const taken = await env.DB.prepare('SELECT 1 x FROM users WHERE handle = ? AND id <> ?').bind(handle, me.id).first();
    if (taken) return err('这个用户名已经有人用了，换一个');
  }

  // 首次注册（还没昵称）必须先过准入卷，之后编辑资料不再要求。
  // 令牌只活 30 分钟，再查一次库里的通过记录，别让人换标签页就被要求重答。
  if (!me.nickname && !(await verifyGateToken(env, me.id, b.gate)) && !(await hasGatePass(env, me.id))) {
    return err('先通过 5 道准入测试，再填资料', 403);
  }

  const changed = [
    ['nickname', nickname, me.nickname], ['handle', handle, me.handle || ''], ['city', city, me.city], ['region', region, me.region],
    ['district', district, me.district], ['contact_value', contact_value, me.contact_value],
    ['contacts', JSON.stringify(contacts), me.contacts || '[]'],
    ['bio', bio, me.bio || ''], ['gender', gender, me.gender], ['birthday', birthday, me.birthday],
    ['hrt_start', hrt_start, me.hrt_start], ['twitter', twitter, me.twitter],
    ['gender_vis', gender_vis, me.gender_vis], ['birthday_vis', birthday_vis, me.birthday_vis],
    ['hrt_vis', hrt_vis, me.hrt_vis], ['twitter_vis', twitter_vis, me.twitter_vis],
    ['album_vis', album_vis, me.album_vis], ['contact_visibility', visibility, me.contact_visibility],
  ].some(([, a, c]) => String(a ?? '') !== String(c ?? ''));
  // 关键字段改了就重新进审核队列
  const reviewed = changed ? 0 : me.reviewed;
  await env.DB.prepare(`UPDATE users SET nickname=?, handle=?, city=?, region=?, district=?, contact_type=?, contact_value=?, contacts=?,
      contact_visibility=?, bio=?, intent=?, gender=?, gender_vis=?, birthday=?, birthday_vis=?,
      hrt_start=?, hrt_vis=?, twitter=?, twitter_vis=?, album_vis=?, reviewed=?, status='active',
      consent_at=COALESCE(consent_at, ?) WHERE id=?`)
    .bind(nickname, handle, city, region, district, contact_type, contact_value, JSON.stringify(contacts), visibility, bio,
      JSON.stringify(intent), gender, gender_vis, birthday, birthday_vis, hrt_start, hrt_vis,
      twitter, twitter_vis, album_vis, reviewed, now(), me.id).run();
  await audit(env, me.id, 'profile_update', null);
  return json({ ok: true, reviewed: !!reviewed });
}

/* ---------------- 头像 / 相册 ---------------- */

const IMG_MAX = 500 * 1024;
const IMG_B64_MAX = 720000;
export const ALBUM_MAX = 9;

function sniff(b) {
  const at = (i, ...sig) => sig.every((v, k) => b[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return '';
}

const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');

export async function uploadProfileImage(req, env, me, kind) {
  if (kind !== 'avatar' && kind !== 'album') return err('图片类型不对', 400);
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

  if (kind === 'album') {
    const n = (await env.DB.prepare("SELECT COUNT(*) n FROM profile_images WHERE user_id = ? AND kind = 'album'").bind(me.id).first('n')) || 0;
    if (n >= ALBUM_MAX) return err(`相册最多 ${ALBUM_MAX} 张，删掉旧的再传`, 400);
  }

  const id = newId();
  const t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO profile_images (id, user_id, kind, mime, size, b64, created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(id, me.id, kind, real, bytes.length, data, t),
    ...(kind === 'avatar' ? [
      env.DB.prepare('UPDATE users SET avatar_id = ? WHERE id = ?').bind(id, me.id),
      env.DB.prepare("DELETE FROM profile_images WHERE user_id = ? AND kind = 'avatar' AND id != ?").bind(me.id, id),
    ] : []),
    // 换图也算改资料，要重新审核
    env.DB.prepare('UPDATE users SET reviewed = 0 WHERE id = ?').bind(me.id),
  ]);
  await audit(env, me.id, kind === 'avatar' ? 'avatar_update' : 'album_add', id);
  return json({ ok: true, id, url: `/api/u/${me.id}/img/${id}`, reviewed: false });
}

export async function deleteProfileImage(env, me, imgId, kind) {
  if (kind !== 'avatar' && kind !== 'album') return err('图片类型不对', 400);
  const row = await env.DB.prepare('SELECT id, kind FROM profile_images WHERE id = ? AND user_id = ?').bind(imgId, me.id).first();
  if (!row || row.kind !== kind) return err('图片不存在', 404);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM profile_images WHERE id = ?').bind(imgId),
    ...(kind === 'avatar' ? [env.DB.prepare("UPDATE users SET avatar_id = '' WHERE id = ? AND avatar_id = ?").bind(me.id, imgId)] : []),
  ]);
  await audit(env, me.id, kind === 'avatar' ? 'avatar_remove' : 'album_remove', imgId);
  return json({ ok: true });
}

export async function profileImage(req, env, userId, imgId) {
  const img = await env.DB.prepare('SELECT kind, mime, b64 FROM profile_images WHERE id = ? AND user_id = ?').bind(imgId, userId).first();
  if (!img) return err('not found', 404);
  const me = await currentUser(req, env).catch(() => null);
  const u = await env.DB.prepare('SELECT status, reviewed, album_vis FROM users WHERE id = ?').bind(userId).first();
  const owner = !!me && me.id === userId;
  const admin = isAdmin(env, me);
  const gone = !u || u.status === 'deleted' || u.status === 'banned';
  if (gone && !owner && !admin) return err('not found', 404);
  const open = !!(u && u.status === 'active' && u.reviewed === 1);
  const allowed = owner || admin || (!!me && open && (img.kind === 'avatar' || u.album_vis === 'public'));
  if (!allowed) return err('not found', 404);
  let bytes;
  try { bytes = Uint8Array.from(atob(img.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
  return new Response(bytes, {
    headers: {
      'content-type': img.mime,
      'cache-control': (open && !owner) ? 'public, max-age=31536000, immutable' : 'private, no-store',
    },
  });
}

/* ---------------- 公开资料视图 ---------------- */

// 按身份、登录状态、审核状态和字段可见性裁剪出公开资料
export async function profileView(req, env, u, me) {
  const owner = !!me && me.id === u.id;
  const admin = isAdmin(env, me);
  const full = owner || admin;
  const logged = !!me;
  const open = u.status === 'active' && u.reviewed === 1;
  const show = full || (logged && open);
  const pub = k => u[k + '_vis'] === 'public';

  const avatar = u.avatar_id && (full || (logged && open)) ? `/api/u/${u.id}/img/${u.avatar_id}` : '';
  const p = {
    id: u.id, uid: logged ? (u.uid || '') : '', nickname: u.nickname || '', city: u.city || '',
    region: logged ? (u.region || '') : '',
    avatar,
    // 给前端稳定的空值，未登录 / 未过审就显示空白
    bio: '', gender: '', hrt_start: '', birthday: '', twitter: '',
    intent: [], intents: [], album: [],
  };

  if (logged) {
    p.bio = show ? (u.bio || '') : '';
    p.intent = jsonList(u.intent).filter(k => k in INTENTS);
    p.intents = p.intent.map(k => INTENTS[k]);
    p.gender = show && u.gender ? GENDERS[u.gender] : '';
    p.hrt_start = show && u.hrt_vis === 'public' ? (u.hrt_start || '') : '';
    p.twitter = show && pub('twitter') ? (u.twitter || '') : '';
    p.birthday = show && pub('birthday') ? (u.birthday || '') : '';
    p.contact_type = u.contact_type;
    p.contact_visibility = u.contact_visibility;
    p.reviewed = !!u.reviewed;
    p.status = u.status;
    p.album_vis = full ? (u.album_vis || 'hidden') : (u.album_vis === 'public' ? 'public' : 'hidden');
  }

  if (full) {
    p.gender_raw = u.gender || '';
    p.gender_label = GENDERS[u.gender] || '';
    p.gender_vis = u.gender_vis || 'public';
    p.birthday_raw = u.birthday || '';
    p.birthday_vis = u.birthday_vis || 'hidden';
    p.hrt_start_raw = u.hrt_start || '';
    p.hrt_vis = u.hrt_vis || 'public';
    p.twitter_raw = u.twitter || '';
    p.twitter_vis = u.twitter_vis || 'hidden';
    p.region_raw = u.region || '';
    p.district_raw = u.district || '';
    p.album_vis = u.album_vis || 'hidden';
    p.bio = u.bio || '';
    // 本人和管理员看原值，前端用 *_vis 标「仅自己可见」
    p.gender = GENDERS[u.gender] || '';
    p.hrt_start = u.hrt_start || '';
    p.birthday = u.birthday || '';
    p.twitter = u.twitter || '';
    p.intent = jsonList(u.intent).filter(k => k in INTENTS);
    p.intents = p.intent.map(k => INTENTS[k]);
  }

  // 相册：本人和管理员总能看；其他人要登录、已过审、相册公开
  if (full || (logged && open && u.album_vis === 'public')) {
    const rows = await env.DB.prepare("SELECT id FROM profile_images WHERE user_id = ? AND kind = 'album' ORDER BY created_at").bind(u.id).all();
    p.album = rows.results.map(r => ({ id: r.id, url: `/api/u/${u.id}/img/${r.id}` }));
  } else {
    p.album = [];
  }
  // 好友关系：none / outgoing（已申请）/ incoming（对方申请了我）/ friend（已是好友）
  if (logged && !owner) p.rel = await relation(env, me.id, u.id);
  return p;
}

/* ---------------- 名录 ---------------- */

// 按 UID 找人，只回公开卡片，别带内部资料
export async function lookupByUid(req, env, me, url) {
  const u = String(url.searchParams.get('uid') || '').replace(/\s+/g, '');
  if (!/^\d{6,10}$/.test(u)) return err('UID 是 6–10 位数字');
  const row = await env.DB.prepare('SELECT id, uid, nickname, city, avatar_id, status, reviewed FROM users WHERE uid = ?').bind(u).first();
  if (!row) return err('没有找到这个 UID', 404);
  const self = row.id === me.id;
  if (!self && (row.status !== 'active' || row.reviewed !== 1)) return err('没有找到这个 UID', 404);
  if (!self) {
    const b = await env.DB.prepare('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)')
      .bind(me.id, row.id, row.id, me.id).first();
    if (b) return err('没有找到这个 UID', 404);
  }
  return json({
    self,
    rel: self ? 'self' : await relation(env, me.id, row.id),
    user: {
      id: row.id, uid: row.uid, nickname: row.nickname || '', city: row.city || '',
      avatar: row.avatar_id ? `/api/u/${row.id}/img/${row.avatar_id}` : '',
    },
  });
}

// uid / handle → 内部 id；公开接口，未登录也能查审核通过的人
export async function lookupProfile(req, env, me, url) {
  const uidV = String(url.searchParams.get('uid') || '').trim();
  const handleV = String(url.searchParams.get('handle') || '').trim();
  if (!uidV && !handleV) return err('缺少查询参数');
  let row;
  if (uidV) {
    if (!/^\d{1,12}$/.test(uidV)) return err('UID 是数字');
    row = await env.DB.prepare('SELECT id, uid, handle, nickname, status, reviewed FROM users WHERE uid = ?').bind(uidV).first();
  } else {
    if (!/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(handleV)) return err('用户名格式不对', 404);
    row = await env.DB.prepare('SELECT id, uid, handle, nickname, status, reviewed FROM users WHERE handle = ?').bind(handleV).first();
  }
  if (!row) return err('没有找到这个用户', 404);
  const self = me && me.id === row.id;
  if (!self && (row.status !== 'active' || row.reviewed !== 1)) return err('没有找到这个用户', 404);
  return json({ id: row.id, uid: row.uid || '', handle: row.handle || '', nickname: row.nickname || '' });
}

export async function listProfiles(url, env, me) {
  const city = url.searchParams.get('city') || '';
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const params = [];
  let where = "u.status = 'active' AND u.reviewed = 1";
  if (city) { where += ' AND u.city = ?'; params.push(city); }
  if (me) {
    where += ' AND u.id != ? AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?) AND u.id NOT IN (SELECT user_id FROM blocks WHERE blocked_id = ?)';
    params.push(me.id, me.id, me.id);
  }
  const rows = await env.DB.prepare(`SELECT u.id, u.nickname, u.city, u.region, u.bio, u.intent, u.contact_type,
      u.contact_visibility, u.panic, u.last_active_at, u.avatar_id, u.gender, u.gender_vis, u.album_vis
      FROM users u WHERE ${where} ORDER BY COALESCE(u.last_active_at, u.created_at) DESC LIMIT ? OFFSET ?`)
    .bind(...params, PAGE + 1, (page - 1) * PAGE).all();
  const list = rows.results.slice(0, PAGE).map(r => ({
    id: r.id, nickname: r.nickname, city: r.city,
    region: me ? (r.region || '') : '',
    // 未登录只给昵称和城市
    bio: me ? r.bio : null,
    intent: me ? jsonList(r.intent) : [],
    contact_type: me ? r.contact_type : null,
    contact_visibility: me ? r.contact_visibility : null,
    avatar: me && r.avatar_id ? `/api/u/${r.id}/img/${r.avatar_id}` : '',
    gender: me && r.gender_vis === 'public' && r.gender ? GENDERS[r.gender] : '',
    has_album: !!(me && r.album_vis === 'public'),
    offline: !!r.panic,
  }));
  // 直接标出已是好友 / 已申请，前端按钮不用猜
  if (me && list.length) {
    const ids = list.map(p => p.id);
    const ph = ids.map(() => '?').join(',');
    const [fr, pr] = await Promise.all([
      env.DB.prepare(`SELECT friend_id FROM friendships WHERE user_id = ? AND friend_id IN (${ph})`).bind(me.id, ...ids).all(),
      env.DB.prepare(`SELECT to_id FROM friend_requests WHERE from_id = ? AND status = 'pending' AND to_id IN (${ph})`).bind(me.id, ...ids).all(),
    ]);
    const friends = new Set(fr.results.map(x => x.friend_id));
    const pend = new Set(pr.results.map(x => x.to_id));
    for (const p of list) { p.friend = friends.has(p.id); p.pending_friend = pend.has(p.id); }
  }
  return json({ list, page, hasMore: rows.results.length > PAGE, cities: CITIES, intents: INTENTS, genders: GENDERS });
}

export async function deleteMe(env, me) {
  // 加新表时一定要往这个清单里补一行。删号漏表 = 数据残留，
  // 尤其漂流瓶里有见面信息，残留比别的表更糟。
  await env.DB.batch([
    env.DB.prepare('DELETE FROM contact_requests WHERE requester_id = ? OR target_id = ?').bind(me.id, me.id),
    env.DB.prepare('DELETE FROM friend_requests WHERE from_id = ? OR to_id = ?').bind(me.id, me.id),
    env.DB.prepare('DELETE FROM friendships WHERE user_id = ? OR friend_id = ?').bind(me.id, me.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM blocks WHERE user_id = ? OR blocked_id = ?').bind(me.id, me.id),
    env.DB.prepare('DELETE FROM reveal_quota WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM otp_codes WHERE email = ?').bind(me.email),
    env.DB.prepare('DELETE FROM user_home_images WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM user_home WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM profile_images WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM post_images WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM posts WHERE user_id = ?').bind(me.id),
    // 漂流瓶：瓶子、设置、邀约留痕（她发起的和指向她的都删）
    env.DB.prepare('DELETE FROM meet_bottles WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM meet_profiles WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM meet_intents WHERE from_id = ? OR to_id = ?').bind(me.id, me.id),
    // 信誉 / 影子 / 分诊 / 查看记录：删号就该一起消失
    env.DB.prepare('DELETE FROM trust_events WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM trust_score WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM shadow_bans WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM triage_queue WHERE user_id = ?').bind(me.id),
    env.DB.prepare('DELETE FROM contact_views WHERE viewer_id = ? OR target_id = ?').bind(me.id, me.id),
    env.DB.prepare('DELETE FROM report_dups WHERE reporter_id = ? OR target_id = ?').bind(me.id, me.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(me.id),
    // 第三方身份映射一起清，否则同一账号再登录会撞 (provider, provider_uid) 主键，
    // 或者在已删用户上反复失败
    env.DB.prepare('DELETE FROM oauth_identities WHERE user_id = ?').bind(me.id),
  ]);
  await audit(env, null, 'account_delete', me.id);
  return json({ ok: true }, 200, { 'set-cookie': 'sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
}

export async function panic(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const on = b.on !== false;
  const t = now();
  await env.DB.prepare('UPDATE users SET panic = ? WHERE id = ?').bind(on ? 1 : 0, me.id).run();
  // 瓶子跟着下线：不然就是「我以为我消失了，其实我的瓶子还在池子里」。
  // 重新打开时不自动恢复瓶子（她把瓶子撤了就是撤了，避免意外复活）。
  if (on) {
    await env.DB.prepare("UPDATE meet_bottles SET status='hidden' WHERE user_id = ? AND status = 'active'").bind(me.id).run();
  }
  await audit(env, me.id, on ? 'panic_on' : 'panic_off', null);
  return json({ ok: true, panic: on });
}

// 地图用：只给各地区人数，不给任何个人信息
export async function cityStats(env) {
  const rows = await env.DB.prepare("SELECT city, COUNT(*) n FROM users WHERE status = 'active' AND reviewed = 1 GROUP BY city").all();
  const counts = {};
  for (const r of rows.results) counts[r.city] = r.n;
  return json({ counts, cities: CITIES });
}
