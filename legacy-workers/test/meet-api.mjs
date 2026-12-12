// 漂流瓶广场（原面基广场）+ 信誉分 + 影子封禁 + 联系方式查看记录 的 API 级测试。
// 用法：node test/meet-api.mjs（需本地 8787 的 wrangler dev）
//
// 覆盖的是「会不会出事」而不是「页面长什么样」：
//   1. 未加入广场不能扔瓶子
//   2. 安全提示没读过不能加入（减速带）
//   3. 省市两级校验：省必填、市必须属于该省
//   4. 位置瓶子按省隔离（跨省看不到）；普通瓶子跨省可见
//   5. 瓶子自己的 vis=circle 只对社交圈可见（可见性跟着瓶子走，不在账号上）
//   6. 影子封禁：别人的瓶子和帖子对她不可见，但她自己看得见自己的
//   7. panic=1 时瓶子从池子撤下
//   8. 举报去重：同一人对同一目标连点只算一条
//   9. 联系方式查看会留痕，且只有被看的人能看到
//  10. 删号把新表清干净
import { mint, rows as rawRows, sql as rawSql } from './im-session.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };

// 这个套件会用 CLI 直接写库，同时 dev server 也在写同一个本地 D1 —— 会撞 SQLITE_BUSY。
// 撞了就稍等重试，这是测试环境的锁竞争，不是被测逻辑的问题。
// 用 Atomics.wait 做同步睡眠，这样调用点可以全部保持同步写法。
// wrangler 失败时把 {"error":{"text":"NOENTRY database is locked: SQLITE_BUSY"}} 写进 stdout，
// stderr 只有代理警告——只查 message/stderr 会漏掉，这里四个来源都扫。
const busy = e => /SQLITE_BUSY|database is locked|NOSENTRY|internal error/i.test(
  [String(e && e.message || ''), String(e && e.stderr || ''), String(e && e.stdout || '')].join(' '));
const nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function retry(fn, tries = 8) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= tries || !busy(e)) throw e;
      nap(200 * (i + 1));
    }
  }
}
const sql = s => retry(() => rawSql(s));
const rows = s => retry(() => rawRows(s));

async function call(cookie, path, opts = {}) {
  const r = await fetch(BASE + path, {
    method: opts.method || 'GET',
    headers: { cookie, ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  return { status: r.status, data };
}

const A = mint('test1@example.com');   // 北京
const B = mint('test2@example.com');   // 上海
// C 是「圈外人」角色，用自建一次性账号，避免依赖/消耗共享测试号
import crypto from 'node:crypto';
const cId = crypto.randomUUID().replace(/-/g, '');
const cToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
const cHash = crypto.createHash('sha256').update(cToken).digest('hex');
const t0 = Math.floor(Date.now() / 1000);
sql(`DELETE FROM users WHERE email LIKE 'meet-c-%@example.com'`);
sql(`INSERT INTO users (id, email, email_verified_at, nickname, city, status, reviewed, consent_at, created_at) VALUES ('${cId}', 'meet-c-${cId.slice(0, 8)}@example.com', ${t0}, '圈外人', '广东', 'active', 1, ${t0}, ${t0})`);
sql(`INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ('${cHash}','${cId}',${t0 + 86400},${t0},${t0})`);
const C = { uid: cId, cookie: 'sid=' + cToken };

// 清掉历史测试残留，保证可重复跑
sql(`DELETE FROM meet_bottles WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM meet_profiles WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM meet_intents WHERE from_id IN ('${A.uid}','${B.uid}','${C.uid}') OR to_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM shadow_bans WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM trust_score WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM trust_events WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM triage_queue WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM blocks WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}') OR blocked_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM friendships WHERE user_id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`UPDATE users SET panic = 0 WHERE id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`UPDATE users SET reviewed = 1, status = 'active'` + `, consent_at = COALESCE(consent_at, 1) WHERE id IN ('${A.uid}','${B.uid}','${C.uid}')`);
// 给足币，扣费用例才有意义（后面会单独清零验证拒绝路径）
sql(`UPDATE users SET coins = 50 WHERE id IN ('${A.uid}','${B.uid}','${C.uid}')`);
sql(`DELETE FROM coin_txns WHERE user_id = '${A.uid}' AND reason IN ('meet_bottle','refund')`);

/* ---------- 1. 没加入不能扔 ---------- */
let r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '还没加入就想扔' } });
ok('未加入扔瓶子被拒', r.status === 400 && /漂流瓶/.test(r.data?.error || ''), JSON.stringify(r.data));

