import { json, err, now, audit } from './lib.js';
import { GATE_THEMES } from './quiz.js';
import { POST_BOARDS } from './boards.js';
import { GROUP_CREATE_COST } from './coins.js';

// 站点配置就这几项，别塞杂项；key-value 表，改起来不用迁移。
export const SITE_DEFAULTS = {
  notice: '',            // 首页公告横幅，空串 = 不显示
  registration_open: '1', // 允许新用户注册
  invite_required: '0',   // 邀请码暂时关闭，已委托给 Auth 服务处理
  // 注册准入答题：自选题抽几道、必答题抽几道（必定出现题按题库标记全部出现）、及格分数（分）
  gate_optional: '5',
  gate_required: '0',
  gate_pass_score: '4',
  // 主页正文（Markdown，可嵌 html/js 代码块）。空串 = 不显示
  home_md: '',
  // 紧急求助提醒邮箱（逗号分隔，最多 5 个）。有人发自杀/自伤相关内容时发到这里
  crisis_alert_email: '',
  // 建一个群要花几个鱼板币（0 = 免费）
  group_create_cost: String(GROUP_CREATE_COST),
};

const clampInt = (v, def, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n)) return def;
  return Math.max(min, Math.min(max, n));
};

// 准入卷：自选 N 道 + 必答 M 道 + 所有「必定出现」的题，及格线按分数算。
export async function getGatePlan(env) {
  const cfg = await getSiteConfig(env);
  return {
    optional: clampInt(cfg.gate_optional, 5, 0, 20),
    required: clampInt(cfg.gate_required, 0, 0, 20),
    passScore: clampInt(cfg.gate_pass_score, 4, 1, 200),
  };
}

export const SITE_KEYS = Object.keys(SITE_DEFAULTS);

export async function getSiteConfig(env) {
  const cfg = { ...SITE_DEFAULTS };
  try {
    const rows = await env.DB.prepare('SELECT k, v FROM site_config').all();
    for (const r of rows.results) if (Object.prototype.hasOwnProperty.call(cfg, r.k)) cfg[r.k] = r.v;
  } catch {
    // 老库还没跑 schema.sql 时用默认值，别把整站打挂
  }
  return cfg;
}

export const isOn = v => v === '1' || v === 1 || v === true;

// 给前台 /api/config 用的那几项
export async function publicSiteConfig(env) {
  const cfg = await getSiteConfig(env);
  const gate = await getGatePlan(env);
  let fixedCount = 0;
  try {
    fixedCount = (await env.DB.prepare("SELECT COUNT(*) n FROM quiz_questions WHERE status = 'active' AND gate_kind = 'fixed'").first('n')) || 0;
  } catch {}
  return {
    notice: cfg.notice,
    registrationOpen: isOn(cfg.registration_open),
    // 邀请码暂时关闭，委托给外部 Auth 服务处理
    inviteRequired: false,
    groupCreateCost: clampInt(cfg.group_create_cost, GROUP_CREATE_COST, 0, 999),
    gateOptional: gate.optional,
    gateRequired: gate.required,
    gatePassScore: gate.passScore,
    gateFixedCount: fixedCount,
    gateTotal: gate.optional + gate.required + fixedCount,
    gateThemes: Object.fromEntries(Object.entries(GATE_THEMES).map(([k, v]) => [k, v.label])),
    postBoards: POST_BOARDS.map(b => ({
      key: b.key, name: b.name,
      maxChars: b.maxChars || 500,
      ...(b.files ? { files: true } : {}),
      ...(b.alert ? { alert: true } : {}),
      ...(b.private ? { private: true } : {}),
    })),
  };
}

export async function saveSiteConfig(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const cur = await getSiteConfig(env);
  const next = { ...cur };

  if (Object.prototype.hasOwnProperty.call(b, 'notice')) {
    const n = String(b.notice ?? '').trim();
    if (n.length > 200) return err('公告太长了，200 字以内');
    next.notice = n;
  }
  for (const k of ['registration_open', 'invite_required']) {
    if (Object.prototype.hasOwnProperty.call(b, k)) next[k] = b[k] ? '1' : '0';
  }
  if (Object.prototype.hasOwnProperty.call(b, 'gate_optional')) {
    const n = Number(b.gate_optional);
    if (!Number.isInteger(n) || n < 0 || n > 20) return err('自选题数要在 0–20 道之间');
    next.gate_optional = String(n);
  }
  if (Object.prototype.hasOwnProperty.call(b, 'gate_required')) {
    const n = Number(b.gate_required);
    if (!Number.isInteger(n) || n < 0 || n > 20) return err('必答题数要在 0–20 道之间');
    next.gate_required = String(n);
  }
  if (Object.prototype.hasOwnProperty.call(b, 'gate_pass_score')) {
    const n = Number(b.gate_pass_score);
    if (!Number.isInteger(n) || n < 1 || n > 200) return err('及格分数要在 1–200 分之间');
    next.gate_pass_score = String(n);
  }
  if (Object.prototype.hasOwnProperty.call(b, 'crisis_alert_email')) {
    const list = String(b.crisis_alert_email ?? '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
    if (list.length > 5) return err('紧急求助提醒邮箱最多填 5 个');
    if (list.some(e => !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e))) return err('紧急求助提醒邮箱格式不对');
    next.crisis_alert_email = list.join(',');
  }
  if (Object.prototype.hasOwnProperty.call(b, 'group_create_cost')) {
    const n = Number(b.group_create_cost);
    if (!Number.isInteger(n) || n < 0 || n > 999) return err('建群费用要在 0–999 个鱼板币之间');
    next.group_create_cost = String(n);
  }
  const optN = Number(next.gate_optional), reqN = Number(next.gate_required);
  if (optN + reqN > 20) return err('自选题 + 必答题合计不能超过 20 道');

  const t = now();
  const stmts = SITE_KEYS.map(k =>
    env.DB.prepare('INSERT INTO site_config (k, v, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_by=excluded.updated_by, updated_at=excluded.updated_at')
      .bind(k, next[k], who, t));
  await env.DB.batch(stmts);
  // 审计只记「这次真正改了什么」，不是整份配置。
  // 以前整份 JSON.stringify(next) 塞进 target：home_md 有 45KB，
  // 后台日志页和终端事件流里就是一大坨没法看的 JSON，真正改的那个键反而被埋掉。
  const changed = SITE_KEYS.filter(k => String(cur[k] ?? '') !== String(next[k] ?? ''));
  const part = changed.map(k => ` ${k}=${clip(next[k])}`).join('');
  await audit(env, who, 'site_config', part.trim() ? part.trim() : '(无变化)');
  return json({ ok: true, config: next });
}

