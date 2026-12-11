// 后台终端：把后台 API 包成命令。
//
// 三条设计约束（改之前先读）：
//
// 1. 终端不重写业务逻辑。每条命令都通过 ctx.call 调回 adminApi 的同一条路由，
//    所以权限闸、CSRF、审计日志和 GUI 完全一致 —— 两边行为不可能分叉。
//    这也是「全部交互都有终端」的基础：终端和网页是同一个后端。
// 2. 每个命令声明自己要的能力；终端页本身只要 admin.access（能进后台就能开），
//    具体命令在 adminApi 那一层再拦一次。命令表里的 cap 只用来提前说没权限和写 help 文案。
// 3. 输出是「行」数组，不是字符串。后端只说这行是什么性质（ok/err/warn/dim/head），
//    颜色由前端按当前主题决定 —— 19 套配色都能用，不用在这里写死颜色。
import { roleOf, capsOf, ADMIN_LEVELS } from './perms.js';
import { SITE_NAME, SITE_VERSION, COMPAT_DATE, TRANS_FLAG } from './version.js';

const L = (t, c = '') => ({ t: String(t), c });
const H = t => L(t, 'head');
const D = t => L(t, 'dim');
const W = t => L(t, 'warn');
const E = t => L(t, 'err');
const S = t => L(t, 'ok');

// 五条纹跨旗。行性质直接给十六进制色值（`c: '#5BCEFA'`）。
//
// 这里破一次「颜色由前端按主题决定」的规矩，理由是：旗子不是主题色。
// 跟着主题变的话，浅色主题里下半截白条会直接消失；而且前端和命令行各自
// 硬编码一份五色，早晚会跑偏。改成后端给色值，两端只负责「怎么画一个颜色」：
// 网页写 inline style，命令行写 ANSI 真彩 —— 色值全世界只有 version.js 一份。
//
// 八格宽：命令行里 5×8 正好一小块，网页终端也不至于占满屏。
const FLAG_W = 8;
const flagLines = () => TRANS_FLAG.map(hex => L('█'.repeat(FLAG_W), hex));

/* ---------------- 命令行解析 ---------------- */

// 支持引号：admin-new "my name" pass123
// 单双引号都行，没闭合直接报错而不是把半截字符串当参数用。
function tokenize(line) {
  const out = [];
  let cur = '', q = null, has = false;
  for (const c of String(line)) {
    if (q) { if (c === q) q = null; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (/\s/.test(c)) { if (cur || has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += c;
  }
  if (q) throw new Error('引号没有闭合');
  if (cur || has) out.push(cur);
  return out;
}

// --flag value / --flag=value / 裸 --flag 当 true
function parseFlags(argv) {
  const pos = [], opt = {};
  const put = (k, v) => { if (opt[k] === undefined) opt[k] = v; else if (Array.isArray(opt[k])) opt[k].push(v); else opt[k] = [opt[k], v]; };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith('--') && t.length > 2) {
      const eq = t.indexOf('=');
      if (eq > 2) { put(t.slice(2, eq), t.slice(eq + 1)); continue; }
      const k = t.slice(2), nx = argv[i + 1];
      if (nx === undefined || (nx.startsWith('--') && nx.length > 2)) put(k, true);
      else { put(k, nx); i++; }
    } else pos.push(t);
  }
  return { pos, opt };
}

// 把 opt 拼成 querystring；true（裸 flag）不传，未知参数交给服务端忽略。
function qs(opt) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(opt)) {
    if (v === true || v === undefined || v === '') continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? '?' + s : '';
}

// 逗号或空格分隔的 id 列表
const ids = arr => arr.flatMap(x => String(x).split(',')).map(s => s.trim()).filter(Boolean);

