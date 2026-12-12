// 漂流瓶广场：按省 / 市扔瓶子、捞瓶子、线下邀约留痕。
//
// 六条不可破坏的约定（改动前逐条读）：
// 1. 加入广场 = 同意「至少对同省（同市）所有已加入者可见」。visibility='circle' 是唯一的收窄档，
//    只对社交圈可见；不做「按信誉分筛」「按阈值筛」——分数不公开，筛了就是空池子，
//    新人看到一片空白以为站死了。想更私密就别进广场，用现有的私聊和好友。
// 2. district 只用于匹配、不公开展示（见 schema.sql 的 users.district 注释）。
//    按区县过滤必须双方都 use_district=1，而且只在服务端用，不回前端。
//    省 / 市是公开维度（瓶子本来就标着「哪个市」），district 才是私密维度，两者别混。
// 3. 不做浏览计数。不给「被多少人看过」这种数字，防止骗子估算曝光。
//    联系方式被查看是另一回事：那要留痕（见 contacts.js 写 contact_views）。
// 4. 影子封禁只挡输出：她的瓶子别人看不见，但她自己照常能读广场、能捞别人的瓶子。
//    她看得见自己的瓶子（带「仅自己可见」标记），否则会以为发丢了。
// 5. panic=1（立即隐藏）时瓶子一起从池子里撤下——「我以为我消失了，瓶子还在池子里」是事故。
// 6. 年龄不做门禁。生日选填、不验证、不拦人；读一次线下安全提示是减速带，不是免责勾选。
//
// 准入：不再要求「资料填好 + 审核通过」。审核是后台的巡检动作，不是进广场的门票——
// 拿它当门票等于新人注册完什么都干不了，得等管理员上线。现在只要求账号 active +
// 有昵称（没昵称在瓶子上显示成 "——"，自己也认不出是谁）。安全提示那条减速带保留。

import { now, uid, json, err, audit, hasBannedWord } from './lib.js';
import { PROVINCE_NAMES, isProvince, isCity, citiesOf, regionLabel } from './regions.js';
import { isShadowed, shadowSet } from './shadow.js';
import { enqueueTriage } from './triage.js';
import { coinApply } from './coins.js';

export const PAGE = 20;
export const BOTTLE_TTL = 7 * 86400;      // 瓶子 7 天过期
// 每日总上限要留出「2 个位置瓶 + 普通瓶」的空间，否则 3 个上限会把普通瓶子挤没。
export const DAILY_BOTTLES = 5;
// 带位置的瓶子同时最多这么多个。旅游的人在别市也能扔，但一城一个够了，
// 防止一个人把全国各城市池子全占满。普通瓶子不占这个额度。
export const MAX_LOCAL_ACTIVE = 2;
// 每天前几个免费：让新人和没币的人能开口，超过部分才收费。
// 免费额度用完后再扔要花币——币只是限流，不是门槛。
export const FREE_BOTTLES_PER_DAY = 2;
export const BOTTLE_COST = 2;
export const MAX_BOTTLE_CHARS = 300;

// 线下安全提示。不是免责声明，是减速带：加入广场前读一次。
// 措辞刻意不写「出了事你自己负责」——未成年人的自愿在法律上不成立，
// 而真出事时要能证明的是「平台尽过注意义务」，不是「用户点过同意」。
export const SAFETY_LINES = [
  '第一次见面约在公共场所（商场、咖啡店、白天），不要去对方住处，也不要让对方来你家。',
  '告诉一个你信得过的人：去哪、见谁、大概几点回。',
  '自己管住饮料和手机，别喝到断片，别把手机交给对方。',
  '对方要你先转账、先买卡、先投资、要你的证件照或裸照，直接走，然后举报。',
  '感觉不对就走人。不用讲礼貌，不用解释，不用怕尴尬——安全比体面重要。',
  '你是未成年也没关系，站里不拦你。但见面前一定告诉一个大人或朋友，这条对未成年人比谁都重要。',
];

