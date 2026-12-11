// 过期数据清理：定时任务每天跑一次，也能在后台手动跑（支持 --dry-run 先看）。
//
// 为什么要有：wrangler.toml 的 cron 早就配了（每天 4:23），但 scheduled 里
// 只有一句 purgeExpiredGroups —— 而 src/shadow.js 的注释写着「到期自动解除，
// 由 scheduled 顺手跑」。**没跑。** 影子封禁的到期行永远留着。
//
// 同样没人管的还有：sessions / otp_codes / oidc_states / oauth_social_states /
// social_signups / dev_mail / admin_login_attempts / admin_sessions / reveal_quota /
// audit_log / error_log / meet_bottles / quiz_attempts 没通过的那些。
//
// 设计约定（改之前先读）：
//
// 1. **规则是数据，不是 if 分支**。每条规则写清「哪张表、删什么、保留多久」，
//    加一张表只加一行；后台页面和终端命令都从 RULES 派生，不会漏掉谁。
//
// 2. **先数后删**。dryRun 时只 COUNT 不 DELETE，返回每张表「会删几行」，
//    这样后台能先给人看一眼再动手 —— 清理是不可逆操作，不该盲跑。
//
// 3. **只删「确定过期」的**。判断标准是「过了自己的 TTL 还有富余」，
//    不按「看起来旧了」删。例如 quiz_attempts 只删 passed=0 的，
//    因为 hasGatePass() 要永远查得到通过记录 —— 删错了就是有人进不了站。
//
// 4. **绝不因为清理失败而让定时任务整体失败**。每条规则独立 try/catch，
//    失败的那条记进结果里，别的照常跑。
import { now, shanghaiDay } from './lib.js';
import { purgeExpiredGroups } from './chat.js';
// 保留期（天）。想改口径只改这里。
export const KEEP = {
  sessions: 0,        // 过期即删（自己的 expires_at）
  adminSessions: 0,   // 同上
  otp: 1,             // 验证码本来 10 分钟，留 1 天够查「谁在刷」
  devMail: 1,         // 只在本地 DEV_MODE=1 写，1 天足够
  oauthState: 1,      // 授权 state 本来 5 分钟
  socialSignup: 1,    // 社交注册暂存本来 30 分钟
  loginAttempt: 7,    // 后台登录限流窗口是 15 分钟，留 7 天够回溯
  revealQuota: 30,    // 「今天还能看几个联系方式」的日配额行
  errorLog: 30,       // 和 src/errors.js 的 KEEP_DAYS 保持一致
  auditLog: 365,      // 操作日志：全站「什么都留痕」的底账，留一年
  quizFail: 30,       // 只删没通过的答题记录
  bottle: 30,         // 过期瓶子先标记，留 30 天再标记
};

