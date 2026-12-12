import { now, uid, json, err, audit } from './lib.js';
import { getSiteConfig } from './site.js';
import { boardName } from './boards.js';

// 紧急求助：发进 sos 版就落一条告警，告警只给管理员看。
// 帖子本身也只有发帖人和管理员能读（见 posts.js）。本站不是急救机构，只能推热线。

// 关键词检索已按要求关闭，只有发进 sos 版才告警（见 posts.js 的 createPost）。
// 正则留着：已排除「想死你了」这类口头语，以后要开回来直接接上。
const CRISIS_RE = /(自杀|自尽|轻生|想死(?!你)|不想活|活不下去|活着没意思|活着没意义|结束(自己|生命)|了结自己|自残|割腕|跳楼|烧炭|一了百了)/;

export function crisisKeywordHit(content) {
  const m = String(content || '').match(CRISIS_RE);
  return m ? m[1] : '';
}

// 提醒邮件里的热线，和前台卡片同一套
export const CRISIS_LINES = [
  ['大陆 24 小时心理援助热线', '12356', 'tel:12356'],
  ['北京心理危机研究与干预中心', '010-82951332', 'tel:01082951332'],
  ['希望 24 热线', '400-161-9995', 'tel:4001619995'],
  ['急救 / 报警', '120 / 110', 'tel:120'],
  ['台湾安心专线', '1925', 'tel:1925'],
  ['香港撒玛利亚防止自杀会', '2896 0000', 'tel:28960000'],
];

export async function crisisOpenCount(env) {
  try {
    return (await env.DB.prepare("SELECT COUNT(*) n FROM crisis_alerts WHERE state = 'open'").first('n')) || 0;
  } catch { return 0; }
}

async function sendCrisisMail(env, info) {
  let cfg = {};
  try { cfg = await getSiteConfig(env); } catch {}
  const to = String(cfg.crisis_alert_email || '')
    .split(/[,;\s]+/).map(s => s.trim())
    .filter(e => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e));
  if (!to.length) return 'none';
  const origin = info.origin || '';
  const text = [
    `有一个用户的帖子需要马上看一眼（${info.source === 'board' ? '发在「紧急求助」版' : '命中自杀/自伤关键词「' + info.hit + '」'}）。`,
    '',
    `昵称：${info.nickname || '（未填）'}`,
    `城市：${info.city || '（未填）'}`,
    `邮箱：${info.email || '（无）'}`,
    `时间：${new Date((info.at || now()) * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`,
    '',
    '内容：',
    String(info.content || '').slice(0, 500),
    '',
    origin ? `后台处理：${origin}/admin` : '',
    '',
    '处理提示：先设法确认对方现在是否安全（站内私信/邮箱），把 12356、120 / 110 再给一次；',
    '不要承诺替对方保密到无法求助，也不要一个人扛——必要时联系当地急救。',
  ].filter(Boolean).join('\n');
  if (env.DEV_MODE === '1' && !env.RESEND_API_KEY) {
    console.log('[DEV][CRISIS] 本该发邮件给 ' + to.join(',') + '：\n' + text);
    return 'dev';
  }
  if (!env.RESEND_API_KEY) return 'none';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM, to,
        subject: `[${env.SITE_NAME || 'MTF群岛'}] 紧急求助，请尽快处理`,
        text,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error('[CRISIS][MAIL] Resend 返回', r.status, await r.text().catch(() => ''));
    return r.ok ? 'resend' : 'fail';
  } catch (e) {
    console.error('[CRISIS][MAIL] 发送失败', e && e.message);
    return 'fail';
  }
}

// 落告警并发提醒邮件；调用方包了 try/catch，告警失败不能带崩发帖。
export async function notifyCrisis(env, { postId, userId, content, source, hit, origin }) {
  const dup = await env.DB.prepare('SELECT id FROM crisis_alerts WHERE post_id = ? LIMIT 1').bind(postId).first('id');
  if (dup) return dup;
  const id = uid();
  await env.DB.prepare('INSERT INTO crisis_alerts (id, post_id, user_id, source, state, created_at) VALUES (?,?,?,?,?,?)')
    .bind(id, postId, userId, source === 'board' ? 'board' : 'keyword', 'open', now()).run();
  const u = await env.DB.prepare('SELECT nickname, city, email FROM users WHERE id = ?').bind(userId).first();
  await sendCrisisMail(env, {
    origin, source, hit,
    nickname: u && u.nickname, city: u && u.city, email: u && u.email,
    content, at: now(),
  });
  try { await audit(env, userId, 'crisis_alert', postId); } catch {}
  return id;
}

export async function listCrisis(env, url) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const per = 30;
  const want = url.searchParams.get('state') || 'open';
  const state = ['open', 'handled', 'all'].includes(want) ? want : 'open';
  const where = state === 'all' ? '' : 'WHERE c.state = ?';
  const args = state === 'all' ? [] : [state];
  const rows = await env.DB.prepare(`SELECT c.*, p.content, p.board, u.nickname, u.city, u.email, u.uid
    FROM crisis_alerts c
    LEFT JOIN posts p ON p.id = c.post_id
    LEFT JOIN users u ON u.id = c.user_id
    ${where}
    ORDER BY (c.state = 'open') DESC, c.created_at DESC LIMIT ? OFFSET ?`)
    .bind(...args, per, (page - 1) * per).all();
  const total = (await env.DB.prepare(`SELECT COUNT(*) n FROM crisis_alerts c ${where}`).bind(...args).first('n')) || 0;
  const open = (await env.DB.prepare("SELECT COUNT(*) n FROM crisis_alerts WHERE state = 'open'").first('n')) || 0;
  const handled = (await env.DB.prepare("SELECT COUNT(*) n FROM crisis_alerts WHERE state = 'handled'").first('n')) || 0;
  return json({
    total, open, handled, page, pages: Math.max(1, Math.ceil(total / per)), state,
    items: rows.results.map(r => ({
      id: r.id, post_id: r.post_id, user_id: r.user_id,
      content: r.content || '', deleted: r.content == null,
      board: r.board || '', boardName: boardName(r.board),
      nickname: r.nickname || '未命名', city: r.city || '', email: r.email || '', uid: r.uid || '',
      source: r.source, state: r.state, note: r.note || '',
      created_at: r.created_at, handled_at: r.handled_at,
    })),
  });
}

export async function handleCrisis(env, who, req) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const action = b.action === 'reopen' ? 'open' : 'handled';
  const row = await env.DB.prepare('SELECT id, state FROM crisis_alerts WHERE id = ?').bind(id).first();
  if (!row) return err('告警不存在', 404);
  const note = String(b.note ?? '').trim().slice(0, 300);
  if (action === 'handled') {
    await env.DB.prepare("UPDATE crisis_alerts SET state = 'handled', note = ?, handled_by = ?, handled_at = ? WHERE id = ?")
      .bind(note, who, now(), id).run();
  } else {
    await env.DB.prepare("UPDATE crisis_alerts SET state = 'open', note = ?, handled_by = NULL, handled_at = NULL WHERE id = ?")
      .bind(note, id).run();
  }
  await audit(env, who, action === 'handled' ? 'crisis_handle' : 'crisis_reopen', id);
  return json({ ok: true, state: action });
}