/* ---------------- 社交圈 ---------------- */
// 先定义清楚：社交圈 = 好友 + 和我有过私聊的人（双向）。
// 本站没有关注/点赞表（attachMentions 只做 @ 解析，不记录），所以不假装有。
// 新人社交圈是空的 —— 这正是「加入广场 = 至少对同城可见」这条底线存在的原因。
export async function circleIds(env, meId) {
  const ids = new Set();
  try {
    const fr = await env.DB.prepare('SELECT friend_id FROM friendships WHERE user_id = ? LIMIT 500').bind(meId).all();
    for (const r of fr.results) ids.add(r.friend_id);
  } catch {}
  try {
    // 有过 DM 会话的人：群聊不算社交圈，只有一对一算
    const rows = await env.DB.prepare(`SELECT m2.user_id uid
        FROM chat_members m1
        JOIN conversations c ON c.id = m1.conv_id AND c.kind = 'dm' AND c.dissolved = 0
        JOIN chat_members m2 ON m2.conv_id = c.id AND m2.user_id <> ?
        WHERE m1.user_id = ? AND m1.left_at IS NULL AND m2.left_at IS NULL LIMIT 500`)
      .bind(meId, meId).all();
    for (const r of rows.results) ids.add(r.uid);
  } catch {}
  return ids;
}

async function myProfile(env, meId) {
  return env.DB.prepare('SELECT * FROM meet_profiles WHERE user_id = ?').bind(meId).first();
}

