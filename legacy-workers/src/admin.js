import { now, json, err, audit } from './lib.js';
import { adminFromRequest, listAdmins, createAdmin, deleteAdmin, setAdminLevel } from './adminauth.js';
import { can, ROLES, CAPS, ALL_CAPS, capsOf, roleOf, PERM_MSG } from './perms.js';
import { listBank, createQuestion, updateQuestion, reviewQuestion, setQuestionStatus, deleteQuestion, importQuestions, quizStats, gateBankStats } from './quizbank.js';
import { listInvites, createInvite, disableInvite, inviteUses } from './invites.js';
import { getSiteConfig, saveSiteConfig, listAudit, isOn, ACTION_TEXT } from './site.js';
import { publicHome, saveHome, uploadHomeImage } from './home.js';
import { listHomes, reviewHome, deleteHome as deleteUserHome } from './userhome.js';
import { adminListPosts, adminDeletePost, adminPostImage, adminPostFile } from './posts.js';
import { listCrisis, handleCrisis, crisisOpenCount } from './crisis.js';
import { adminListTickets, adminTicket, adminReplyTicket, openTicketCount, adminTicketImage, adminBlockTicket } from './tickets.js';
import { adminListMemorials, saveMemorial, deleteMemorial, uploadMemorialImage } from './memorial.js';
import { shadowStatus, shadowApply, shadowLift, shadowDefaultDays, SHADOW_EXEMPT } from './shadow.js';
import { trustDetail, trustAdjust, onReportUpheld } from './trust.js';
import { listTriage, reviewTriage } from './triage.js';
import { reviewBatch, reviewSummary } from './review.js';
import { runTerm, TERM_COMMANDS } from './terminal.js';
import { runtimeInfo } from './version.js';
import { listErrors, clearErrors } from './errors.js';
import { cleanup } from './cleanup.js';

// /admin 鉴权按顺序：Cloudflare Access 头 → 本地 x-dev-admin → asid 后台会话。
// 前台 sid 不算后台身份，两套账号完全分开。
//
// 返回 { who, level, admin }：
//   who   —— 审计日志里的操作者名字（保持原有的 'access:x' / 'dev@local' / 'admin:名字' 格式）
//   level —— 权限等级，数字越小权限越大（见 src/perms.js）
//
// Access 和 dev 测试头都给 0（rootadmin）：这两条路是运维/本机通道，
// 没有对应的 admins 行可以查等级；本地开发也不该因为没配管理员而进不去后台。
export async function adminActor(req, env) {
  const hdr = (req.headers.get('cf-access-authenticated-user-email') || '').trim().toLowerCase();
  if (hdr) return { who: 'access:' + hdr, level: 0, admin: null };

  if (env.DEV_MODE === '1' && req.headers.get('x-dev-admin') === '1') return { who: 'dev@local', level: 0, admin: null };

  const a = await adminFromRequest(req, env).catch(() => null);
  return a ? { who: 'admin:' + a.username, level: a.level, admin: a } : { who: null, level: null, admin: null };
}

export async function adminEmail(req, env) {
  return (await adminActor(req, env)).who;
}