const fmtT = ts => {
  if (!ts) return '—';
  const d = new Date(Number(ts) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const ON = new Set(['1', 'on', 'true', 'yes', '开', '是']);
const OFF = new Set(['0', 'off', 'false', 'no', '关', '否']);

// 调回 adminApi 之后，把非 2xx 统一变成一行红字
const fail = r => [E(r.data && r.data.error ? r.data.error : 'HTTP ' + r.status)];

// 按 id / uid / 邮箱 / 昵称找人；找不到交给调用方报错
async function findUser(ctx, x) {
  if (!x) return null;
  const r = await ctx.call('GET', '/user?id=' + encodeURIComponent(x));
  if (r.ok && r.data && r.data.user) return r.data.user;
  const s = await ctx.call('GET', '/users?q=' + encodeURIComponent(x));
  const list = (s.data && s.data.users) || [];
  return list.find(u => u.uid === x || u.email === x || u.nickname === x) || list[0] || null;
}

async function findAdmin(ctx, x) {
  const r = await ctx.call('GET', '/admins');
  const list = (r.data && r.data.admins) || [];
  return list.find(a => a.id === x || a.username === x) || null;
}

/* ---------------- 命令表 ---------------- */

const CMDS = [
  /* ---- 通用 ---- */
  {
    n: 'help', g: '通用', u: 'help [命令]', cap: null, d: '命令列表，或某条命令的用法',
    run: (ctx, p) => {
      if (p[0]) {
        const c = BY_NAME.get(p[0]);
        if (!c) return [E('没有这个命令：' + p[0])];
        return [H(c.n), L('用法  ' + c.u), L('说明  ' + c.d), D('权限  ' + (c.cap || '能进后台就行'))];
      }
      const out = [];
      for (const g of [...new Set(CMDS.map(c => c.g))]) {
        out.push(H(g));
        for (const c of CMDS.filter(x => x.g === g)) out.push(L('  ' + c.u, 'dim'));
      }
      return out;
    },
  },
  {
    n: 'whoami', g: '通用', u: 'whoami', cap: null, d: '我是谁、什么等级、有哪些能力',
    run: (ctx) => [
      H('当前身份'),
      L('账号  ' + ctx.who),
      L(`等级  ${ctx.level} ${roleOf(ctx.level).name}`),
      L('能力  ' + capsOf(ctx.level).join(' ')),
      D('级别越低权限越大：0 rootadmin / 1 superadmin / 2 admin / 3 review'),
    ],
  },
  {
    n: 'version', g: '通用', u: 'version', cap: null, d: '版本号 + 全部运行信息（带跨旗）',
    run: async (ctx) => {
      const r = await ctx.call('GET', '/runtime');
      if (!r.ok) return fail(r);
      const d = r.data;
      const on = b => (b ? '开' : '关');
      const out = [
        H(`${d.name} ${d.version}`),
        ...flagLines(),
        L(`运行时  ${d.runtime}`),
        L(`环境    ${d.env} · compat ${d.compat}`),
        L(`绑定    DB ${on(d.bindings.DB)} · R2 ${on(d.bindings.FILES)} · 静态资源 ${on(d.bindings.ASSETS)}`),
        L(`功能    Cloudflare Turnstile ${on(d.features.turnstile)} · MTF 账号 ${on(d.features.mtfAuth)}`),
        L(`        GitHub ${on(d.features.github)} · Google ${on(d.features.google)} · X ${on(d.features.x)}`),
      ];
      if (d.db && !d.db.error) {
        out.push(L(`数据库  用户 ${d.db.users} · 后台账号 ${d.db.admins} · 日志 ${d.db.auditRows} 条`));
        const ago = d.db.newestAuditAt ? d.db.now - d.db.newestAuditAt : 0;
        out.push(D(`        最后一条日志 ${ago < 60 ? '刚刚' : Math.floor(ago / 60) + ' 分钟前'} · 命令表 ${d.commands} 条`));
        // 错误记录：0 条写一行绿的让人放心，有错写一行黄的并告诉他去哪看
        const en = d.db.errorRows || 0;
        const eago = d.db.newestErrorAt ? d.db.now - d.db.newestErrorAt : 0;
        out.push(en
          ? W(`错误    ${en} 条（共触发 ${d.db.errorHits || 0} 次）· 最近 ${eago < 60 ? '刚刚' : Math.floor(eago / 60) + ' 分钟前'} · 用 errors 看`)
          : S('错误    没有记录'));
      } else if (d.db) {
        out.push(W('数据库  读不出来：' + d.db.error));
      }
      out.push(D(`服务器时间 ${new Date(d.time * 1000).toLocaleString('zh-CN', { hour12: false })}`));
      return out;
    },
  },
  {
    n: 'clear', g: '通用', u: 'clear', cap: null, d: '清屏（只清前端）',
    run: () => [{ t: '', c: 'clear' }],
  },

  /* ---- 概览 ---- */
  {
    n: 'overview', g: '概览', u: 'overview', cap: 'admin.access', d: '站点数字总览（带版本号和跨旗）',
    run: async (ctx) => {
      const r = await ctx.call('GET', '/overview');
      if (!r.ok) return fail(r);
      const d = r.data;
      const out = [
        H(`${SITE_NAME} ${SITE_VERSION} · 概览`),
        ...flagLines(),
        L(`用户  在用 ${d.users.total} · 待审 ${d.users.pending} · 封禁 ${d.users.banned} · 隐藏 ${d.users.hidden} · 今日新增 ${d.users.today}`),
        L(`待办  举报 ${d.reports} · 紧急求助 ${d.crisis} · 工单 ${d.tickets}`),
        L(`邀请码  共 ${d.invites.total} · 可用 ${d.invites.usable} · 已用 ${d.invites.registered}`),
        L(`站点  注册${d.site.registrationOpen ? '开放' : '关闭'} · 邀请码${d.site.inviteRequired ? '必需' : '不需要'}`),
        d.site.notice ? W('公告  ' + d.site.notice) : D('公告  （空）'),
      ];
      return out;
    },
  },

  /* ---- 审核中心 ---- */
  {
    n: 'review', g: '审核', u: 'review', cap: 'review.use', d: '四类待办的数量',
    run: async (ctx) => {
      const r = await ctx.call('GET', '/review/summary');
      if (!r.ok) return fail(r);
      const d = r.data;
      return [
        H('审核待办'),
        L(`资料  ${d.profile}`), L(`题目  ${d.quiz}`),
        L(`分诊  ${d.triage}`), L(`举报  ${d.reports}`),
        D(`主页在线 ${d.homes} · 影子封禁生效 ${d.shadow} · 合计待办 ${d.total}`),
      ];
    },
  },
  {
    n: 'approve', g: '审核', u: 'approve <profile|quiz|triage> <id...>', cap: 'review.use', d: '批量通过',
    run: (ctx, p) => batch(ctx, p, 'approve'),
  },
  {
    n: 'reject', g: '审核', u: 'reject <profile|quiz|triage> <id...>', cap: 'review.use', d: '批量退回',
    run: (ctx, p) => batch(ctx, p, 'reject'),
  },

  /* ---- 用户 ---- */
  {
    n: 'users', g: '用户', u: 'users [--q 关键词] [--status active] [--page 1]', cap: 'user.manage', d: '搜用户',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/users' + qs(o));
      if (!r.ok) return fail(r);
      const d = r.data;
      const out = [H(`用户 ${d.total} 人 · 第 ${d.page}/${d.pages} 页`)];
      for (const u of d.users) {
        out.push(L(`${u.nickname || '(无昵称)'} · ${u.uid || '—'} · ${u.city || '—'} · ${u.statusText} · ${u.id}`));
      }
      if (!d.users.length) out.push(D('没有匹配的用户'));
      return out;
    },
  },
  {
    n: 'user', g: '用户', u: 'user <id|uid|邮箱|昵称>', cap: 'user.manage', d: '看一个人',
    run: async (ctx, p) => {
      const u = await findUser(ctx, p[0]);
      if (!u) return [E('找不到这个人：' + (p[0] || '（没给参数）'))];
      const r = await ctx.call('GET', '/user?id=' + encodeURIComponent(u.id));
      const d = r.data || {};
      const out = [
        H(u.nickname || '(无昵称)'),
        L(`id    ${u.id}`), L(`UID   ${u.uid || '—'}`),
        L(`邮箱  ${u.email || '—'}`),
        L(`城市  ${[u.city, u.region, u.district].filter(Boolean).join(' / ') || '—'}`),
        L(`状态  ${u.statusText || u.status} · ${u.reviewed ? '已通过审核' : '未通过审核'}`),
        L(`联系  ${u.contact_type || '—'} ${u.contact_value || ''}${u.panic ? '（已隐藏）' : ''}`),
      ];
      if (d.images && d.images.length) out.push(D(`图片  ${d.images.length} 张`));
      if (d.invite) out.push(D(`邀请码  ${d.invite.code} · ${fmtT(d.invite.created_at)}`));
      if (d.quiz && d.quiz.length) out.push(D(`准入  最近 ${d.quiz.length} 次，${d.quiz.filter(q => q.passed).length} 次通过`));
      if (d.reports && d.reports.length) out.push(W(`举报  ${d.reports.length} 条`));
      return out;
    },
  },
  {
    n: 'user-act', g: '用户', u: 'user-act <id|uid> <approve|reject|hide|unhide|ban|unban|delete|hide_contact|show_contact>',
    cap: 'user.manage', d: '对一个人执行操作',
    run: async (ctx, p) => {
      if (!p[0] || !p[1]) return [E('用法：user-act <id|uid> <动作>')];
      const u = await findUser(ctx, p[0]);
      if (!u) return [E('找不到这个人：' + p[0])];
      const r = await ctx.call('POST', '/user', { id: u.id, action: p[1] });
      if (!r.ok) return fail(r);
      return [S(`已对「${u.nickname || u.id}」执行 ${p[1]}`)];
    },
  },
  {
    n: 'reports', g: '用户', u: 'reports [--status open|upheld|dismissed]', cap: 'user.manage', d: '举报列表',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/reports' + qs(o));
      if (!r.ok) return fail(r);
      const list = (r.data && r.data.reports) || [];
      const out = [H(`举报 ${list.length} 条`)];
      for (const x of list) out.push(L(`[${x.status}] ${x.reason} · ${x.nickname || x.target_id} · ${fmtT(x.created_at)} · ${x.id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'report', g: '用户', u: 'report <举报id> <valid|invalid>', cap: 'user.manage', d: '判定一条举报',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：report <举报id> <valid|invalid>')];
      const r = await ctx.call('POST', '/report', { id: p[0], valid: p[1] === 'valid' });
      if (!r.ok) return fail(r);
      return [S(`举报 ${p[0]} 判定为 ${p[1] === 'valid' ? '成立' : '驳回'}`)];
    },
  },

  /* ---- 内容 ---- */
  {
    n: 'posts', g: '内容', u: 'posts [--page 1]', cap: 'content.manage', d: '广场帖子',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/posts' + qs(o));
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.posts || r.data.list)) || [];
      const out = [H(`帖子 ${list.length} 条`)];
      for (const x of list) out.push(L(`${(x.body || '').slice(0, 40).replace(/\s+/g, ' ')} · ${x.nickname || x.user_id} · ${fmtT(x.created_at)} · ${x.id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'post-rm', g: '内容', u: 'post-rm <帖子id>', cap: 'content.manage', d: '删一条帖子',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：post-rm <帖子id>')];
      const r = await ctx.call('POST', '/posts/delete', { id: p[0] });
      if (!r.ok) return fail(r);
      return [S('已删除 ' + p[0])];
    },
  },
  {
    n: 'homes', g: '内容', u: 'homes [--status approved|rejected|hidden] [--page 1]', cap: 'content.manage', d: '用户主页巡查',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/homes' + qs(o));
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.homes || r.data.list)) || [];
      const out = [H(`个人主页 ${list.length} 条`)];
      for (const x of list) out.push(L(`[${x.status}] ${x.nickname || x.user_id} · ${fmtT(x.updated_at)} · ${x.user_id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'home-ok', g: '内容', u: 'home-ok <user_id> [备注]', cap: 'content.manage', d: '通过个人主页',
    run: homeReview(true),
  },
  {
    n: 'home-no', g: '内容', u: 'home-no <user_id> [原因]', cap: 'content.manage', d: '退回个人主页',
    run: homeReview(false),
  },
  {
    n: 'home-rm', g: '内容', u: 'home-rm <user_id>', cap: 'content.manage', d: '删掉个人主页',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：home-rm <user_id>')];
      const r = await ctx.call('POST', '/homes/delete', { user_id: p[0] });
      if (!r.ok) return fail(r);
      return [S('已删除 ' + p[0] + ' 的个人主页')];
    },
  },
  {
    n: 'crisis', g: '内容', u: 'crisis [--state open|handled]', cap: 'content.manage', d: '紧急求助列表',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/crisis' + qs(o));
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.alerts || r.data.list)) || [];
      const out = [H(`紧急求助 ${list.length} 条`)];
      for (const x of list) out.push(L(`[${x.state}] ${x.nickname || x.user_id} · ${fmtT(x.created_at)} · ${x.id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'crisis-ok', g: '内容', u: 'crisis-ok <告警id> [备注]', cap: 'content.manage', d: '标记已处理',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：crisis-ok <告警id> [备注]')];
      const r = await ctx.call('POST', '/crisis/handle', { id: p[0], note: p.slice(1).join(' ') });
      if (!r.ok) return fail(r);
      return [S('已标记处理：' + p[0])];
    },
  },
  {
    n: 'crisis-reopen', g: '内容', u: 'crisis-reopen <告警id>', cap: 'content.manage', d: '重开紧急求助',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：crisis-reopen <告警id>')];
      const r = await ctx.call('POST', '/crisis/handle', { id: p[0], action: 'reopen' });
      if (!r.ok) return fail(r);
      return [S('已重开：' + p[0])];
    },
  },
  {
    n: 'memorials', g: '内容', u: 'memorials', cap: 'content.manage', d: '纪念墙',
    run: async (ctx) => {
      const r = await ctx.call('GET', '/memorials');
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.list || r.data.memorials)) || [];
      const out = [H(`纪念 ${list.length} 条`)];
      for (const x of list) out.push(L(`${x.name || '(无名)'} · ${x.years || '—'} · ${x.city || '—'} · ${x.visible ? '显示' : '隐藏'} · ${x.id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'memorial-rm', g: '内容', u: 'memorial-rm <id>', cap: 'content.manage', d: '删一条纪念',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：memorial-rm <id>')];
      const r = await ctx.call('POST', '/memorials/delete', { id: p[0] });
      if (!r.ok) return fail(r);
      return [S('已删除 ' + p[0])];
    },
  },

  /* ---- 工单 ---- */
  {
    n: 'tickets', g: '工单', u: 'tickets [--status open|working|done]', cap: 'user.manage', d: '工单列表',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/tickets' + qs(o));
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.tickets || r.data.list)) || [];
      const out = [H(`工单 ${list.length} 条`)];
      for (const x of list) out.push(L(`[${x.status}] ${x.title || (x.body || '').slice(0, 30)} · ${x.nickname || ''} · ${fmtT(x.updated_at || x.created_at)} · ${x.id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'ticket', g: '工单', u: 'ticket <id>', cap: 'user.manage', d: '看一条工单和它的对话',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：ticket <id>')];
      const r = await ctx.call('GET', '/ticket?id=' + encodeURIComponent(p[0]));
      if (!r.ok) return fail(r);
      const t = r.data.ticket || {};
      const out = [H(t.title || '工单'), L(`状态  ${t.status} · ${t.nickname || ''} ${t.uid || ''}`)];
      if (t.block && t.block.active) out.push(W(`该用户工单权限：已禁止${t.block.permanent ? '（永久）' : '（到 ' + fmtT(t.block.until) + '）'}`));
      for (const m of (r.data.messages || [])) out.push(L(`  ${m.author_type === 'admin' ? '管理员' : '用户'}  ${m.body}`));
      return out;
    },
  },
  {
    n: 'ticket-reply', g: '工单', u: 'ticket-reply <id> <内容>', cap: 'user.manage', d: '回复工单',
    run: async (ctx, p) => {
      if (!p[0] || p.length < 2) return [E('用法：ticket-reply <id> <内容>')];
      const r = await ctx.call('POST', '/tickets/reply', { id: p[0], body: p.slice(1).join(' ') });
      if (!r.ok) return fail(r);
      return [S('已回复 ' + p[0])];
    },
  },
  {
    n: 'ticket-block', g: '工单', u: 'ticket-block <id> <天数|forever>', cap: 'user.manage', d: '禁止某人再提工单',
    run: async (ctx, p) => {
      if (!p[0] || !p[1]) return [E('用法：ticket-block <id> <天数|forever>')];
      const days = p[1] === 'forever' ? 'forever' : Number(p[1]);
      const r = await ctx.call('POST', '/tickets/block', { id: p[0], days });
      if (!r.ok) return fail(r);
      return [S(`已禁止 ${p[1] === 'forever' ? '永久' : days + ' 天'}`)];
    },
  },
  {
    n: 'ticket-unblock', g: '工单', u: 'ticket-unblock <id>', cap: 'user.manage', d: '解除工单禁止',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：ticket-unblock <id>')];
      const r = await ctx.call('POST', '/tickets/block', { id: p[0], action: 'unblock' });
      if (!r.ok) return fail(r);
      return [S('已解除')];
    },
  },

  /* ---- 秩序 ---- */
  {
    n: 'shadow', g: '秩序', u: 'shadow [user_id]', cap: 'user.manage', d: '影子封禁列表，或看某个人',
    run: async (ctx, p) => {
      const r = await ctx.call('GET', '/shadow' + (p[0] ? '?user_id=' + encodeURIComponent(p[0]) : ''));
      if (!r.ok) return fail(r);
      if (p[0]) {
        const b = r.data.ban;
        if (!b) return [D('这个人没有影子封禁记录'), D('默认期限 ' + r.data.defaultDays + ' 天')];
        return [H(b.nickname || b.user_id), L(`状态  ${b.lifted_at ? '已解除' : (b.active ? '生效中' : '已过期')}`),
          L(`原因  ${b.reason || '—'}`), L(`到期  ${fmtT(b.expires_at)}`), D('操作人 ' + (b.by_admin || '—'))];
      }
      const list = r.data.list || [];
      const out = [H(`影子封禁 ${list.length} 条（默认 ${r.data.defaultDays} 天）`)];
      for (const x of list) out.push(L(`${x.nickname || x.user_id} · ${x.active ? '生效中' : '已过期'} · 剩 ${x.days_left} 天 · ${x.reason || '—'} · ${x.user_id}`));
      if (!list.length) out.push(D('没有生效中的'));
      out.push(D('豁免板块：' + Object.values(r.data.exempt || {}).join(' ')));
      return out;
    },
  },
  {
    n: 'shadow-set', g: '秩序', u: 'shadow-set <user_id> [天数] [原因]', cap: 'user.manage', d: '上影子封禁',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：shadow-set <user_id> [天数] [原因]')];
      const body = { user_id: p[0] };
      if (p[1] !== undefined) body.days = Number(p[1]);
      if (p.length > 2) body.reason = p.slice(2).join(' ');
      const r = await ctx.call('POST', '/shadow/apply', body);
      if (!r.ok) return fail(r);
      return [S(`已上影子封禁 ${r.data.days} 天，到 ${fmtT(r.data.expires_at)}`)];
    },
  },
  {
    n: 'shadow-off', g: '秩序', u: 'shadow-off <user_id>', cap: 'user.manage', d: '解除影子封禁',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：shadow-off <user_id>')];
      const r = await ctx.call('POST', '/shadow/lift', { user_id: p[0] });
      if (!r.ok) return fail(r);
      return [S('已解除 ' + p[0])];
    },
  },
  {
    n: 'trust', g: '秩序', u: 'trust <user_id>', cap: 'user.manage', d: '看信誉分和变动记录',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：trust <user_id>')];
      const r = await ctx.call('GET', '/trust?user_id=' + encodeURIComponent(p[0]));
      if (!r.ok) return fail(r);
      const d = r.data;
      const out = [H(`信誉分 ${d.score !== undefined ? d.score : ''} ${d.band || ''}`.trim())];
      for (const e of (d.events || []).slice(0, 20)) out.push(L(`${e.delta > 0 ? '+' : ''}${e.delta}  ${e.reason}  ${fmtT(e.created_at)}`));
      if (!(d.events || []).length) out.push(D('没有变动记录'));
      return out;
    },
  },
  {
    n: 'trust-set', g: '秩序', u: 'trust-set <user_id> <增减分> [说明]', cap: 'user.manage', d: '人工调整信誉分',
    run: async (ctx, p) => {
      if (!p[0] || p[1] === undefined) return [E('用法：trust-set <user_id> <增减分> [说明]')];
      const r = await ctx.call('POST', '/trust/adjust', { user_id: p[0], delta: Number(p[1]), note: p.slice(2).join(' ') });
      if (!r.ok) return fail(r);
      return [S(`已调整 ${p[1]}，现在 ${r.data.score}`)];
    },
  },
  {
    n: 'triage', g: '秩序', u: 'triage [--state pending]', cap: 'review.use', d: 'AI 分诊队列',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/triage' + qs(o));
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.list || r.data.queue)) || [];
      const out = [H(`分诊 ${list.length} 条`)];
      for (const x of list) out.push(L(`[${x.state}] ${x.kind || ''} ${x.level || ''} ${(x.content || '').slice(0, 40).replace(/\s+/g, ' ')} · ${x.id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'triage-ok', g: '秩序', u: 'triage-ok <id>', cap: 'review.use', d: '标记分诊看过了',
    run: (ctx, p) => triageAct(ctx, p, 'review'),
  },
  {
    n: 'triage-off', g: '秩序', u: 'triage-off <id>', cap: 'review.use', d: '分诊撤下',
    run: (ctx, p) => triageAct(ctx, p, 'dismiss'),
  },

  /* ---- 运营 ---- */
  {
    n: 'quiz', g: '运营', u: 'quiz [--status pending|active|off|rejected] [--cat 分类] [--q 关键词] [--page 1]',
    cap: 'ops.manage', d: '题库',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/quiz' + qs(o));
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.list || r.data.questions)) || [];
      const out = [H(`题目 ${list.length} 条`)];
      for (const x of list) out.push(L(`[${x.status}] ${(x.q || '').slice(0, 36).replace(/\s+/g, ' ')} · ${x.cat || ''} · ${x.id}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'quiz-ok', g: '运营', u: 'quiz-ok <id>', cap: 'ops.manage', d: '通过一道待审题',
    run: (ctx, p) => quizReview(ctx, p, true),
  },
  {
    n: 'quiz-no', g: '运营', u: 'quiz-no <id>', cap: 'ops.manage', d: '驳回一道待审题',
    run: (ctx, p) => quizReview(ctx, p, false),
  },
  {
    n: 'quiz-off', g: '运营', u: 'quiz-off <id>', cap: 'ops.manage', d: '下架一道题',
    run: (ctx, p) => quizStatus(ctx, p, 'off'),
  },
  {
    n: 'quiz-on', g: '运营', u: 'quiz-on <id>', cap: 'ops.manage', d: '恢复一道题',
    run: (ctx, p) => quizStatus(ctx, p, 'active'),
  },
  {
    n: 'quiz-rm', g: '运营', u: 'quiz-rm <id>', cap: 'ops.manage', d: '彻底删一道题（需先下架）',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：quiz-rm <id>')];
      const r = await ctx.call('POST', '/quiz/delete', { id: p[0] });
      if (!r.ok) return fail(r);
      return [S('已删除 ' + p[0])];
    },
  },
  {
    n: 'invites', g: '运营', u: 'invites', cap: 'ops.manage', d: '邀请码列表',
    run: async (ctx) => {
      const r = await ctx.call('GET', '/invites');
      if (!r.ok) return fail(r);
      const list = (r.data && (r.data.list || r.data.invites)) || [];
      const out = [H(`邀请码 ${list.length} 个`)];
      for (const x of list) out.push(L(`${x.code} · 用 ${x.uses}/${x.max_uses} · ${x.disabled ? '已停用' : (x.expires_at ? '到 ' + fmtT(x.expires_at) : '永久')}${x.note ? ' · ' + x.note : ''}`));
      if (!list.length) out.push(D('没有'));
      return out;
    },
  },
  {
    n: 'invite-new', g: '运营', u: 'invite-new [次数] [天数] [备注]', cap: 'ops.manage', d: '生成邀请码',
    run: async (ctx, p) => {
      const body = {};
      if (p[0] !== undefined) body.max_uses = Number(p[0]);
      if (p[1] !== undefined) body.days = Number(p[1]);
      if (p.length > 2) body.note = p.slice(2).join(' ');
      const r = await ctx.call('POST', '/invites/create', body);
      if (!r.ok) return fail(r);
      return [S('新邀请码 ' + r.data.code)];
    },
  },
  {
    n: 'invite-off', g: '运营', u: 'invite-off <码>', cap: 'ops.manage', d: '停用邀请码',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：invite-off <码>')];
      const r = await ctx.call('POST', '/invites/disable', { code: p[0] });
      if (!r.ok) return fail(r);
      return [S('已停用 ' + p[0])];
    },
  },

  /* ---- 系统 ---- */
  {
    n: 'config', g: '系统', u: 'config', cap: 'system.manage', d: '站点设置',
    run: async (ctx) => {
      const r = await ctx.call('GET', '/config');
      if (!r.ok) return fail(r);
      const c = r.data.config || {};
      const out = [H('站点设置')];
      for (const [k, v] of Object.entries(c)) {
        if (k === 'home_md') { out.push(D(`home_md  ${String(v).length} 字`)); continue; }
        out.push(L(`${k}  ${v === '' || v == null ? '（空）' : v}`));
      }
      if (r.data.stats) out.push(D('题库 ' + JSON.stringify(r.data.stats)));
      return out;
    },
  },
  {
    n: 'config-set', g: '系统', u: 'config-set <键> <值>', cap: 'system.manage', d: '改一项站点设置',
    run: async (ctx, p) => {
      if (!p[0] || p[1] === undefined) return [E('用法：config-set <键> <值>')];
      const k = p[0], raw = p.slice(1).join(' ');
      const body = {};
      if (k === 'registration_open' || k === 'invite_required') {
        const v = raw.toLowerCase();
        if (!ON.has(v) && !OFF.has(v)) return [E('这个键只能是 on/off')];
        body[k] = ON.has(v);
      } else if (k === 'home_md') {
        return [E('主页正文用 home-set，别在这里改')];
      } else if (['gate_optional', 'gate_required', 'gate_pass_score', 'group_create_cost'].includes(k)) {
        body[k] = Number(raw);
      } else {
        body[k] = raw;
      }
      const r = await ctx.call('POST', '/config', body);
      if (!r.ok) return fail(r);
      return [S(`已设置 ${k} = ${body[k]}`)];
    },
  },
  {
    n: 'home-set', g: '系统', u: 'home-set <Markdown 正文>', cap: 'system.manage', d: '改主页正文',
    run: async (ctx, p) => {
      if (!p.length) return [E('用法：home-set <Markdown 正文>')];
      const md = p.join(' ').replace(/\\n/g, '\n');
      const r = await ctx.call('POST', '/home', { md });
      if (!r.ok) return fail(r);
      return [S(`主页已更新，${md.length} 字`)];
    },
  },
  {
    n: 'audit', g: '系统', u: 'audit [--page 1]', cap: 'system.manage', d: '操作日志',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/audit' + qs(o));
      if (!r.ok) return fail(r);
      const d = r.data;
      const out = [H(`操作日志 共 ${d.total} 条 · 第 ${d.page}/${d.pages} 页`)];
      for (const x of (d.items || [])) out.push(L(`${fmtT(x.created_at)}  ${x.actor_id || '—'}  ${x.text || x.action}  ${x.target || ''}`));
      return out;
    },
  },
  {
    n: 'errors', g: '系统', u: 'errors [--sort count] [--days 7] [--limit 100]', cap: 'system.manage', d: '错误记录（线上 500 都落在这里）',
    run: async (ctx, p, o) => {
      const r = await ctx.call('GET', '/errors' + qs(o));
      if (!r.ok) return fail(r);
      const d = r.data;
      if (d.error) return [W('读不到 error_log：' + d.error), D('多半是这张表的迁移没跑：node scripts\\migrate.mjs --persist <库目录>')];
      const out = [H(`错误记录 ${d.total} 条（累计触发 ${d.hits} 次）· 按${d.sort === 'count' ? '次数' : '最近'}排`)];
      if (!d.errors.length) return [...out, S('没有记录，很干净')];
      for (const x of d.errors) {
        out.push(L(`${fmtT(x.last_at)}  ×${String(x.count).padStart(4)}  ${x.method} ${x.path}`));
        out.push(D(`            ${x.msg}`));
        if (o.v && x.stack) for (const ln of String(x.stack).split('\n').slice(0, 6)) out.push(D('            ' + ln.trim()));
      }
      out.push(D('看堆栈加 --v；删一条 error-clear <hash>；删干净 error-clear --all'));
      return out;
    },
  },
  {
    n: 'error-clear', g: '系统', u: 'error-clear [<hash...>] [--all] [--days 30]', cap: 'system.manage', d: '删错误记录（不传就删超过 30 天的）',
    run: async (ctx, p, o) => {
      if (o['dry-run']) {
        const r = await ctx.call('GET', '/errors');
        if (!r.ok) return fail(r);
        const list = (r.data.errors || []);
        const stale = list.filter(x => Date.now() / 1000 - x.last_at > 30 * 86400);
        return [H('预演：不真删'), L(`库内共 ${r.data.total} 条，其中超过 30 天没再出现的 ${stale.length} 条`), D('去掉 --dry-run 才真删')];
      }
      const body = {};
      const hashes = p.filter(x => /^[a-f0-9]{8,64}$/i.test(x));
      if (hashes.length) body.hashes = hashes;
      if (o.all) body.all = true;
      const r = await ctx.call('POST', '/errors/clear', body);
      if (!r.ok) return fail(r);
      if (r.data && r.data.ok === false) return [E('删除失败：' + (r.data.error || '未知'))];
      return [S(`已删除 ${r.data.deleted} 条`), D(body.all ? '（清空）' : hashes.length ? '（按 hash）' : '（超过 30 天的）')];
    },
  },
  {
    n: 'cleanup', g: '系统', u: 'cleanup [--run]', cap: 'system.manage', d: '清理过期数据（默认只预演，--run 才真删）',
    run: async (ctx, p, o) => {
      const dry = !o.run;
      const r = dry
        ? await ctx.call('GET', '/cleanup')
        : await ctx.call('POST', '/cleanup', { dryRun: false });
      if (!r.ok) return fail(r);
      const d = r.data;
      const out = [H(`过期数据清理 · ${dry ? '预演（不真删）' : '已执行'} · 合计 ${d.total} 行`)];
      for (const x of d.rules) {
        if (x.error) { out.push(W(`  ${x.label}  ${x.error}`)); continue; }
        out.push(L(`  ${String(x.affected).padStart(6)}  ${x.label}`, x.affected ? 'ok' : 'dim'));
      }
      if (dry) out.push(D('确认没问题后加 --run 真删。R2 附件只在群清理里动。'));
      else out.push(S(`已清理 ${d.total} 行`));
      return out;
    },
  },
  {
    n: 'admins', g: '系统', u: 'admins', cap: 'admin.manage', d: '后台账号列表',
    run: async (ctx) => {
      const r = await ctx.call('GET', '/admins');
      if (!r.ok) return fail(r);
      const d = r.data;
      const out = [H(`后台账号 ${d.admins.length} 个 · 我是 ${d.myLevel} ${d.myRoleName}`)];
      for (const a of d.admins) out.push(L(`${a.level} ${a.roleName} · ${a.username}${a.disabled ? '（停用）' : ''} · 建于 ${fmtT(a.created_at)} · ${a.id}`));
      return out;
    },
  },
  {
    n: 'admin-new', g: '系统', u: 'admin-new <用户名> <密码> [等级]', cap: 'admin.manage', d: '建后台账号',
    run: async (ctx, p) => {
      if (!p[0] || !p[1]) return [E('用法：admin-new <用户名> <密码> [等级]')];
      const body = { username: p[0], password: p[1], confirm: p[1] };
      if (p[2] !== undefined) body.level = Number(p[2]);
      const r = await ctx.call('POST', '/admins/create', body);
      if (!r.ok) return fail(r);
      return [S(`已创建 ${r.data.username}（${r.data.level} ${r.data.roleName}）`)];
    },
  },
  {
    n: 'admin-level', g: '系统', u: 'admin-level <用户名|id> <等级>', cap: 'admin.manage', d: '改别人的等级（会踢掉对方登录）',
    run: async (ctx, p) => {
      if (!p[0] || p[1] === undefined) return [E('用法：admin-level <用户名|id> <等级>')];
      const a = await findAdmin(ctx, p[0]);
      if (!a) return [E('找不到这个后台账号：' + p[0])];
      const lv = Number(p[1]);
      if (!ADMIN_LEVELS.includes(lv)) return [E('等级只能是 ' + ADMIN_LEVELS.join(' / '))];
      const r = await ctx.call('POST', '/admins/level', { id: a.id, level: lv });
      if (!r.ok) return fail(r);
      return [S(`${a.username} 的等级改成 ${lv} ${r.data.roleName}`)];
    },
  },
  {
    n: 'admin-rm', g: '系统', u: 'admin-rm <用户名|id>', cap: 'admin.manage', d: '删后台账号',
    run: async (ctx, p) => {
      if (!p[0]) return [E('用法：admin-rm <用户名|id>')];
      const a = await findAdmin(ctx, p[0]);
      if (!a) return [E('找不到这个后台账号：' + p[0])];
      const r = await ctx.call('POST', '/admins/delete', { id: a.id });
      if (!r.ok) return fail(r);
      return [S('已删除 ' + a.username)];
    },
  },
];