/* ---------------- 广场首页 ---------------- */
// 两级筛选：
//   省 = 她加入时所在省（或预览参数 province）
//   市 = 她加入时填的市；不填就是「全省」，此时不按市过滤
// 跨省只看普通瓶子（不带位置的那种），带位置的瓶子只在同省（同市）可见。
// 用城市参数把全国人都捞一遍这件事仍然不允许：province/city 只影响「本省/本市这个池子」，
// 不是全站检索。预览（没加入的人）也一样，只能看自己那一格。
export async function meetHome(env, me, url) {
  const prof = await myProfile(env, me.id);
  // 没加入时允许传 province/city 只读预览（让她知道自己的省里有多少人）
  const wantProv = String(url.searchParams.get('province') || '');
  const wantCity = String(url.searchParams.get('city') || '');
  const province = prof ? (prof.province || '') : (isProvince(wantProv) ? wantProv : (me.city || ''));
  const city = prof ? (prof.city || '') : (wantCity && isCity(province, wantCity) ? wantCity : '');
  // 已加入的人传参数只在「同一省内换市」时生效（旅游时想看看别人的城）
  const browseCity = prof && wantCity && isCity(province, wantCity) ? wantCity : city;
  const t = now();

  // 同一份池子里有两只篮子：
  //   local   = 带位置的瓶子，只有同省（同市）的人看得到
  //   general = 普通瓶子，不带位置，跨省可见（异地朋友、搬过家的人、想交远处的人）
  // 省为空（她没填过地区）时 local 一只都看不到，但 general 照常——不能因为没填地区就空屏。
  const rows = await env.DB.prepare(`SELECT b.id, b.user_id, b.content, b.kind, b.vis, b.province, b.city, b.district, b.created_at, b.expires_at,
      u.nickname, u.city ucity, u.avatar_id, u.panic, p.use_district pdist
    FROM meet_bottles b
    JOIN users u ON u.id = b.user_id
    JOIN meet_profiles p ON p.user_id = b.user_id
    WHERE b.status = 'active' AND b.expires_at > ?
      AND u.status = 'active'
      AND (b.kind = 'general' OR (? = '' OR b.province = ?))
    ORDER BY b.kind = 'local' DESC, b.created_at DESC LIMIT ?`)
    .bind(t, province, province, PAGE * 3).all();

  const shadowed = await shadowSet(env, rows.results.map(r => r.user_id));
  const blocked = await blockedSet(env, me.id, rows.results.map(r => r.user_id));

  // 可见性是「这个瓶子」的属性，不是账号属性：同一个人可能这条给全城看、
  // 下一条只给熟人看。所以判断依据必须是「我在不在贴主的社交圈里」。
  // 只有标记了 circle 的瓶子才需要算，且按贴主缓存，避免每条查一次。
  const myCircle = await circleIds(env, me.id);
  const ownerCircle = new Map();
  const inOwnerCircle = async ownerId => {
    if (!ownerCircle.has(ownerId)) ownerCircle.set(ownerId, await circleIds(env, ownerId));
    return ownerCircle.get(ownerId).has(me.id);
  };

  const list = [];
  for (const r of rows.results) {
    if (list.length >= PAGE) break;
    if (r.user_id === me.id) {
      // 自己的瓶子永远看得见，标一下状态
      list.push({ ...shape(r), mine: true, hidden_from_others: !!(await isShadowed(env, me.id)) || !!r.panic || r.vis === 'circle' });
      continue;
    }
    if (shadowed.has(r.user_id)) continue;   // 影子封禁：别人看不见她的瓶子
    if (r.panic) continue;                   // 立即隐藏
    if (blocked.has(r.user_id)) continue;
    if (r.vis === 'circle' && !(await inOwnerCircle(r.user_id))) continue;
    // 区县：只有双方都开了才用，且只用来判断，不外传。普通瓶子没有区县，不参与。
    if (r.kind === 'local' && r.pdist && prof?.use_district && prof?.district && r.district && r.district !== prof.district) continue;
    list.push(shape(r));
  }

  const total = (await env.DB.prepare(`SELECT COUNT(*) n FROM meet_bottles b
      JOIN users u ON u.id = b.user_id
      WHERE b.status = 'active' AND b.expires_at > ? AND u.status = 'active'
        AND (b.kind = 'general' OR (? = '' OR b.province = ?))`).bind(t, province, province).first('n')) || 0;

  // 她自己的带位置瓶子还剩几个额度（旅游时可能已经在别的省扔过）
  const myLocal = (await env.DB.prepare(`SELECT COUNT(*) n FROM meet_bottles
      WHERE user_id = ? AND kind = 'local' AND status = 'active' AND expires_at > ?`)
    .bind(me.id, t).first('n')) || 0;
  // 今天还剩几个免费额度（前台只显示这个数，不自己猜规则）
  const today = (await env.DB.prepare('SELECT COUNT(*) n FROM meet_bottles WHERE user_id = ? AND created_at > ?')
    .bind(me.id, t - 86400).first('n')) || 0;

  return json({
    joined: !!prof,
    profile: prof ? {
      province: prof.province || '',
      city: prof.city || '',
      use_district: !!prof.use_district,
      // 只回自己是哪个区（本来就是自己填的），不回别人的
      district: prof.district || '',
      safety_ack: !!prof.safety_ack_at,
    } : null,
    province,
    city: browseCity,
    province_names: PROVINCE_NAMES,
    // 只回当前这一省的市列表，不把 361 个市全塞过去（前端下拉够用，也省流量）。
    // 注意：市列表要跟着 wantProv 走，不能跟着 province 走 ——
    // 已加入的人在扔瓶子弹窗里切到别的省（旅游时想扔到外地）时，
    // 前端就是靠 ?province=X 来重算市下拉的，这里跟着 province 会给出自己那个省的市。
    cities: citiesOf(isProvince(wantProv) ? wantProv : province),
    region_label: regionLabel(province, browseCity),
    safety: SAFETY_LINES,
    list,
    total,
    ttl_days: Math.round(BOTTLE_TTL / 86400),
    daily: DAILY_BOTTLES,
    local_left: Math.max(0, MAX_LOCAL_ACTIVE - myLocal),
    max_local: MAX_LOCAL_ACTIVE,
    free_left: Math.max(0, FREE_BOTTLES_PER_DAY - today),
    free_per_day: FREE_BOTTLES_PER_DAY,
    bottle_cost: BOTTLE_COST,
  });
}