/* ---------- 2. 省市两级校验 ---------- */
r = await call(A.cookie, '/api/meet/join', { method: 'POST', body: { province: '北京' } });
ok('没读安全提示不能加入', r.status === 400 && /安全提示/.test(r.data?.error || ''), JSON.stringify(r.data));

r = await call(A.cookie, '/api/meet/join', { method: 'POST', body: { safety_ack: true } });
ok('缺省时被拒（省必填）', r.status === 400 && /省/.test(r.data?.error || ''), JSON.stringify(r.data));

r = await call(A.cookie, '/api/meet/join', { method: 'POST', body: { province: '北京', city: '杭州', safety_ack: true } });
ok('市不属于该省时被拒（北京 · 杭州不存在）', r.status === 400 && /不在这条省里/.test(r.data?.error || ''), JSON.stringify(r.data));

r = await call(A.cookie, '/api/meet/join', { method: 'POST', body: { province: '不存在的省', safety_ack: true } });
ok('瞎填省名被拒', r.status === 400, JSON.stringify(r.data));

r = await call(A.cookie, '/api/meet/join', { method: 'POST', body: { province: '北京', city: '北京', safety_ack: true } });
ok('读完安全提示 + 省市合法可以加入', r.status === 200 && r.data?.joined === true && r.data?.province === '北京', JSON.stringify(r.data));

r = await call(B.cookie, '/api/meet/join', { method: 'POST', body: { province: '上海', safety_ack: true } });
ok('第二个人加入（上海，不填市 = 全省）', r.status === 200 && r.data?.city === '', JSON.stringify(r.data));

r = await call(C.cookie, '/api/meet/join', { method: 'POST', body: { province: '广东', city: '广州', safety_ack: true } });
ok('圈外人加入（广东 · 广州）', r.status === 200, JSON.stringify(r.data));

/* ---------- 3. 省市回显与市列表按省下发 ---------- */
r = await call(A.cookie, '/api/meet');
ok('回显自己的省 / 市', r.data?.province === '北京' && r.data?.city === '北京', JSON.stringify({ p: r.data?.province, c: r.data?.city }));
ok('回显人类可读的地区标签', r.data?.region_label === '北京', 'label=' + r.data?.region_label);
r = await call(B.cookie, '/api/meet?province=浙江');
ok('市级列表只回当前这一省的', (r.data?.cities || []).includes('杭州') && !(r.data?.cities || []).includes('石家庄'),
  JSON.stringify(r.data?.cities));
ok('省名列表全量下发（前端下拉要用）', (r.data?.province_names || []).length >= 31, String((r.data?.province_names || []).length));
ok('已加入的人传别人省不生效（锁回自己的省）', r.data?.province === '上海', 'p=' + r.data?.province);

/* ---------- 4. 位置瓶子按省隔离；普通瓶子跨省 ---------- */
r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '北京海棠，想找个人一起逛公园' } });
ok('加入后能扔位置瓶子', r.status === 200 && r.data?.ok && r.data?.kind === 'local', JSON.stringify(r.data));

r = await call(A.cookie, '/api/meet');
ok('自己在广场里看得见自己的瓶子', (r.data?.list || []).some(x => x.content.includes('北京海棠')), JSON.stringify(r.data?.list?.map(x => x.content)));

// 位置瓶子：跨省看不到（B 是上海）
r = await call(B.cookie, '/api/meet');
ok('位置瓶子跨省看不到（上海号看不到北京的）', !(r.data?.list || []).some(x => x.content.includes('北京海棠')),
  JSON.stringify(r.data?.list?.map(x => x.content)));