const BY_NAME = new Map(CMDS.map(c => [c.n, c]));

/* ---------------- 复用的小命令体 ---------------- */

async function batch(ctx, p, action) {
  const kind = p[0];
  const list = ids(p.slice(1));
  if (!kind || !list.length) return [E(`用法：${action} <profile|quiz|triage> <id...>`)];
  const r = await ctx.call('POST', '/review/batch', { kind, action, ids: list });
  if (!r.ok) return fail(r);
  const d = r.data;
  const out = [S(`${action} ${kind}：成功 ${d.done} 条，跳过 ${d.missed.length} 条`)];
  if (d.missed.length) out.push(W('跳过（状态已变或不存在）：' + d.missed.join(' ')));
  return out;
}

function homeReview(approve) {
  return async (ctx, p) => {
    if (!p[0]) return [E('用法：' + (approve ? 'home-ok' : 'home-no') + ' <user_id> [说明]')];
    const r = await ctx.call('POST', '/homes/review', { user_id: p[0], approve, reason: p.slice(1).join(' ') });
    if (!r.ok) return fail(r);
    return [S(`${approve ? '通过' : '退回'}了 ${p[0]} 的个人主页`)];
  };
}

async function triageAct(ctx, p, action) {
  if (!p[0]) return [E('用法：triage-ok/triage-off <id>')];
  const r = await ctx.call('POST', '/triage/review', { id: p[0], action });
  if (!r.ok) return fail(r);
  return [S(`分诊 ${p[0]} → ${r.data.state}`)];
}