// 每条：{ key, label, kind: 'delete'|'update', sql, args, note }
// args 是 () => [...]，因为「现在几点」要在跑的时候才算。
export const RULES = [
  {
    key: 'sessions', label: '过期登录会话', table: 'sessions', kind: 'delete',
    note: '站内登录的 sid，过期即删',
    sql: 'DELETE FROM sessions WHERE expires_at < ?', args: t => [t],
  },
  {
    key: 'adminSessions', label: '过期后台会话', table: 'admin_sessions', kind: 'delete',
    note: '后台独立账号的 asid，过期即删',
    sql: 'DELETE FROM admin_sessions WHERE expires_at < ?', args: t => [t],
  },
  {
    key: 'otp', label: '过期验证码', table: 'otp_codes', kind: 'delete',
    note: '邮箱登录码，本来 10 分钟有效；两张索引挂在 (email/ip, created_at) 上，不清会一直涨',
    sql: 'DELETE FROM otp_codes WHERE created_at < ?', args: t => [t - KEEP.otp * 86400],
  },
  {
    key: 'devMail', label: '本地开发邮件', table: 'dev_mail', kind: 'delete',
    note: '只在 DEV_MODE=1 时写入的明文验证码',
    sql: 'DELETE FROM dev_mail WHERE created_at < ?', args: t => [t - KEEP.devMail * 86400],
  },
  {
    key: 'oauthState', label: '过期授权 state', table: 'oidc_states', kind: 'delete',
    note: '跨岛账号 PKCE state（本来 5 分钟）',
    sql: 'DELETE FROM oidc_states WHERE created_at < ?', args: t => [t - KEEP.oauthState * 86400],
  },
  {
    key: 'socialState', label: '过期授权 state（社交）', table: 'oauth_social_states', kind: 'delete',
    note: 'GitHub / Google / X 的一次性 state（本来 5 分钟）',
    sql: 'DELETE FROM oauth_social_states WHERE created_at < ?', args: t => [t - KEEP.oauthState * 86400],
  },
  {
    key: 'socialSignup', label: '未完成的社交注册', table: 'social_signups', kind: 'delete',
    note: '第三方授权过了但没建号的暂存（本来 30 分钟）',
    sql: 'DELETE FROM social_signups WHERE created_at < ?', args: t => [t - KEEP.socialSignup * 86400],
  },
  {
    key: 'loginAttempt', label: '后台登录尝试', table: 'admin_login_attempts', kind: 'delete',
    note: '限流窗口 15 分钟，留 7 天够查爆破',
    sql: 'DELETE FROM admin_login_attempts WHERE created_at < ?', args: t => [t - KEEP.loginAttempt * 86400],
  },
  {
    key: 'revealQuota', label: '联系方式日配额', table: 'reveal_quota', kind: 'delete',
    note: '按天记「今天看了几个」，day 是上海时区 YYYY-MM-DD',
    sql: 'DELETE FROM reveal_quota WHERE day < ?',
    args: t => [shanghaiDay((t - KEEP.revealQuota * 86400) * 1000)],
  },
  {
    key: 'quizFail', label: '没通过的答题记录', table: 'quiz_attempts', kind: 'delete',
    note: '只删 passed=0 —— 通过记录要永远留着，hasGatePass() 靠它放人进站',
    sql: 'DELETE FROM quiz_attempts WHERE passed = 0 AND created_at < ?', args: t => [t - KEEP.quizFail * 86400],
  },
  {
    key: 'errorLog', label: '旧错误记录', table: 'error_log', kind: 'delete',
    note: '和 error_log 自己的 30 天保留期一致',
    sql: 'DELETE FROM error_log WHERE last_at < ?', args: t => [t - KEEP.errorLog * 86400],
  },
  {
    key: 'auditLog', label: '旧操作日志', table: 'audit_log', kind: 'delete',
    note: '全站留痕的底账，保留一年；删的是行不是事件源（终端游标用 rowid，不受影响）',
    sql: 'DELETE FROM audit_log WHERE created_at < ?', args: t => [t - KEEP.auditLog * 86400],
  },
  {
    key: 'bottle', label: '早已过期的漂流瓶', table: 'meet_bottles', kind: 'update',
    note: '查询本来就按 expires_at 过滤，这里只是把状态标干净（不影响任何列表的可见性）',
    sql: "UPDATE meet_bottles SET status = 'expired' WHERE status = 'active' AND expires_at < ?",
    args: t => [t - KEEP.bottle * 86400],
  },
  {
    key: 'shadow', label: '到期的影子封禁', table: 'shadow_bans', kind: 'update',
    note: 'src/shadow.js 注释里承诺「由 scheduled 顺手跑」的那条，之前没人跑',
    sql: "UPDATE shadow_bans SET lifted_at = ?, lifted_by = 'expire' WHERE lifted_at IS NULL AND expires_at <= ?",
    args: t => [t, t],
  },
];