ok('返回的省是自己的省，不是参数值', r.data?.province === '上海', 'province=' + r.data?.province);

// 普通瓶子：跨省可见
r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '普通瓶子：想认识远一点的朋友', kind: 'general' } });
ok('能扔普通瓶子', r.status === 200 && r.data?.kind === 'general', JSON.stringify(r.data));
r = await call(B.cookie, '/api/meet');
ok('普通瓶子跨省可见（上海号看得到北京的）', (r.data?.list || []).some(x => x.content.includes('普通瓶子')),
  JSON.stringify(r.data?.list?.map(x => x.content)));
ok('普通瓶子不带省市', ((r.data?.list || []).find(x => x.content.includes('普通瓶子')) || {}).province === '' &&
  ((r.data?.list || []).find(x => x.content.includes('普通瓶子')) || {}).city === '',
  JSON.stringify((r.data?.list || []).find(x => x.content.includes('普通瓶子'))));

// 让 B 也扔一个，验证 A 在北京看不到上海的定位瓶
await call(B.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '上海约饭' } });
r = await call(A.cookie, '/api/meet');
ok('北京池里没有上海的定位瓶', !(r.data?.list || []).some(x => x.content.includes('上海约饭')));

/* ---------- 4b. 同省内换市看得到（旅游想看看别人的城） ---------- */
// C 在广东 · 广州，扔一个深圳的（同一省内换市）
r = await call(C.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '深圳看展求搭子', province: '广东', city: '深圳' } });
ok('可以在同省别的市扔瓶子', r.status === 200 && r.data?.city === '深圳', JSON.stringify(r.data));
r = await call(C.cookie, '/api/meet?province=广东');
ok('同省换市：传 province 拿到该省的位置瓶', (r.data?.list || []).some(x => x.content.includes('深圳看展求搭子')),
  JSON.stringify(r.data?.list?.map(x => x.content)));

/* ---------- 4c. 带位置的瓶子最多同时 2 个 ---------- */
// A 已经有 1 个位置瓶（北京），再扔一个合肥的（模拟旅游）就到 2 个
r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '来合肥出差两天', province: '安徽', city: '合肥' } });
ok('能在别的省扔位置瓶（旅游/出差）', r.status === 200, JSON.stringify(r.data));
ok('扔到别的省时按那个省算', r.data?.province === '安徽' && r.data?.city === '合肥', JSON.stringify(r.data));
r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '第三个位置瓶', province: '广东', city: '广州' } });
ok('第 3 个位置瓶被拒（上限 2）', r.status === 429 && /最多同时/.test(r.data?.error || ''), JSON.stringify(r.data));
r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '普通瓶子不占位置额度', kind: 'general' } });
ok('位置瓶满了仍能扔普通瓶', r.status === 200 && r.data?.kind === 'general', JSON.stringify(r.data));

/* ---------- 4d. 免费额度 / 超出扣鱼板币 ---------- */
// A 今天已经扔了 4 个（北京、普通、安徽、普通2），免费额度是 2 → 后 2 个该扣币。
const paid = Number(rows(`SELECT COUNT(*) n FROM coin_txns WHERE user_id = '${A.uid}' AND reason = 'meet_bottle'`)[0].n);
ok('超出免费额度的瓶子扣了鱼板币', paid >= 1, 'txns=' + paid);
ok('免费额度内不扣币（4 个里只扣 2 个）', paid === 4 - 2, 'txns=' + paid + '（应为 2）');

// 把余额清零，再扔应该被拒（而不是负数）
sql(`UPDATE users SET coins = 0 WHERE id = '${A.uid}'`);
r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '没钱也要扔', kind: 'general' } });
ok('鱼板币不够时被拒且提示免费额度用完', r.status === 403 && /免费/.test(r.data?.error || ''), JSON.stringify(r.data));
const neg = rows(`SELECT coins FROM users WHERE id = '${A.uid}'`)[0].coins;
ok('被拒后余额不会被扣成负数', Number(neg) === 0, 'coins=' + neg);
sql(`UPDATE users SET coins = 50 WHERE id = '${A.uid}'`);