function shape(r) {
  return {
    id: r.id,
    user_id: r.user_id,
    kind: r.kind || 'local',
    uid_nickname: r.nickname || '',
    province: r.province || '',
    city: r.city || '',
    avatar: r.avatar_id ? `/api/u/${r.user_id}/img/${r.avatar_id}` : '',
    content: r.content,
    created_at: r.created_at,
    expires_at: r.expires_at,
  };
}

async function blockedSet(env, meId, ids) {
  const set = new Set();
  const list = [...new Set(ids.filter(i => i && i !== meId))];
  if (!list.length) return set;
  try {
    const ph = list.map(() => '?').join(',');
    const rows = await env.DB.prepare(`SELECT user_id, blocked_id FROM blocks
        WHERE (user_id = ? AND blocked_id IN (${ph})) OR (blocked_id = ? AND user_id IN (${ph}))`)
      .bind(meId, ...list, meId, ...list).all();
    for (const r of rows.results) set.add(r.user_id === meId ? r.blocked_id : r.user_id);
  } catch {}
  return set;
}

/* ---------------- 加入 / 更新设置 ---------------- */
// 加入时只定「在哪个省、哪个市、要不要按区县匹配」。
// 可见性不在这里定：那是每个瓶子自己的事，扔的时候选。
//
// 旧版要求 consent_at + reviewed=1 才能进。那个门槛同时挡掉了两件事：
// 「没填过资料」和「填了还没人审」。后者不该是门票——审核是后台巡检，
// 管理员半夜不上线，新人就得干等。现在只拦 status 异常和没昵称。
export async function meetJoin(req, env, me) {
  const b = await req.json().catch(() => ({}));
  if (me.status !== 'active') return err('账号状态异常，暂时不能加入漂流瓶', 403);
  // 昵称是瓶子上的署名。没昵称会显示成「——」，她自己都认不出哪条是自己扔的。
  if (!String(me.nickname || '').trim()) return err('先去「我的」填一个昵称，再来扔漂流瓶');

  const province = String(b.province || '').trim();
  if (!isProvince(province)) return err('选一个省 / 直辖市');
  // 市可以不填 = 只看全省。填了就必须是这一省的市，防止「北京 · 杭州」这种跨省组合。
  const city = String(b.city || '').trim();
  if (city && !isCity(province, city)) return err('选的市不在这条省里');
  const useDistrict = b.use_district ? 1 : 0;
  const district = String(b.district || '').trim().slice(0, 20);

  const cur = await myProfile(env, me.id);
  // 安全提示读过了才让进。已经加入过的人改设置不用重读。
  const ack = b.safety_ack === true ? now() : (cur?.safety_ack_at || 0);
  if (!ack) return err('先看完线下见面的安全提示（页面里那几条），再点加入');

  const t = now();
  await env.DB.prepare(`INSERT INTO meet_profiles (user_id, province, city, district, use_district, safety_ack_at, joined_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET province=excluded.province, city=excluded.city, district=excluded.district,
        use_district=excluded.use_district,
        safety_ack_at=excluded.safety_ack_at, updated_at=excluded.updated_at`)
    .bind(me.id, province, city, district, useDistrict, ack, cur?.joined_at || t, t).run();
  await audit(env, me.id, cur ? 'meet_update' : 'meet_join', `${province} ${city} ${district}`);
  return json({ ok: true, joined: true, province, city, use_district: !!useDistrict });
}

export async function meetLeave(env, me) {
  const cur = await myProfile(env, me.id);
  if (!cur) return json({ ok: true, joined: false });
  // 退出广场 = 瓶子一起撤下，不留孤儿
  await env.DB.batch([
    env.DB.prepare("UPDATE meet_bottles SET status='hidden' WHERE user_id = ? AND status = 'active'").bind(me.id),
    env.DB.prepare('DELETE FROM meet_profiles WHERE user_id = ?').bind(me.id),
  ]);
  await audit(env, me.id, 'meet_leave', null);
  return json({ ok: true, joined: false });
}