async function quizReview(ctx, p, approve) {
  if (!p[0]) return [E('用法：quiz-ok/quiz-no <id>')];
  const r = await ctx.call('POST', '/quiz/review', { id: p[0], approve });
  if (!r.ok) return fail(r);
  return [S(`题目 ${p[0]} → ${r.data.status}`)];
}

async function quizStatus(ctx, p, status) {
  if (!p[0]) return [E('用法：quiz-off/quiz-on <id>')];
  const r = await ctx.call('POST', '/quiz/status', { id: p[0], status });
  if (!r.ok) return fail(r);
  return [S(`题目 ${p[0]} → ${r.data.status}`)];
}

/* ---------------- 入口 ---------------- */

// 行数上限：命令能一次列 200 条记录，但没必要把 1MB 塞进一次响应。
const MAX_LINES = 400;

export async function runTerm(ctx, line) {
  const raw = String(line || '').trim();
  if (!raw) return { ok: true, lines: [] };
  if (raw.length > 2000) return { ok: false, lines: [E('命令太长了')] };

  let argv;
  try { argv = tokenize(raw); } catch (e) { return { ok: false, lines: [E(e.message)] }; }
  if (!argv.length) return { ok: true, lines: [] };

  const name = argv[0];
  const cmd = BY_NAME.get(name);
  if (!cmd) {
    // 敲错时给一条最接近的，别让人对着 40 条命令找
    const near = CMDS.map(c => c.n).filter(n => n.startsWith(name.slice(0, 3)));
    return { ok: false, lines: [E('没有这个命令：' + name), D(near.length ? '你是不是想用：' + near.join(' ') : '输入 help 看全部命令')] };
  }
  if (cmd.cap && !capsOf(ctx.level).includes(cmd.cap)) {
    return { ok: false, lines: [E(`你的等级（${ctx.level} ${roleOf(ctx.level).name}）用不了这个命令`), D('需要能力：' + cmd.cap)] };
  }

  const { pos, opt } = parseFlags(argv.slice(1));
  let lines;
  try {
    lines = await cmd.run(ctx, pos, opt);
  } catch (e) {
    return { ok: false, lines: [E('命令执行出错：' + (e && e.message ? e.message : e))] };
  }
  if (!Array.isArray(lines)) lines = [L(String(lines))];
  if (lines.length > MAX_LINES) lines = lines.slice(0, MAX_LINES).concat([D(`……还有 ${lines.length - MAX_LINES} 行未显示`)]);
  const bad = lines.some(x => x && x.c === 'err');
  return { ok: !bad, lines: lines.filter(Boolean) };
}

export const TERM_COMMANDS = CMDS.map(c => ({ n: c.n, g: c.g, u: c.u, cap: c.cap, d: c.d }));