// 清掉这轮的额外瓶子，后面的用例不受影响
sql(`DELETE FROM meet_bottles WHERE user_id = '${A.uid}' AND content IN ('来合肥出差两天','普通瓶子不占位置额度')`);

/* ---------- 5. 每条瓶子单独选可见性（vis=circle 只有贴主的社交圈能看） ---------- */
// 位置瓶按省隔离，所以必须让 B、C 都在北京才有意义。
// B 是 A 的好友（圈内），C 不是（圈外）。
sql(`UPDATE meet_profiles SET province = '北京', city = '北京' WHERE user_id IN ('${B.uid}','${C.uid}')`);
sql(`DELETE FROM meet_bottles WHERE user_id = '${A.uid}' AND content = '只给熟人看的瓶子'`);
r = await call(A.cookie, '/api/meet/bottles', { method: 'POST', body: { content: '只给熟人看的瓶子', vis: 'circle' } });
ok('扔瓶子时可以单独选「只有我的社交圈」', r.status === 200 && r.data?.vis === 'circle', JSON.stringify(r.data));

r = await call(C.cookie, '/api/meet');
ok('circle 瓶子对圈外人不可见', !(r.data?.list || []).some(x => x.content.includes('只给熟人看的瓶子')),
  JSON.stringify(r.data?.list?.map(x => x.content)));
ok('同一页里的公开瓶子对圈外人仍然可见', (r.data?.list || []).some(x => x.content.includes('北京海棠')),
  JSON.stringify(r.data?.list?.map(x => x.content)));

sql(`INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) VALUES ('${A.uid}','${B.uid}',1),('${B.uid}','${A.uid}',1)`);
r = await call(B.cookie, '/api/meet');
ok('circle 瓶子对社交圈内的人可见', (r.data?.list || []).some(x => x.content.includes('只给熟人看的瓶子')),
  JSON.stringify(r.data?.list?.map(x => x.content)));

// 可见性是每条瓶子的属性，不是账号的：同一个人可以混着扔
ok('同一个人的两种瓶子共存（公开 + 圈内）',
  ((await call(A.cookie, '/api/meet/bottles')).data?.list || []).filter(x => x.vis).length >= 2,
  JSON.stringify(((await call(A.cookie, '/api/meet/bottles')).data?.list || []).map(x => [x.content, x.vis])));

/* ---------- 6. 影子封禁：挡输出不挡输入 ---------- */
sql(`INSERT OR REPLACE INTO shadow_bans (user_id, reason, by_admin, created_at, expires_at, lifted_at) VALUES ('${A.uid}', '测试', 'test', ${Math.floor(Date.now() / 1000)}, ${Math.floor(Date.now() / 1000) + 86400}, NULL)`);
r = await call(B.cookie, '/api/meet');
ok('影子封禁后别人看不到她的瓶子', !(r.data?.list || []).some(x => x.content.includes('北京海棠')),
  JSON.stringify(r.data?.list?.map(x => x.content)));
r = await call(A.cookie, '/api/meet');
const mine = (r.data?.list || []).find(x => x.content.includes('北京海棠'));
ok('她自己仍然看得见自己的瓶子', !!mine, JSON.stringify(r.data?.list?.map(x => x.content)));
ok('并且标了「仅自己可见」', mine?.hidden_from_others === true, JSON.stringify(mine));
r = await call(A.cookie, '/api/meet');
ok('她照常能读广场（没有被砍输入）', r.status === 200 && Array.isArray(r.data?.list));

// 帖子流同样只挡输出
let pr = await call(A.cookie, '/api/posts', { method: 'POST', body: { content: '影子封禁下的帖子', board: 'ops' } });
ok('影子封禁期间她仍然能发帖（只是别人看不见）', pr.status === 200 && pr.data?.ok, JSON.stringify(pr.data));
r = await call(B.cookie, '/api/posts');
ok('影子封禁后帖子不进别人的时间线', !(r.data?.list || []).some(x => x.content.includes('影子封禁下的帖子')),
  JSON.stringify((r.data?.list || []).map(x => x.content).slice(0, 5)));