// 不是纯 SQL 的那一条：解散的群要连 R2 附件一起删（src/chat.js purgeExpiredGroups）。
// 单独放在这里而不是 RULES 里，因为 RULES 是「一条 SQL 一张表」的形状，
// 硬塞进去会让 countFor 那套正则解析失效 —— 宁可多一个显式分支。
// dryRun 时只数「有几个群该清」，不碰 R2。
async function chatGroups(env, t, dryRun) {
  if (dryRun) {
    const n = await env.DB.prepare(
      'SELECT COUNT(*) n FROM conversations WHERE dissolved = 1 AND purged_at = 0 AND dissolved_at > 0 AND dissolved_at < ?')
      .bind(t * 1000 - 3 * 86400e3).first('n');
    return n || 0;
  }
  const r = await purgeExpiredGroups(env);
  return r.groups || 0;
}

// 数一遍会动几行（dryRun 用），以及真正执行时返回的 changes。
async function countFor(env, rule, t) {
  const args = rule.args(t);
  let from, where;
  if (rule.kind === 'update') {
    // UPDATE 没法直接 COUNT，退化成同条件的 SELECT。
    from = rule.sql.match(/^UPDATE\s+(\w+)/i)[1];
    where = rule.sql.replace(/^UPDATE \w+ SET [\s\S]*? WHERE /i, '');
  } else {
    from = rule.sql.match(/^DELETE FROM\s+(\w+)/i)[1];
    where = rule.sql.replace(/^DELETE FROM \w+ WHERE /i, '');
  }
  // 关键：SET 里也可能有 ?（shadow_bans 的 lifted_at = ?），
  // 所以 WHERE 里的占位符数量和 rule.args 的长度不一定相等 ——
  // 按 WHERE 里真正有几个 ? 截断参数，否则绑定数对不上直接报错。
  const need = (where.match(/\?/g) || []).length;
  const r = await env.DB.prepare(`SELECT COUNT(*) n FROM ${from} WHERE ${where}`).bind(...args.slice(0, need)).first('n');
  return r || 0;
}

// 主入口。dryRun=true 时只数不删。
// 返回 { dryRun, at, total, rules: [{ key, label, table, note, affected, error? }] }
export async function cleanup(env, { dryRun = false } = {}) {
  const t = now();
  const out = [];
  let total = 0;

  for (const rule of RULES) {
    let n = 0, error = '';
    try {
      if (dryRun) {
        n = await countFor(env, rule, t);
      } else {
        const r = await env.DB.prepare(rule.sql).bind(...rule.args(t)).run();
        n = r.meta ? (r.meta.changes || 0) : 0;
      }
    } catch (e) {
      // 迁移没跑过的库（例如老 .wrangler 目录）会报 no such table —— 那不是清理失败，
      // 是那张表在这个库里根本不存在。单独说明，别让它变成一条吓人的红字。
      error = e && e.message ? e.message : String(e);
    }
    total += n;
    out.push({ key: rule.key, label: rule.label, table: rule.table, note: rule.note, kind: rule.kind, affected: n, error });
  }

  // 最后一条不是 SQL：解散超过 3 天的群要连 R2 附件一起删
  {
    let n = 0, error = '';
    try { n = await chatGroups(env, t, dryRun); }
    catch (e) { error = e && e.message ? e.message : String(e); }
    total += n;
    out.push({
      key: 'chatGroups', label: '解散满 3 天的群', table: 'conversations', kind: 'delete',
      note: '删群消息 + R2 附件（src/chat.js purgeExpiredGroups），定时任务原来只干了这一件',
      affected: n, error,
    });
  }

  return { dryRun, at: t, total, rules: out };
}

// scheduled 的入口：跑真正的清理，失败只记日志绝不上抛。
// 这是「定时任务不能因为一件事没干成而整轮不跑」的落点。
export async function runScheduledCleanup(env) {
  const r = await cleanup(env, { dryRun: false });
  const bad = r.rules.filter(x => x.error);
  if (bad.length) console.error('[CLEANUP] 有规则失败：', bad.map(x => `${x.table}: ${x.error}`).join(' | '));
  return r;
}