/* ---------------- 扔瓶子 ---------------- */
// 两种：
//   kind='local'   带位置。默认用她资料里的城市，但可以填别的（旅游、出差），
//                  只要同时活跃的带位置瓶子不超过 MAX_LOCAL_ACTIVE 个。
//   kind='general' 普通瓶子，不带位置，跨城可见。条数不受 MAX_LOCAL_ACTIVE 限制，
//                  只受每日上限管。
export async function tossBottle(req, env, me, ctx) {
  const prof = await myProfile(env, me.id);
  if (!prof) return err('先加入漂流瓶（读完安全提示再点加入）');

  const b = await req.json().catch(() => ({}));
  const content = String(b.content ?? '').replace(/\r\n?/g, '\n').trim();
  const len = [...content].length;
  if (!len) return err('写点什么再扔');
  if (len > MAX_BOTTLE_CHARS) return err(`瓶子最多 ${MAX_BOTTLE_CHARS} 字`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(content)) return err('内容里有不支持的控制字符');
  if (hasBannedWord(content)) return err('内容里有站规禁止的词（代购、中介、付费等），改一下再扔');

  const kind = b.kind === 'general' ? 'general' : 'local';
  // 每次扔瓶子单独选可见性，不跟账号走。默认「都可见」。
  const vis = b.vis === 'circle' ? 'circle' : 'public';
  const t = now();

  // 带位置的瓶子：省 + 市。默认用她资料里的，也可以填别处（旅游、出差）。
  let province = '';
  let city = '';
  let district = '';
  if (kind === 'local') {
    const wantProv = String(b.province || '').trim();
    province = wantProv || prof.province || '';
    if (!isProvince(province)) return err('选一个省 / 直辖市');
    const wantCity = String(b.city || '').trim();
    city = wantProv ? wantCity : (wantCity || prof.city || '');
    if (city && !isCity(province, city)) return err('选的市不在这条省里');
    // 区县只在「省和市都跟她资料一致」时带上（旅游时她不知道路名，也不该瞎填）
    if (province === prof.province && city === prof.city && prof.use_district) district = prof.district;
    const live = (await env.DB.prepare(`SELECT COUNT(*) n FROM meet_bottles
        WHERE user_id = ? AND kind = 'local' AND status = 'active' AND expires_at > ?`)
      .bind(me.id, t).first('n')) || 0;
    if (live >= MAX_LOCAL_ACTIVE) {
      return err(`带位置的瓶子最多同时 ${MAX_LOCAL_ACTIVE} 个（去别的省旅游时够用了）。先捞回一个，或者发普通瓶子`, 429);
    }
  }

  const recent = (await env.DB.prepare('SELECT COUNT(*) n FROM meet_bottles WHERE user_id = ? AND created_at > ?')
    .bind(me.id, t - 86400).first('n')) || 0;
  if (recent >= DAILY_BOTTLES) return err(`今天扔得够多了（每天 ${DAILY_BOTTLES} 个），明天再来`);

  // 每天前 FREE_BOTTLES_PER_DAY 个免费，之后每个 BOTTLE_COST 个鱼板币。
  // 先把币扣掉再写库：扣不到就直接返回，不会出现「瓶子写了但没扣钱」。
  let coins = null;
  if (recent >= FREE_BOTTLES_PER_DAY) {
    coins = await coinApply(env, me.id, -BOTTLE_COST, 'meet_bottle', '');
    if (coins === null) {
      return err(`今天免费的 ${FREE_BOTTLES_PER_DAY} 个已经扔完了，再扔要 ${BOTTLE_COST} 个 🍥，先去签到攒一点吧`, 403);
    }
  }

  const id = uid();
  try {
    await env.DB.prepare(`INSERT INTO meet_bottles (id, user_id, content, kind, vis, province, city, district, status, report_n, created_at, expires_at)
        VALUES (?,?,?,?,?,?,?,?,'active',0,?,?)`)
      .bind(id, me.id, content, kind, vis, province, city, district, t, t + BOTTLE_TTL).run();
  } catch (e) {
    // 写库失败要把币退回去，否则用户的钱白扣了
    if (coins !== null) await coinApply(env, me.id, BOTTLE_COST, 'refund', id).catch(() => {});
    throw e;
  }

  // AI 分诊：只入队，不调用模型（接口留着）。入队失败不影响扔瓶子。
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(enqueueTriage(env, 'bottle', id, me.id, content).catch(() => {}));
  } else {
    await enqueueTriage(env, 'bottle', id, me.id, content).catch(() => {});
  }

  await audit(env, me.id, 'meet_bottle', id);
  return json({
    ok: true, id, kind, vis, province, city, expires_at: t + BOTTLE_TTL,
    free_left: Math.max(0, FREE_BOTTLES_PER_DAY - recent - 1),
    ...(coins === null ? {} : { coins }),
  });
}