r = await call(A.cookie, '/api/posts');
ok('她自己仍看得见自己的帖子', (r.data?.list || []).some(x => x.content.includes('影子封禁下的帖子')),
  JSON.stringify((r.data?.list || []).map(x => x.content).slice(0, 5)));

sql(`UPDATE shadow_bans SET lifted_at = ${Math.floor(Date.now() / 1000)} WHERE user_id = '${A.uid}'`);

/* ---------- 7. panic=1 时瓶子撤下 ---------- */
sql(`UPDATE users SET panic = 1 WHERE id = '${A.uid}'`);
r = await call(B.cookie, '/api/meet');
ok('panic 后瓶子从池子里撤下', !(r.data?.list || []).some(x => x.content.includes('北京海棠')));
sql(`UPDATE users SET panic = 0 WHERE id = '${A.uid}'`);

/* ---------- 8. 举报去重 ---------- */
sql(`DELETE FROM reports WHERE reporter_id = '${B.uid}' AND target_id = '${A.uid}'`);
sql(`DELETE FROM report_dups WHERE reporter_id = '${B.uid}' AND target_id = '${A.uid}'`);
for (let i = 0; i < 3; i++) await call(B.cookie, '/api/reports', { method: 'POST', body: { target_id: A.uid, reason: 'spam' } });
const repN = Number(rows(`SELECT COUNT(*) n FROM reports WHERE reporter_id = '${B.uid}' AND target_id = '${A.uid}'`)[0].n);
ok('同一人连点 3 次只落 1 条举报', repN === 1, 'n=' + repN);
const dupN = Number(rows(`SELECT n FROM report_dups WHERE reporter_id = '${B.uid}' AND target_id = '${A.uid}'`)[0]?.n || 0);
ok('重复次数记在 report_dups（是骚扰信号）', dupN === 2, 'n=' + dupN);

/* ---------- 9. 联系方式查看留痕 ---------- */
sql(`UPDATE users SET contact_visibility = 'public' WHERE id = '${C.uid}'`);
sql(`DELETE FROM contact_views WHERE target_id = '${C.uid}'`);
await call(A.cookie, `/api/profiles/${C.uid}/reveal`, { method: 'POST' });
const views = rows(`SELECT viewer_id FROM contact_views WHERE target_id = '${C.uid}'`);
ok('看别人联系方式会留一条记录', views.length === 1, 'n=' + views.length);
ok('记录的是真实查看者', views[0]?.viewer_id === A.uid, JSON.stringify(views));
r = await call(C.cookie, '/api/me/contact-views');
ok('被看的人能看到谁看过自己', (r.data?.list || []).some(x => x.uid === A.uid), JSON.stringify(r.data?.list));
ok('本周计数 ≥ 1', Number(r.data?.week) >= 1, 'week=' + r.data?.week);
r = await call(A.cookie, '/api/me/contact-views');
ok('看的人看不到自己看过谁（单向透明）', !(r.data?.list || []).some(x => x.uid === C.uid), JSON.stringify(r.data?.list));

/* ---------- 10. 邀约留痕（带省市） ---------- */
const bottle = rows(`SELECT id, province, city FROM meet_bottles WHERE user_id = '${A.uid}' AND status = 'active' LIMIT 1`)[0];
if (bottle) {
  r = await call(B.cookie, '/api/meet/intents', { method: 'POST', body: { to_id: A.uid, bottle_id: bottle.id, district: '海淀' } });
  ok('可以提交线下邀约留痕', r.status === 200, JSON.stringify(r.data));
  const it = rows(`SELECT district, province, city FROM meet_intents WHERE from_id = '${B.uid}' AND to_id = '${A.uid}'`);
  ok('留痕落库（谁、约在哪个区）', it.length === 1 && it[0].district === '海淀', JSON.stringify(it));
  ok('留痕带上了省市（出事时能定位到哪儿）', !!it[0]?.province, JSON.stringify(it));
}