// 每个后台接口要的能力。写成一张表而不是逐个 if，是为了「哪些路由属于哪块」
// 能一眼扫完，加新路由时忘了配权限会落到默认拒绝（下面 404 之前那一段）。
const ROUTE_CAPS = [
  // 读得到就能用，不再细分的
  [/^\/overview$/, 'admin.access'],
  [/^\/runtime$/, 'admin.access'],
  // 内容
  [/^\/homes(\/|$)/, 'content.manage'],
  [/^\/posts?(\/|$)/, 'content.manage'],
  [/^\/post-(img|file)$/, 'content.manage'],
  [/^\/crisis(\/|$)/, 'content.manage'],
  [/^\/memorials?(\/|$)/, 'content.manage'],
  [/^\/memorial-img$/, 'content.manage'],
  // 系统
  [/^\/config$/, 'system.manage'],
  [/^\/home(\/|$)/, 'system.manage'],
  [/^\/audit$/, 'system.manage'],
  // 错误记录与清理：都是运维动作，跟日志同档
  [/^\/errors(\/|$)/, 'system.manage'],
  [/^\/cleanup$/, 'system.manage'],
  // 用户与秩序
  [/^\/users?(\/|$)/, 'user.manage'],
  [/^\/img$/, 'user.manage'],
  [/^\/queue$/, 'user.manage'],
  [/^\/reports?(\/|$)/, 'user.manage'],
  [/^\/tickets?(\/|$)/, 'user.manage'],
  [/^\/ticket(-img)?$/, 'user.manage'],
  [/^\/shadow(\/|$)/, 'user.manage'],
  [/^\/trust(\/|$)/, 'user.manage'],
  // 审核
  [/^\/review(\/|$)/, 'review.use'],
  [/^\/triage(\/|$)/, 'review.use'],
  // 运营
  [/^\/quiz(\/|$)/, 'ops.manage'],
  [/^\/invites(\/|$)/, 'ops.manage'],
  // 账号
  [/^\/admins(\/|$)/, 'admin.manage'],
  // 终端：能进后台就能开，具体命令各自再判一次（terminal.js 的 cap + 回调节点的 ROUTE_CAPS）
  [/^\/term(\/|$)/, 'admin.access'],
];

function capFor(path) {
  for (const [re, cap] of ROUTE_CAPS) if (re.test(path)) return cap;
  return null;
}

const USER_COLS = 'id, uid, email, nickname, city, region, district, contact_type, contact_value, contact_visibility, bio, intent, gender, gender_vis, birthday, birthday_vis, hrt_start, hrt_vis, twitter, twitter_vis, album_vis, avatar_id, status, reviewed, panic, consent_at, created_at, last_active_at';
const STATUS_TEXT = { active: '在用', hidden: '隐藏', banned: '封禁', deleted: '已删除' };