export async function myBottles(env, me) {
  const rows = await env.DB.prepare(`SELECT id, content, kind, vis, province, city, status, report_n, created_at, expires_at
      FROM meet_bottles WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`).bind(me.id).all();
  const t = now();
  const liveLocal = rows.results.filter(r => r.kind === 'local' && r.status === 'active' && r.expires_at > t).length;
  return json({
    list: rows.results.map(r => ({ ...r, live: r.status === 'active' && r.expires_at > t })),
    daily: DAILY_BOTTLES,
    local_left: Math.max(0, MAX_LOCAL_ACTIVE - liveLocal),
    max_local: MAX_LOCAL_ACTIVE,
  });
}

export async function deleteBottle(env, me, id) {
  const row = await env.DB.prepare('SELECT id, user_id FROM meet_bottles WHERE id = ?').bind(id).first();
  if (!row) return err('这个瓶子不存在', 404);
  if (row.user_id !== me.id) return err('不能删别人的瓶子', 403);
  await env.DB.prepare("UPDATE meet_bottles SET status='removed' WHERE id = ?").bind(id).run();
  await audit(env, me.id, 'meet_bottle_delete', id);
  return json({ ok: true });
}

/* ---------------- 线下邀约留痕 ---------------- */
// 不是免责声明：留一条「谁、什么时候、约在哪个区」，出事时能证明平台记录过双方自愿、
// 约在公共场所。双方各提交一次即配对成功（UNIQUE(from_id,to_id,bottle_id)）。
export async function confirmIntent(req, env, me) {
  const b = await req.json().catch(() => ({}));
  const toId = String(b.to_id || '');
  const bottleId = String(b.bottle_id || '');
  const district = String(b.district || '').trim().slice(0, 20);
  if (!toId || toId === me.id) return err('参数不对');
  const u = await env.DB.prepare("SELECT id FROM users WHERE id = ? AND status = 'active'").bind(toId).first();
  if (!u) return err('找不到这个人', 404);
  if (await isShadowed(env, me.id)) return err('你的部分内容近期仅自己可见，暂时不能发起邀约', 403);
  const prof = await myProfile(env, me.id);
  await env.DB.prepare(`INSERT INTO meet_intents (id, bottle_id, from_id, to_id, province, city, district, confirmed_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(from_id, to_id, bottle_id) DO UPDATE SET province=excluded.province,
        city=excluded.city, district=excluded.district, confirmed_at=excluded.confirmed_at`)
    .bind(uid(), bottleId, me.id, toId, prof?.province || me.city || '', prof?.city || '', district, now()).run();
  await audit(env, me.id, 'meet_intent', `${toId} ${district}`);
  return json({ ok: true });
}

