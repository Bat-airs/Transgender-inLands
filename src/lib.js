export const now = () => Math.floor(Date.now() / 1000);
export const uid = () => crypto.randomUUID().replace(/-/g, '');

// 用户 UID：8 位数字、首位非 0。id 不外传，对外加好友用 UID。
export function userUid() {
  const n = crypto.getRandomValues(new Uint32Array(8));
  return String(1 + n[0] % 9) + Array.from(n.subarray(1), x => x % 10).join('');
}

export async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'no-store', ...headers },
  });
}
export const err = (msg, status = 400) => json({ error: msg }, status);

// 用户名（handle）：英文开头、3–20 位、只允许字母数字下划线；区分大小写
export const HANDLE_RE = /^[A-Za-z][A-Za-z0-9_]{2,19}$/;
export const HANDLE_TIP = '用户名是注册必填项：英文字母开头，3–20 位，只能用字母、数字、下划线';

// 上海时区日期
export function shanghaiDay(t = Date.now()) {
  return new Date(t + 8 * 3600e3).toISOString().slice(0, 10);
}

export function normalizeEmail(raw) {
  let e = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!/^[^@]+@[^@]+\.[a-z]{2,}$/.test(e)) return null;
  let [local, domain] = e.split('@');
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.split('+')[0].replace(/\./g, '');
    domain = 'gmail.com';
  }
  return `${local}@${domain}`;
}

// 常见一次性邮箱，上线前换成 disposable-email-domains 全量名单
const DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'temp-mail.org',
  'yopmail.com', 'trashmail.com', 'sharklasers.com', 'getnada.com', 'tempmail.com',
]);
export const isDisposable = email => DISPOSABLE.has(email.split('@')[1]);

export const CITIES = ['北京','天津','河北','山西','内蒙古','辽宁','吉林','黑龙江','上海','江苏','浙江','安徽','福建','江西','山东','河南','湖北','湖南','广东','广西','海南','重庆','四川','贵州','云南','西藏','陕西','甘肃','青海','宁夏','新疆','台湾','香港','澳门'];
export const INTENTS = { chat: '聊天', meal: '约饭', love: '恋爱', help: '互助' };
export const GENDERS = { mtf: 'MTF', mtx: 'MTX', ftm: 'FTM', ftx: 'FTX', ally_m: '友跨顺男', ally_f: '友跨顺女' };

// 读 JSON 列。老数据可能多转义一层，一条坏记录就能让名录接口 500，
// 所以这里永不抛错，解不出来就当空数组。
export function jsonList(v) {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || !v) return [];
  let s = v;
  for (let i = 0; i < 3; i++) {
    try {
      const r = JSON.parse(s);
      if (Array.isArray(r)) return r;
      if (typeof r !== 'string') return [];
      s = r;                    // 存的是"被字符串化的数组"，再解一层
      continue;
    } catch {
      s = s.replace(/\\"/g, '"');  // 唯一已知的坏法：引号前多了反斜杠
    }
  }
  return [];
}

const BANNED_WORDS = ['药代', '代购', '转账', '激素', '手术中介', '包养', '加微信付费'];
export const hasBannedWord = s => BANNED_WORDS.some(w => String(s || '').includes(w));

export function getCookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}

export async function audit(env, actor, action, target) {
  await env.DB.prepare('INSERT INTO audit_log (id, actor_id, action, target, created_at) VALUES (?,?,?,?,?)')
    .bind(uid(), actor, action, target, now()).run();
}

// 返回 'dev' | 'resend' | 'none' | 'fail'
export async function sendCode(env, email, code) {
  if (env.DEV_MODE === '1') { console.log(`[DEV] ${email} 的验证码：${code}`); return 'dev'; }
  if (!env.RESEND_API_KEY) { console.error(`[MAIL] 没配 RESEND_API_KEY，${email} 的验证码没发出去。要测试的话把 DEV_MODE 设成 1`); return 'none'; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM, to: email,
      subject: `${env.SITE_NAME} 登录码 ${code}`,
      text: `你的登录码是 ${code}，10 分钟内有效。\n\n如果不是你本人操作，忽略这封邮件即可。`,
    }),
  });
  if (!r.ok) console.error('[MAIL] Resend 返回', r.status, await r.text().catch(() => ''));
  return r.ok ? 'resend' : 'fail';
}

export async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return env.DEV_MODE === '1';
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token || '');
  if (ip) body.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  return (await r.json()).success === true;
}

/* 联系方式：新版存 JSON 数组，老数据回退到 contact_type/value */
/* type 可以存短码，也可以是用户自定义名称（≤16 字） */
export const CONTACT_TYPES = { qq: 'QQ', tg: 'TG', wechat: '微信', email: '邮箱', other: '其他' };
const TYPE_BY_LABEL = Object.fromEntries(Object.entries(CONTACT_TYPES).map(([k, v]) => [v.toLowerCase(), k]));
export function normContactType(raw) {
  const s = String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ').slice(0, 16);
  if (!s) return 'other';
  const low = s.toLowerCase();
  if (CONTACT_TYPES[low]) return low;           // 'qq' / 'QQ' 之类
  if (TYPE_BY_LABEL[low]) return TYPE_BY_LABEL[low];
  // 自定义名称：只留中文、字母、数字和少量安全符号
  const clean = s.replace(/[^\u4e00-\u9fa5A-Za-z0-9 _\-.·+@#&]/g, '').trim().slice(0, 16);
  return clean || 'other';
}
export function normContacts(raw, fallbackType = 'other', fallbackValue = '') {
  let list = [];
  try { list = JSON.parse(raw || '[]'); } catch {}
  if (!Array.isArray(list) || !list.length) {
    list = fallbackValue ? [{ type: fallbackType || 'other', value: fallbackValue }] : [];
  }
  const seen = new Set();
  return list.slice(0, 10).map(x => ({
    type: normContactType(x && x.type),
    value: String((x && x.value) || '').trim().slice(0, 64),
  })).filter(x => {
    if (!x.value) return false;
    const k = x.type + '\n' + x.value;
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
}