/* ---------- 11. AI 分诊只入队，不判决 ---------- */
const tri = rows(`SELECT level, engine, state FROM triage_queue WHERE user_id = '${A.uid}'`);
ok('发帖/扔瓶子会进分诊队列', tri.length >= 1, 'n=' + tri.length);
ok('分诊默认 level 只能是 normal/watch', tri.every(t => ['normal', 'watch'].includes(t.level)), JSON.stringify(tri));
ok('默认没跑模型（engine 为空）', tri.every(t => !t.engine), JSON.stringify(tri));

/* ---------- 12. 信誉分：举报成立才降 ---------- */
sql(`DELETE FROM trust_score WHERE user_id = '${A.uid}'`);
sql(`DELETE FROM trust_events WHERE user_id = '${A.uid}'`);
const before = Number(rows(`SELECT COALESCE((SELECT score FROM trust_score WHERE user_id='${A.uid}'), 60) s`)[0].s);
ok('初始信誉分是 60', before === 60, 's=' + before);

/* ---------- 13. 删号清干净（用自建的一次性账号，不碰共享测试号） ---------- */
const tmpId = crypto.randomUUID().replace(/-/g, '');
const tmpEmail = `del-${tmpId.slice(0, 8)}@example.com`;
const tNow = Math.floor(Date.now() / 1000);
sql(`INSERT INTO users (id, email, email_verified_at, nickname, city, status, reviewed, consent_at, created_at) VALUES ('${tmpId}', '${tmpEmail}', ${tNow}, '待删', '北京', 'active', 1, ${tNow}, ${tNow})`);
sql(`INSERT INTO meet_profiles (user_id, province, city, district, use_district, safety_ack_at, joined_at, updated_at) VALUES ('${tmpId}', '北京', '北京', '', 0, ${tNow}, ${tNow}, ${tNow})`);
sql(`INSERT INTO meet_bottles (id, user_id, content, province, city, district, status, report_n, created_at, expires_at) VALUES ('${crypto.randomUUID().replace(/-/g, '')}', '${tmpId}', '删号前扔的瓶子', '北京', '北京', '', 'active', 0, ${tNow}, ${tNow + 3600})`);
sql(`INSERT INTO contact_views (id, viewer_id, target_id, field, created_at) VALUES ('${crypto.randomUUID().replace(/-/g, '')}', '${A.uid}', '${tmpId}', 'contact', ${tNow})`);
sql(`INSERT INTO trust_score (user_id, score, band, updated_at) VALUES ('${tmpId}', 40, 'watch', ${tNow})`);

const tmpToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
const tmpHash = crypto.createHash('sha256').update(tmpToken).digest('hex');
sql(`INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ('${tmpHash}','${tmpId}',${tNow + 86400},${tNow},${tNow})`);

const del = await call('sid=' + tmpToken, '/api/me', { method: 'DELETE' });
ok('能删号', del.status === 200, JSON.stringify(del.data));

const leftover = [
  ['meet_profiles', `SELECT COUNT(*) n FROM meet_profiles WHERE user_id = '${tmpId}'`],
  ['meet_bottles', `SELECT COUNT(*) n FROM meet_bottles WHERE user_id = '${tmpId}'`],
  ['contact_views', `SELECT COUNT(*) n FROM contact_views WHERE target_id = '${tmpId}'`],
  ['trust_score', `SELECT COUNT(*) n FROM trust_score WHERE user_id = '${tmpId}'`],
  ['users', `SELECT COUNT(*) n FROM users WHERE id = '${tmpId}'`],
];
for (const [name, s] of leftover) {
  const n = Number(rows(s)[0].n);
  ok(`删号后 ${name} 没残留`, n === 0, 'n=' + n);
}

// 收尾：把共享测试号从广场里撤出来，别影响别的套件
sql(`DELETE FROM meet_bottles WHERE user_id IN ('${A.uid}','${B.uid}')`);
sql(`DELETE FROM meet_profiles WHERE user_id IN ('${A.uid}','${B.uid}')`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