// 审计 target 里的取值截断：公告、邮箱这类是短文本，原样；
// 主页正文那种长文本只留个头，够认出「改的是它」就行。
function clip(v, max = 80) {
  const s = String(v ?? '');
  return s.length > max ? s.slice(0, max) + `…(${s.length}字)` : s;
}

// ---------------- 操作日志 ----------------
// 动作名 → 中文。后台「日志」页和终端事件流共用这一份；
// 加新审计动作时只改这里，两处自动跟上。
export const ACTION_TEXT = {
  register: '注册',
  admin_approve: '通过资料',
  admin_reject: '退回资料',
  admin_ban: '封禁',
  admin_unban: '解封',
  admin_hide: '隐藏',
  admin_unhide: '恢复上架',
  admin_delete: '删除账号',
  admin_hide_contact: '隐藏联系方式',
  admin_show_contact: '公开联系方式',
  report_upheld: '举报成立',
  report_dismissed: '举报驳回',
  site_config: '修改站点设置',
  login: '登录',
  logout: '退出',
  panic: '紧急下线',
  delete_me: '自己删号',
  invite_create: '生成邀请码',
  invite_disable: '停用邀请码',
  user_home_save: '保存个人主页',
  user_home_approve: '通过个人主页',
  user_home_reject: '退回个人主页',
  user_home_delete: '删除个人主页',
  memorial_create: '新增纪念',
  memorial_update: '编辑纪念',
  memorial_delete: '删除纪念',
  crisis_alert: '紧急求助告警',
  crisis_handle: '处理紧急求助',
  crisis_reopen: '重开紧急求助',
  ticket_reply: '回复工单',
  ticket_status: '处理工单',
  ticket_block: '禁止用户发工单',
  ticket_unblock: '恢复用户发工单',
  // 后台账号（adminauth.js）
  admin_setup: '初始化超级管理员',
  admin_login: '后台登录',
  admin_login_fail: '后台登录失败',
  admin_create: '新建后台账号',
  admin_set_level: '改后台等级',
  admin_delete: '删后台账号',
  admin_change_password: '改后台密码',
  admin_logout_all: '踢掉后台其它会话',
  // 审核中心批量（review.js）与分诊（triage.js）
  quiz_approve: '通过题目',
  quiz_reject: '驳回题目',
  quiz_create: '新增题目',
  quiz_update: '编辑题目',
  quiz_off: '下架题目',
  quiz_on: '恢复题目',
  quiz_delete: '删除题目',
  triage_reviewed: '分诊已看',
  triage_dismissed: '分诊撤下',
  // 秩序（shadow.js / trust.js / admin.js）
  shadow_apply: '上影子封禁',
  shadow_lift: '解除影子封禁',
  trust_adjust: '调整信誉分',
  admin_post_delete: '删除帖子',
  // 系统运维（errors.js / cleanup.js）
  errors_clear: '清错误记录',
  cleanup: '清理过期数据',
  // 前台用户侧（这些也会在终端事件流里冒出来，一并给中文）
  post_create: '发帖',
  post_delete: '删帖',
  profile_update: '改资料',
  avatar_update: '换头像',
  avatar_remove: '删头像',
  album_add: '相册加图',
  album_remove: '相册删图',
  account_delete: '自己删号',
  panic_on: '紧急下线',
  panic_off: '取消紧急下线',
  twofa_enable: '开启二次验证',
  twofa_disable: '关闭二次验证',
  friend_request: '申请好友',
  friend_accept: '同意好友',
  friend_reject: '拒绝好友',
  friend_remove: '删好友',
  report: '提交举报',
  meet_join: '登记漂流瓶',
  meet_update: '更新漂流瓶',
  meet_leave: '退出漂流瓶',
  meet_bottle: '扔漂流瓶',
  meet_bottle_delete: '删漂流瓶',
  meet_intent: '抛出意向',
  meet_bottle_report_detail: '漂流瓶举报',
  memorial_img_upload: '上传纪念照片',
};

export async function listAudit(env, url) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const per = 50;
  const rows = await env.DB.prepare('SELECT id, actor_id, action, target, created_at FROM audit_log ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .bind(per, (page - 1) * per).all();
  const total = (await env.DB.prepare('SELECT COUNT(*) n FROM audit_log').first('n')) || 0;
  return json({
    total, page, pages: Math.max(1, Math.ceil(total / per)),
    items: rows.results.map(r => ({ ...r, text: ACTION_TEXT[r.action] || r.action })),
  });
}