export async function adminApi(req, env, url, actor) {
  const who = actor.who;
  const level = actor.level;
  const path = url.pathname.replace(/^\/admin\/api/, '');
  // 写操作要防 CSRF；Access 那条路本来也只有管理员能拿到
  if (req.method !== 'GET') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return err('bad origin', 403);
  }

  // 权限闸：没配到能力表的路由，按「当前等级做不到」处理（403 而不是 404，
  // 免得管理员以为接口不存在）。/admins 那条还会在各自的函数里再按目标等级判一次。
  const cap = capFor(path);
  if (!cap) return err('这个接口没有登记权限，先加进 src/admin.js 的 ROUTE_CAPS', 403);
  if (!can(level, cap)) {
    return err(cap === 'admin.manage' ? PERM_MSG.needAdminManage : '你的权限等级不够', 403);
  }

  /* ---------------- 概览 ---------------- */
  // 全部运行信息：版本、运行时、绑定、功能开关。终端 `version` 和 `overview` 都打回这里，
  // 网页上的「概览」页也读同一份，三处不会各说各话。
  if (req.method === 'GET' && path === '/runtime') {
    const info = runtimeInfo(env);
    let db = null;
    try {
      const t = now();
      const one = async (sql) => (await env.DB.prepare(sql).first('n')) || 0;
      let errRows = 0, errHits = 0;
      try {
        // 迁移 033 之前建的库没有这张表，别让运行信息整块读不出来
        errRows = await one('SELECT COUNT(*) n FROM error_log');
        errHits = await one('SELECT COALESCE(SUM(count),0) n FROM error_log');
      } catch {}
      db = {
        users: await one("SELECT COUNT(*) n FROM users WHERE status IN ('active','hidden')"),
        admins: await one('SELECT COUNT(*) n FROM admins WHERE disabled = 0'),
        auditRows: await one('SELECT COUNT(*) n FROM audit_log'),
        newestAuditAt: await one('SELECT COALESCE(MAX(created_at),0) n FROM audit_log'),
        errorRows: errRows,
        errorHits: errHits,
        newestErrorAt: await one('SELECT COALESCE(MAX(last_at),0) n FROM error_log').catch(() => 0),
        now: t,
      };
    } catch (e) {
      db = { error: e && e.message ? e.message : String(e) };
    }
    return json({ ...info, db, commands: TERM_COMMANDS.length });
  }

  if (req.method === 'GET' && path === '/overview') {
    const one = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).first('n')) || 0;
    const t = now();
    const cfg = await getSiteConfig(env);
    return json({
      users: {
        total: await one("SELECT COUNT(*) n FROM users WHERE status IN ('active','hidden')"),
        pending: await one("SELECT COUNT(*) n FROM users WHERE status='active' AND reviewed=0 AND consent_at IS NOT NULL"),
        banned: await one("SELECT COUNT(*) n FROM users WHERE status='banned'"),
        hidden: await one("SELECT COUNT(*) n FROM users WHERE status='hidden'"),
        today: await one('SELECT COUNT(*) n FROM users WHERE created_at > ?', t - 86400),
      },
      reports: await one("SELECT COUNT(*) n FROM reports WHERE status='open'"),
      // 有错没看过的提示：概览顶部红条靠这两个数（库没有 error_log 时是 0）
      errors: await one('SELECT COUNT(*) n FROM error_log').catch(() => 0),
      errorHits: await one('SELECT COALESCE(SUM(count),0) n FROM error_log').catch(() => 0),
      crisis: await crisisOpenCount(env),
      tickets: await openTicketCount(env),
      quiz: await quizStats(env),
      invites: {
        total: await one('SELECT COUNT(*) n FROM invites'),
        usable: await one('SELECT COUNT(*) n FROM invites WHERE disabled=0 AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)', t),
        registered: await one('SELECT COUNT(*) n FROM invite_uses'),
      },
      site: {
        notice: cfg.notice,
        registrationOpen: isOn(cfg.registration_open),
        inviteRequired: isOn(cfg.invite_required),
      },
    });
  }

  /* ---------------- 审核队列 ---------------- */
  if (req.method === 'GET' && path === '/queue') {
    const pending = await env.DB.prepare(`SELECT ${USER_COLS} FROM users
        WHERE status='active' AND reviewed=0 AND consent_at IS NOT NULL ORDER BY created_at LIMIT 100`).all();
    const reports = await env.DB.prepare(`SELECT r.*, u.nickname, u.city, u.status ustatus FROM reports r LEFT JOIN users u ON u.id = r.target_id
        WHERE r.status='open' ORDER BY r.reason='minor' DESC, r.created_at LIMIT 100`).all();
    return json({ pending: pending.results, reports: reports.results });
  }

  /* ---------------- 用户管理 ---------------- */
  if (req.method === 'GET' && path === '/users') {
    const q = (url.searchParams.get('q') || '').trim();
    const status = url.searchParams.get('status') || '';
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const per = 40;
    const where = [], args = [];
    if (status && STATUS_TEXT[status]) { where.push('status = ?'); args.push(status); }
    if (q) {
      where.push('(nickname LIKE ? OR city LIKE ? OR email LIKE ? OR contact_value LIKE ? OR id LIKE ? OR uid LIKE ?)');
      args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const rows = await env.DB.prepare(`SELECT ${USER_COLS} FROM users ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .bind(...args, per, (page - 1) * per).all();
    const total = (await env.DB.prepare(`SELECT COUNT(*) n FROM users ${w}`).bind(...args).first('n')) || 0;
    const counts = await env.DB.prepare(`SELECT status, COUNT(*) n FROM users GROUP BY status`).all();
    return json({
      total, page, pages: Math.max(1, Math.ceil(total / per)),
      counts: Object.fromEntries(counts.results.map(r => [r.status, r.n])),
      users: rows.results.map(u => ({ ...u, statusText: STATUS_TEXT[u.status] || u.status })),
    });
  }

  if (req.method === 'GET' && path === '/user') {
    const id = url.searchParams.get('id') || '';
    const u = await env.DB.prepare(`SELECT ${USER_COLS} FROM users WHERE id = ?`).bind(id).first();
    if (!u) return err('用户不存在', 404);
    const inv = await env.DB.prepare('SELECT code, created_at FROM invite_uses WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').bind(id).first();
    const quiz = await env.DB.prepare('SELECT scope, correct, total, passed, created_at FROM quiz_attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT 8').bind(id).all();
    const reports = await env.DB.prepare('SELECT id, reason, detail, status, created_at FROM reports WHERE target_id = ? ORDER BY created_at DESC LIMIT 20').bind(id).all();
    const imgs = await env.DB.prepare('SELECT id, kind, created_at FROM profile_images WHERE user_id = ? ORDER BY kind, created_at').bind(id).all();
    const images = imgs.results.map(x => ({ ...x, url: `/admin/api/img?id=${x.id}&user_id=${id}` }));
    return json({ user: { ...u, statusText: STATUS_TEXT[u.status] || u.status }, images, invite: inv || null, quiz: quiz.results, reports: reports.results });
  }

  // 后台看图（头像/相册），走管理员自己的鉴权，不依赖站内登录
  if (req.method === 'GET' && path === '/img') {
    const id = url.searchParams.get('id') || '';
    const userId = url.searchParams.get('user_id') || '';
    const row = await env.DB.prepare('SELECT mime, b64 FROM profile_images WHERE id = ? AND user_id = ?').bind(id, userId).first();
    if (!row) return err('not found', 404);
    let bytes;
    try { bytes = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)); } catch { return err('not found', 404); }
    return new Response(bytes, { headers: { 'content-type': row.mime, 'cache-control': 'private, no-store' } });
  }

  if (req.method === 'POST' && path === '/user') {
    const b = await req.json().catch(() => ({}));
    const u = await env.DB.prepare('SELECT id, status FROM users WHERE id = ?').bind(String(b.id || '')).first();
    if (!u) return err('用户不存在', 404);
    const sql = {
      approve: "reviewed=1",
      reject: "reviewed=0, status='hidden'",
      hide: "status='hidden'",
      unhide: "status='active'",
      ban: "status='banned'",
      unban: "status='hidden', reviewed=0",
      delete: "status='deleted'",
      hide_contact: 'panic=1',
      show_contact: 'panic=0',
    }[b.action];
    if (!sql) return err('未知操作');
    await env.DB.prepare(`UPDATE users SET ${sql} WHERE id = ?`).bind(u.id).run();
    if (b.action === 'ban' || b.action === 'delete') {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id).run();
    }
    await audit(env, who, 'admin_' + b.action, u.id);
    return json({ ok: true });
  }

  /* ---------------- 举报 ---------------- */
  if (req.method === 'GET' && path === '/reports') {
    const status = url.searchParams.get('status') || 'open';
    const rows = await env.DB.prepare(`SELECT r.*, u.nickname, u.city, u.status ustatus FROM reports r
        LEFT JOIN users u ON u.id = r.target_id
        WHERE (? = '' OR r.status = ?) ORDER BY r.created_at DESC LIMIT 200`).bind(status, status).all();
    return json({ reports: rows.results });
  }

  if (req.method === 'POST' && path === '/report') {
    const b = await req.json().catch(() => ({}));
    const st = b.valid ? 'upheld' : 'dismissed';
    const r = await env.DB.prepare('SELECT target_id FROM reports WHERE id = ?').bind(b.id).first();
    if (!r) return err('举报不存在', 404);
    await env.DB.prepare('UPDATE reports SET status=?, handled_at=?, handled_by=? WHERE id=?').bind(st, now(), who, b.id).run();
    // 举报成立就隐藏联系方式并打回复核
    if (b.valid) await env.DB.prepare('UPDATE users SET panic=1, reviewed=0 WHERE id=?').bind(r.target_id).run();
    // 举报成立是信誉分的主力信号（-25）。重复举报只算一次：trust.js 里按 report id 去重。
    // 失败不回滚举报处理——举报处理本身比分数重要。
    if (b.valid) await onReportUpheld(env, r.target_id, b.id).catch(e => console.error('[TRUST] 降分失败', e && e.message));
    await audit(env, who, 'report_' + st, b.id);
    return json({ ok: true });
  }

  /* ---------------- 管理员账号 ---------------- */
  if (req.method === 'GET' && path === '/admins') {
    return json({
      admins: await listAdmins(env),
      me: actor.admin ? actor.admin.username : who,
      myLevel: level,
      myRole: roleOf(level).role,
      myRoleName: roleOf(level).name,
      myCaps: capsOf(level),
      via: actor.admin ? 'password' : (who.startsWith('access:') ? 'access' : 'dev'),
      // 等级表交给前端画下拉框和说明，别在 HTML 里再抄一份
      roles: ROLES,
      caps: CAPS,
      capsAll: ALL_CAPS,
    });
  }
  if (req.method === 'POST' && path === '/admins/create') return createAdmin(req, env, actor.admin || level);
  if (req.method === 'POST' && path === '/admins/level') return setAdminLevel(req, env, actor.admin || level);
  if (req.method === 'POST' && path === '/admins/delete') {
    const self = actor.admin ? actor.admin.username : '';
    return deleteAdmin(req, env, actor.admin || level, self);
  }

  /* ---------------- 站点设置 / 日志 ---------------- */
  /* ---------------- 个人主页审核 ---------------- */
  if (req.method === 'GET' && path === '/homes') return listHomes(env, url);
  if (req.method === 'POST' && path === '/homes/review') return reviewHome(req, env, who);
  if (req.method === 'POST' && path === '/homes/delete') return deleteUserHome(req, env, who);

  /* ---------------- 广场帖子 ---------------- */
  if (req.method === 'GET' && path === '/posts') return adminListPosts(env, url);
  if (req.method === 'GET' && path === '/post-img') return adminPostImage(env, url.searchParams.get('id') || '');
  if (req.method === 'GET' && path === '/post-file') return adminPostFile(env, url.searchParams.get('id') || '');
  if (req.method === 'POST' && path === '/posts/delete') {
    const b = await req.json().catch(() => ({}));
    const r = await adminDeletePost(env, String(b.id || ''));
    await audit(env, who, 'admin_post_delete', String(b.id || ''));
    return r;
  }

  /* ---------------- 紧急求助 ---------------- */
  if (req.method === 'GET' && path === '/crisis') return listCrisis(env, url);
  if (req.method === 'POST' && path === '/crisis/handle') return handleCrisis(env, who, req);

  /* ---------------- 工单 ---------------- */
  if (req.method === 'GET' && path === '/tickets') return adminListTickets(env, url);
  if (req.method === 'GET' && path === '/ticket') return adminTicket(env, url);
  if (req.method === 'GET' && path === '/ticket-img') return adminTicketImage(env, url);
  if (req.method === 'POST' && path === '/tickets/reply') return adminReplyTicket(req, env, who);
  if (req.method === 'POST' && path === '/tickets/block') return adminBlockTicket(req, env, who);

  /* ---------------- 纪念墙 ---------------- */
  if (req.method === 'GET' && path === '/memorials') return adminListMemorials(env);
  if (req.method === 'POST' && path === '/memorial-img') return uploadMemorialImage(req, env, who);
  if (req.method === 'POST' && path === '/memorials/save') return saveMemorial(req, env, who);
  if (req.method === 'POST' && path === '/memorials/delete') return deleteMemorial(req, env, who);

  /* ---------------- 审核中心（汇总 + 批量） ---------------- */
  if (req.method === 'GET' && path === '/review/summary') return reviewSummary(env);
  if (req.method === 'POST' && path === '/review/batch') return reviewBatch(env, who, req);

  /* ---------------- 影子封禁 ---------------- */
  // 期限由管理员逐个指定；不传用站点默认（site_config.shadow_days，缺省 7 天）。
  if (req.method === 'GET' && path === '/shadow') return shadowStatus(env, url);
  if (req.method === 'POST' && path === '/shadow/apply') return shadowApply(env, who, req);
  if (req.method === 'POST' && path === '/shadow/lift') return shadowLift(env, who, req);

  /* ---------------- 信誉分 ---------------- */
  if (req.method === 'GET' && path === '/trust') return trustDetail(env, url);
  if (req.method === 'POST' && path === '/trust/adjust') return trustAdjust(env, who, req);

  /* ---------------- AI 分诊队列 ---------------- */
  // 只进队列，永远只能标「观察」；影子封禁和封号只能人工触发。
  if (req.method === 'GET' && path === '/triage') return listTriage(env, url);
  if (req.method === 'POST' && path === '/triage/review') return reviewTriage(env, who, req);

  if (req.method === 'GET' && path === '/config') {
    const cfg = await getSiteConfig(env);
    let cats = {};
    try {
      const rows = await env.DB.prepare('SELECT DISTINCT cat FROM quiz_questions').all();
      const names = [...new Set(rows.results.map(r => r.cat).filter(Boolean))].sort();
      cats = Object.fromEntries(names.map(c => [c, c]));
    } catch {}
    const stats = await gateBankStats(env).catch(() => null);
    return json({ config: cfg, cats, stats });
  }
  if (req.method === 'POST' && path === '/config') return saveSiteConfig(req, env, who);
  if (req.method === 'GET' && path === '/home') return publicHome(env);
  if (req.method === 'POST' && path === '/home') return saveHome(req, env, who);
  if (req.method === 'POST' && path === '/home/img') return uploadHomeImage(req, env, who);
  if (req.method === 'GET' && path === '/audit') return listAudit(env, url);

  /* ---------------- 错误记录 / 清理 ---------------- */
  // 错误列表：只读，按最近一次或次数排序。写操作（删除）另走 /errors/clear。
  if (req.method === 'GET' && path === '/errors') return listErrors(env, url);
  if (req.method === 'POST' && path === '/errors/clear') {
    const b = await req.json().catch(() => ({}));
    const hashes = Array.isArray(b.hashes) ? b.hashes.map(String).slice(0, 500) : [];
    const r = await clearErrors(env, who, { hashes, all: !!b.all, beforeDays: Number(b.beforeDays) || 0 });
    // 清错误本身也要留痕：不然「谁把错误记录清空了」查不到
    await audit(env, who, 'errors_clear', b.all ? 'all' : (hashes.length ? hashes.join(',') : 'expired')).catch(() => {});
    return r;
  }
  // 清理：dryRun=1 只数不删（默认），dryRun=0 才真删。
  // 页面和终端都走这里，两边看到同一份结果。
  if (req.method === 'GET' && path === '/cleanup') return json(await cleanup(env, { dryRun: true }));
  if (req.method === 'POST' && path === '/cleanup') {
    const b = await req.json().catch(() => ({}));
    const dry = b.dryRun !== false;   // 不传就是预演，防止手滑
    const r = await cleanup(env, { dryRun: dry });
    if (!dry) await audit(env, who, 'cleanup', String(r.total)).catch(() => {});
    return json(r);
  }

  /* ---------------- 题库管理 ---------------- */
  if (req.method === 'GET' && path === '/quiz') return listBank(env, url);
  if (req.method === 'POST' && path === '/quiz/create') return createQuestion(req, env, who);
  if (req.method === 'POST' && path === '/quiz/update') return updateQuestion(req, env, who);
  if (req.method === 'POST' && path === '/quiz/import') return importQuestions(req, env, who);
  if (req.method === 'POST' && path === '/quiz/review') return reviewQuestion(req, env, who);
  if (req.method === 'POST' && path === '/quiz/status') return setQuestionStatus(req, env, who);
  if (req.method === 'POST' && path === '/quiz/delete') return deleteQuestion(req, env, who);

  /* ---------------- 邀请码 ---------------- */
  if (req.method === 'GET' && path === '/invites') return listInvites(env);
  if (req.method === 'GET' && path === '/invites/uses') return inviteUses(env, url);
  if (req.method === 'POST' && path === '/invites/create') return createInvite(req, env, who);
  if (req.method === 'POST' && path === '/invites/disable') return disableInvite(req, env, who);

  /* ---------------- 终端 ---------------- */
  // 终端不另开一套后端：每条命令都通过下面的 ctx.call 打回 adminApi 的同一条路由，
  // 所以权限闸、CSRF、审计与网页完全一致。见 src/terminal.js 顶部说明。
  if (req.method === 'POST' && path === '/term/exec') {
    const b = await req.json().catch(() => ({}));
    const ctx = termCtx(req, env, url, actor, who, level);
    const r = await runTerm(ctx, b.line);
    return json(r);
  }

  // 「全部交互都有终端」：把 audit_log 当事件源推给前端。
  // 用 rowid 当游标（不是 created_at）——同一秒里可能写多条，时间戳会漏。
  // after 为空（首次打开）：给最近 DIGEST 条，游标落在最新那条，不刷屏；
  // after 有值：给这之后的新事件（增量）。
  if (req.method === 'GET' && path === '/term/events') {
    const DIGEST = 30;
    const raw = url.searchParams.get('after');
    const after = Math.max(0, Number(raw) || 0);
    let rows;
    if (!raw || after === 0) {
      const rs = await env.DB.prepare(
        'SELECT rowid AS seq, actor_id, action, target, created_at FROM audit_log ORDER BY rowid DESC LIMIT ?')
        .bind(DIGEST).all();
      rows = (rs.results || []).reverse();
    } else {
      const rs = await env.DB.prepare(
        'SELECT rowid AS seq, actor_id, action, target, created_at FROM audit_log WHERE rowid > ? ORDER BY rowid LIMIT 200')
        .bind(after).all();
      rows = rs.results || [];
    }
    const cursor = rows.length ? rows[rows.length - 1].seq : after;
    return json({
      cursor,
      firstRun: !raw || after === 0,
      // 用户名前缀：admin: / access: / dev@ 是后台侧，其余是站内用户
      items: rows.map(x => ({
        seq: x.seq,
        at: x.created_at,
        actor: x.actor_id || '—',
        admin: /^(admin:|access:|dev@)/.test(String(x.actor_id || '')),
        action: x.action,
        text: ACTION_TEXT[x.action] || x.action,
        target: x.target || '',
      })),
    });
  }

  if (req.method === 'GET' && path === '/term/cmds') return json({ commands: TERM_COMMANDS, who: actor.admin ? actor.admin.username : who, level });

  return err('not found', 404);
}

// 终端命令的执行上下文。call 合成一个内部 Request 打回 adminApi 自己，
// 复用同一条路由 —— 这是「终端不重写业务逻辑」的实现处。
function termCtx(req, env, url, actor, who, level) {
  return {
    who,
    level,
    call: async (method, p, body) => {
      const u = new URL('/admin/api' + p, url.origin);
      const init = { method, headers: {} };
      if (body !== undefined) {
        init.method = 'POST';
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      const resp = await adminApi(new Request(u.toString(), init), env, u, actor);
      let data = null;
      try { data = await resp.clone().json(); } catch (e) {}
      return { ok: resp.ok, status: resp.status, data };
    },
  };
}