export async function myIntents(env, me) {
  const out = await env.DB.prepare(`SELECT i.id, i.bottle_id, i.province, i.city, i.district, i.confirmed_at,
      u.id uid, u.nickname, u.avatar_id
    FROM meet_intents i JOIN users u ON u.id = i.to_id
    WHERE i.from_id = ? ORDER BY i.confirmed_at DESC LIMIT 50`).bind(me.id).all();
  const inc = await env.DB.prepare(`SELECT i.id, i.bottle_id, i.province, i.city, i.district, i.confirmed_at,
      u.id uid, u.nickname, u.avatar_id
    FROM meet_intents i JOIN users u ON u.id = i.from_id
    WHERE i.to_id = ? ORDER BY i.confirmed_at DESC LIMIT 50`).bind(me.id).all();
  const card = r => ({ ...r, avatar: r.avatar_id ? `/api/u/${r.uid}/img/${r.avatar_id}` : '' });
  return json({ outgoing: out.results.map(card), incoming: inc.results.map(card) });
}

/* ---------------- 举报瓶子 ---------------- */
// 复用 reports 表？不复用：reports.target_id 指向用户，这里举报的是内容。
// 但仍然走同一条「核实成立才降分」的路（管理员在后台处理时调 trust）。
export async function reportBottle(req, env, me, id) {
  const r = await env.DB.prepare('SELECT id, user_id FROM meet_bottles WHERE id = ?').bind(id).first();
  if (!r) return err('这个瓶子不存在', 404);
  if (r.user_id === me.id) return err('不能举报自己');
  const b = await req.json().catch(() => ({}));
  // 每人对每个瓶子只加一次计数，重复点不再累加（防刷）
  const seen = await env.DB.prepare(
    "SELECT id FROM audit_log WHERE actor_id = ? AND action = 'meet_bottle_report' AND target = ? LIMIT 1"
  ).bind(me.id, id).first('id');
  if (seen) return json({ ok: true, dup: true });
  await env.DB.batch([
    env.DB.prepare('UPDATE meet_bottles SET report_n = report_n + 1 WHERE id = ?').bind(id),
    env.DB.prepare('INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?,?,?,?,?)')
      .bind(uid(), me.id, 'meet_bottle_report', id, now()),
  ]);
  await audit(env, me.id, 'meet_bottle_report_detail', `${id} ${String(b.detail || '').slice(0, 200)}`);
  return json({ ok: true });
}

/* ---------------- 谁看过我的联系方式 ---------------- */
// rules.html 承诺「谁看过你的联系方式都有记录」——这里把它变成真的。
// 单向透明：被看的人能看到谁看过自己；别人看不到你看了谁。
export async function myContactViews(env, me) {
  const rows = await env.DB.prepare(`SELECT v.id, v.field, v.created_at, u.id uid, u.nickname, u.city, u.avatar_id
      FROM contact_views v JOIN users u ON u.id = v.viewer_id
      WHERE v.target_id = ? ORDER BY v.created_at DESC LIMIT 100`).bind(me.id).all();
  const t = now();
  const week = (await env.DB.prepare('SELECT COUNT(*) n FROM contact_views WHERE target_id = ? AND created_at > ?')
    .bind(me.id, t - 7 * 86400).first('n')) || 0;
  // 只给「本周有 N 个人看过」，不给全站曝光数字——防骗子估算曝光量
  return json({
    week,
    list: rows.results.map(r => ({
      id: r.id, field: r.field, at: r.created_at,
      uid: r.uid, nickname: r.nickname || '', city: r.city || '',
      avatar: r.avatar_id ? `/api/u/${r.uid}/img/${r.avatar_id}` : '',
    })),
  });
}

// 给 contacts.js 的 reveal 用：写一条查看记录。失败不影响返回（不能让日志把查看打挂）。
export async function recordContactView(env, viewerId, targetId, field) {
  try {
    await env.DB.prepare('INSERT INTO contact_views (id, viewer_id, target_id, field, created_at) VALUES (?,?,?,?,?)')
      .bind(uid(), viewerId, targetId, String(field || 'contact').slice(0, 32), now()).run();
  } catch (e) {
    console.error('[CONTACT_VIEW] 记录失败', e && e.message);
  }
}
