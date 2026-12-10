// 题库后端：播种、准入抽题、练习、后台增删改、导入。
// 题目本体在 src/quiz.js，首次启动播种进 D1。
// 判分比选项文本不比下标：抽题时选项会打乱。
import { now, uid, json, err, audit } from './lib.js';
import { CATS, QUIZ, GATE_THEMES } from './quiz.js';
import { getGatePlan } from './site.js';

const GATE_TTL = 1800;
const PAPER_TTL = 900;
export const GATE_KINDS = ['optional', 'required', 'fixed'];
export const GATE_KIND_TEXT = { optional: '自选', required: '必答', fixed: '必定出现' };

export const TYPES = { single: '单选', multi: '多选', bool: '判断', fill: '填空', sub: '主观' };
export const BOOL_OPTS = ['正确', '错误'];

function pick(arr, n) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

// 按权重不放回抽题，权重越大越容易中，缺省或非法按 1 算。用于准入卷的自选 / 必答池。
export function weightedSample(arr, n) {
  const pool = arr.slice();
  const out = [];
  const w = q => Math.max(1, Number(q && q.weight) || 1);
  n = Math.min(Math.max(0, Math.floor(n) || 0), pool.length);
  while (out.length < n) {
    const total = pool.reduce((s, q) => s + w(q), 0);
    let r = Math.random() * total;
    let idx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= w(pool[i]);
      if (r < 0) { idx = i; break; }
    }
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

function parseArr(v) {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || !v) return [];
  try { const r = JSON.parse(v); return Array.isArray(r) ? r : []; } catch { return []; }
}

function shuffleOpts(q) {
  const order = pick(q.opts.map((_, i) => i), q.opts.length);
  return {
    id: q.id, cat: q.cat, type: q.type, q: q.q, img: q.img || '',
    opts: order.map(i => q.opts[i]),
    score: q.score, kind: q.gate_kind,
  };
}

// 内置分类加上库里出现过的自定义分类；自定义分类的展示文字就是 cat 本身
function catsWith(list) {
  const out = { ...CATS };
  for (const c of list) if (c && !out[c]) out[c] = c;
  return out;
}

function hex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function sign(env, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.GATE_SECRET || env.OTP_SALT || 'dev-gate'),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)));
}

function rowToQ(r) {
  const type = TYPES[r.type] ? r.type : 'single';
  let opts = parseArr(r.opts).filter(o => o != null);
  if (type === 'bool') opts = BOOL_OPTS.slice();
  let answer = parseArr(r.answer);
  if (!answer.length && type !== 'fill') answer = [r.a];          // 老数据兜底
  if (type === 'fill' || type === 'sub') answer = answer.map(a => String(a));
  else answer = answer.map(Number).filter(i => Number.isInteger(i) && i >= 0 && i < opts.length);
  return {
    id: r.id, cat: r.cat, q: r.q, img: r.img || '', opts, a: r.a, type, answer, why: r.why,
    src: [r.src_name || '', r.src_url || ''], status: r.status,
    score: Math.max(1, Number(r.score) || 1),
    weight: Math.max(1, Number(r.weight) || 1),
    gate_kind: GATE_KINDS.includes(r.gate_kind) ? r.gate_kind : 'optional',
    created_at: r.created_at, updated_at: r.updated_at,
  };
}

/* ---------------- 判分 ---------------- */

// 填空题比对：忽略大小写、空白、全角/半角与常见标点
export function normalizeFill(s) {
  return String(s ?? '')
    .replace(/[\uff01-\uff5e]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s\u3000]+/g, '')
    .replace(/[。．.,，、;；:：!！?？"'“”‘’()（）]/g, '')
    .toLowerCase();
}

export function correctTexts(q) {
  if (q.type === 'fill' || q.type === 'sub') return q.answer.map(String);
  return q.answer.map(i => q.opts[i]).filter(v => v !== undefined && v !== null);
}

export function isAnswered(q, v) {
  if (v === '__unknown__') return true;
  if (q.type === 'multi') return Array.isArray(v) && v.length > 0;
  if (q.type === 'fill' || q.type === 'sub') return String(v ?? '').trim() !== '';
  return String(v ?? '') !== '';
}

export function isCorrect(q, choice) {
  if (choice === '__unknown__' || choice == null) return false;
  if (q.type === 'sub') return false;   // 主观题不自动判分
  const correct = correctTexts(q);
  if (q.type === 'fill') {
    const c = normalizeFill(choice);
    return !!c && correct.some(a => normalizeFill(a) === c);
  }
  if (q.type === 'multi') {
    const chosen = (Array.isArray(choice) ? choice : [choice]).map(String);
    if (!chosen.length || chosen.length !== correct.length) return false;
    const set = new Set(chosen);
    return set.size === correct.length && correct.every(t => set.has(String(t)));
  }
  return String(choice) === String(correct[0]);
}

function chosenText(q, choice) {
  if (choice === '__unknown__') return '不知道';
  if (q.type === 'multi' && Array.isArray(choice)) return choice.join('、');
  return String(choice ?? '');
}

/* ---------------- 播种 ---------------- */

// 只在空表且没播过种时导入；播过之后即便删空也不会复活。
export async function ensureQuizSeeded(env) {
  const flag = await env.DB.prepare("SELECT v FROM quiz_meta WHERE k = 'seed'").first();
  if (flag) return;
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM quiz_questions').first('n');
  if (!n) {
    const ts = now();
    const stmts = QUIZ.map(q => env.DB.prepare(
      `INSERT INTO quiz_questions (id,cat,q,opts,a,type,answer,why,src_name,src_url,status,created_by,updated_by,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,'active','seed','seed',?,?)`)
      .bind(q.id, q.cat, q.q, JSON.stringify(q.opts), q.a, 'single', JSON.stringify([q.a]), q.why, q.src[0] || '', q.src[1] || '', ts, ts));
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  }
  await env.DB.prepare("INSERT OR REPLACE INTO quiz_meta (k, v) VALUES ('seed', ?)").bind(String(now())).run();
}

/* ---------------- 准入测试 ---------------- */

export async function makeGateToken(env, userId) {
  const exp = now() + GATE_TTL;
  return `${exp}.${await sign(env, `gate:${userId}:${exp}`)}`;
}

export async function verifyGateToken(env, userId, token) {
  const m = String(token || '').match(/^(\d{9,11})\.([a-f0-9]{64})$/);
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp < now()) return false;
  return m[2] === await sign(env, `gate:${userId}:${exp}`);
}

// 库里有没有「通过过」的记录：令牌只活 30 分钟且只在 sessionStorage，
// 换标签页或隔天再来就没了，靠这条兜底，别反复拉人重答。
export async function hasGatePass(env, userId) {
  const r = await env.DB.prepare(
    "SELECT 1 AS x FROM quiz_attempts WHERE user_id = ? AND scope = 'gate' AND passed = 1 LIMIT 1"
  ).bind(String(userId || '')).first();
  return !!r;
}

// 卷子指纹：抽到的题号 + 每题内容哈希。题目改过（含分值、角色）卷子就作废，
// 免得拿旧卷按新答案判分。
async function qHash(q) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([q.type, q.q, q.opts, q.answer, q.score, q.gate_kind])));
  return hex(buf).slice(0, 16);
}

async function makePaper(env, userId, qs) {
  const exp = now() + PAPER_TTL;
  const list = (await Promise.all(qs.map(async q => `${q.id}~${await qHash(q)}`))).join(',');
  return `${exp}.${list}.${await sign(env, `paper:${userId}:${list}:${exp}`)}`;
}

async function verifyPaper(env, userId, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [expS, list, sig] = parts;
  const exp = Number(expS);
  if (!Number.isInteger(exp) || exp < now()) return null;
  const items = list.split(',').map(s => {
    const [id, hash] = s.split('~');
    return { id: String(id || ''), hash: String(hash || '') };
  });
  if (!items.length) return null;
  if (items.some(it => !/^[a-z0-9-]{2,40}$/i.test(it.id) || !/^[a-f0-9]{16}$/.test(it.hash))) return null;
  if (sig !== await sign(env, `paper:${userId}:${list}:${exp}`)) return null;
  return items;
}

async function attemptsLastHour(env, userId) {
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM quiz_attempts WHERE user_id = ? AND created_at > ?')
    .bind(userId, now() - 3600).first('n');
  return n || 0;
}

export async function gatePaper(env, me, url) {
  if (me.nickname) return json({ need: false });
  if (await hasGatePass(env, me.id)) return json({ need: false, passed: true });
  const used = await attemptsLastHour(env, me.id);
  if (used >= 8) return err('试太多次了，一小时后再来', 429);
  await ensureQuizSeeded(env);

  // ?theme= 可重复可逗号分隔，没传或传错就全库随机
  const rawThemes = url.searchParams.getAll('theme').concat(url.searchParams.getAll('themes'))
    .flatMap(s => String(s || '').split(',')).map(s => s.trim()).filter(Boolean);
  const themeKeys = [...new Set(rawThemes.filter(k => GATE_THEMES[k]))];
  const themeCats = new Set(themeKeys.flatMap(k => GATE_THEMES[k].cats));

  const all = (await env.DB.prepare("SELECT * FROM quiz_questions WHERE status = 'active'").all())
    .results.map(rowToQ)
    .filter(q => q.type !== 'sub' && (q.type === 'fill' ? q.answer.length > 0 : q.opts.length >= 2));
  const plan = await getGatePlan(env);
  const themed = themeCats.size > 0;
  const inTheme = q => !themed || themeCats.has(q.cat);

  // 卷子 = 所有「必定出现」的题 + N 道自选 + M 道必答，后两者各抽各的
  const fixed = all.filter(q => q.gate_kind === 'fixed');
  const chosen = [...fixed];
  const chosenIds = () => new Set(chosen.map(q => q.id));

  // 方向题不够时从该角色的全部题里补；没选方向就严格报错
  const draw = (kind, need, label) => {
    if (!need) return 0;
    const pool = all.filter(q => q.gate_kind === kind && !chosenIds().has(q.id));
    const prefer = pool.filter(inTheme);
    if (!themed && prefer.length < need) {
      return { error: `题库里${label}不够（要 ${need} 道，只有 ${prefer.length} 道），先补题或去设置里调小` };
    }
    const from = themed && prefer.length < need ? pool : prefer;
    const take = weightedSample(from, Math.min(need, from.length));
    chosen.push(...take);
    return take.length;
  };

  const reqDrawn = draw('required', plan.required, '「必答」题');
  if (reqDrawn && reqDrawn.error) return err(reqDrawn.error, 503);
  const optDrawn = draw('optional', plan.optional, '「自选」题');
  if (optDrawn && optDrawn.error) return err(optDrawn.error, 503);

  if (!chosen.length) return err('卷子空了：后台把自选/必答设为 0，题库里也没有「必定出现」的题', 503);

  const shuffled = pick(chosen, chosen.length);
  const maxScore = shuffled.reduce((n, q) => n + q.score, 0);
  return json({
    need: true, theme: themeKeys.join(','), themes: themeKeys,
    questions: shuffled.map(shuffleOpts),
    passScore: plan.passScore,
    maxScore,
    total: shuffled.length,
    breakdown: { optional: optDrawn, required: reqDrawn, fixed: fixed.length },
    attemptsLeft: 8 - used,
    paper: await makePaper(env, me.id, shuffled),
  });
}

export async function gateSubmit(req, env, me) {
  if (me.nickname) return json({ need: false, passed: true });
  const b = await req.json().catch(() => ({}));
  const answers = b.answers && typeof b.answers === 'object' ? b.answers : {};
  const plan = await getGatePlan(env);
  const items = await verifyPaper(env, me.id, b.paper);
  if (!items) return err('这套题过期了，刷新重新抽一组', 400);

  await ensureQuizSeeded(env);
  const ids = items.map(it => it.id);
  const rows = await env.DB.prepare(
    `SELECT * FROM quiz_questions WHERE status = 'active' AND id IN (${ids.map(() => '?').join(',')})`
  ).bind(...ids).all();
  const map = new Map(rows.results.map(r => [r.id, rowToQ(r)]));
  if (map.size !== ids.length) return err('题目已更新，刷新重新抽一组', 409);
  for (const it of items) {
    if (await qHash(map.get(it.id)) !== it.hash) return err('题目刚被改过，刷新重新抽一组', 409);
  }

  for (const id of ids) {
    if (!isAnswered(map.get(id), answers[id])) return err('每题都要答完，做不出来可以选「不知道」');
  }

  const result = ids.map(id => {
    const q = map.get(id);
    const chosen = answers[id];
    const unknown = chosen === '__unknown__';
    return {
      id, type: q.type, q: q.q, img: q.img || '', opts: q.opts, a: q.answer,
      score: q.score, kind: q.gate_kind,
      ok: !unknown && isCorrect(q, chosen),
      chosenText: chosenText(q, chosen),
      unknown,
      aText: correctTexts(q).join('、'),
      why: q.why, src: q.src,
    };
  });
  const correct = result.filter(i => i.ok).length;
  const maxScore = result.reduce((n, it) => n + it.score, 0);
  const score = result.filter(i => i.ok).reduce((n, it) => n + it.score, 0);
  const passed = score >= plan.passScore;

  await env.DB.prepare('INSERT INTO quiz_attempts (id, user_id, scope, correct, total, passed, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(uid(), me.id, 'gate', correct, result.length, passed ? 1 : 0, now()).run();

  return json({
    passed, score, maxScore, passScore: plan.passScore,
    correct, total: result.length, items: result,
    token: passed ? await makeGateToken(env, me.id) : null,
  });
}

/* ---------------- 题库练习 ---------------- */

export async function practiceList(env, url) {
  await ensureQuizSeeded(env);
  const cat = url.searchParams.get('cat') || '';
  const all = (await env.DB.prepare("SELECT * FROM quiz_questions WHERE status = 'active' ORDER BY cat, id").all())
    .results.map(rowToQ);
  const list = all.filter(q => !cat || q.cat === cat).map(shuffleOpts);
  const catsMap = catsWith([...new Set(all.map(q => q.cat))]);
  return json({
    cats: catsMap, total: list.length,
    counts: Object.fromEntries(Object.keys(catsMap).map(c => [c, all.filter(q => q.cat === c).length])),
    questions: list,
  });
}

export async function practiceAnswer(req, env) {
  const b = await req.json().catch(() => ({}));
  const row = await env.DB.prepare("SELECT * FROM quiz_questions WHERE id = ? AND status = 'active'").bind(String(b.id || '')).first();
  if (!row) return err('没有这道题', 404);
  const q = rowToQ(row);
  const chosen = b.choice;
  const unknown = chosen === '__unknown__';
  if (q.type === 'sub') {
    return json({ subjective: true, ok: false, type: q.type, ref: q.answer[0] || '', aText: q.answer[0] || '', why: q.why, src: q.src, unknown: false });
  }
  return json({
    ok: !unknown && isCorrect(q, chosen),
    type: q.type, a: q.answer, aTexts: correctTexts(q), aText: correctTexts(q).join('、'),
    why: q.why, src: q.src, unknown,
  });
}

/* ---------------- 后台：题库管理 ---------------- */

// 题库的改动写两处：quiz_edit_log 存前后原文（题库页自己回看），
// audit_log 存谁在什么时候做了什么（后台日志页 + 终端的实时事件流）。
// 以前只有前者，结果题库的增删改在「日志」和终端里全是隐形的。
async function logEdit(env, actor, action, id, before, after) {
  await env.DB.prepare('INSERT INTO quiz_edit_log (id, actor, action, question_id, before, after, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(uid(), actor, action, id, before == null ? null : String(before), after == null ? null : String(after), now()).run();
  // 审计动作名沿用 review.js 批量版那套（quiz_approve / quiz_reject …），
  // 这样同一件事不管从哪条路做，日志里是同一个动作名。
  const ACT = { create: 'quiz_create', update: 'quiz_update', approve: 'quiz_approve', reject: 'quiz_reject', off: 'quiz_off', on: 'quiz_on', delete: 'quiz_delete' };
  await audit(env, actor, ACT[action] || ('quiz_' + action), id).catch(() => {});
}

export async function listBank(env, url) {
  await ensureQuizSeeded(env);
  const cat = url.searchParams.get('cat') || '';
  const status = url.searchParams.get('status') || '';
  const type = url.searchParams.get('type') || '';
  const kw = (url.searchParams.get('q') || '').trim().slice(0, 50);

  let sql = 'SELECT * FROM quiz_questions WHERE 1 = 1';
  const args = [];
  if (cat) { sql += ' AND cat = ?'; args.push(cat); }
  if (status) { sql += ' AND status = ?'; args.push(status); }
  if (type) { sql += ' AND type = ?'; args.push(type); }
  if (kw) { sql += ' AND (q LIKE ? OR why LIKE ?)'; args.push(`%${kw}%`, `%${kw}%`); }
  sql += " ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 WHEN 'off' THEN 2 ELSE 3 END, updated_at DESC LIMIT 500";

  const questions = (await env.DB.prepare(sql).bind(...args).all()).results.map(r => {
    const q = rowToQ(r);
    return { ...q, answersText: correctTexts(q) };
  });
  const statusRows = (await env.DB.prepare('SELECT status, COUNT(*) n FROM quiz_questions GROUP BY status').all()).results;
  const counts = Object.fromEntries(['active', 'pending', 'off', 'rejected'].map(s => [s, 0]));
  for (const r of statusRows) counts[r.status] = r.n;
  const catRows = (await env.DB.prepare("SELECT cat, COUNT(*) n FROM quiz_questions WHERE status = 'active' GROUP BY cat").all()).results;
  const catAll = (await env.DB.prepare('SELECT DISTINCT cat FROM quiz_questions').all()).results.map(r => r.cat);
  const catsMap = catsWith(catAll);
  const byCat = Object.fromEntries(Object.keys(catsMap).map(k => [k, 0]));
  for (const r of catRows) byCat[r.cat] = r.n;
  const typeRows = (await env.DB.prepare('SELECT type, COUNT(*) n FROM quiz_questions GROUP BY type').all()).results;
  const byType = Object.fromEntries(Object.keys(TYPES).map(k => [k, 0]));
  for (const r of typeRows) byType[r.type] = r.n;

  return json({ cats: catsMap, types: TYPES, questions, counts, byCat, byType });
}

const MAX_OPTS = 100;   // 选项不再限 6 个（A–Z 之外按 AA/AB… 排，实际很少用到超过 26）
const MAX_WHY = 1000;

function optList(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  return arr.map(s => String(s ?? '').trim());
}

// 把答案统一成下标数组
function answerIndexes(raw, optCount, { needMulti }) {
  let arr = Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : [raw];
  arr = arr.map(v => {
    if (typeof v === 'number') return v;
    const s = String(v).trim();
    if (/^\d+$/.test(s)) return Number(s);
    if (/^[A-Fa-f]$/.test(s)) return s.toUpperCase().charCodeAt(0) - 65;
    return NaN;
  });
  if (arr.some(i => !Number.isInteger(i) || i < 0 || i >= optCount)) return null;
  arr = [...new Set(arr)].sort((a, b) => a - b);
  if (!arr.length) return null;
  if (needMulti && arr.length < 2) return null;
  if (!needMulti && arr.length !== 1) return null;
  return arr;
}

function cleanQuestion(b) {
  const type = b.type ? String(b.type) : 'single';
  if (!TYPES[type]) return { error: '题型不对（single/multi/bool/fill）' };
  const cat = String(b.cat || '').trim();
  if (!cat || cat.length > 12 || /[<>&\x27"\\\/]/.test(cat)) return { error: '分类不对（最多 12 个字，不能带特殊符号）' };
  const q = String(b.q || '').trim();
  if (q.length < 5 || q.length > 300) return { error: '题干要 5–300 字' };
  const why = String(b.why || '').trim();
  if (why.length < 5) return { error: '解析至少 5 个字' };
  if (why.length > MAX_WHY) return { error: '解析太长了' };
  const src_name = String(b.src_name || '').trim().slice(0, 60);
  const src_url = String(b.src_url || '').trim();
  if (src_url && !/^https?:\/\/[^\s]+$/.test(src_url)) return { error: '来源链接要以 http(s):// 开头' };
  const img = String(b.img || '').trim();
  if (img) {
    if (!/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) return { error: '图片格式不对（只收 png / jpg / webp）' };
    if (img.length > 400000) return { error: '图片太大了，压缩到约 300 KB 以内再传' };
  }

  // 分值默认 1，角色默认自选
  const rawScore = b.score;
  const score = rawScore === undefined || rawScore === null || rawScore === '' ? 1 : Number(rawScore);
  if (!Number.isInteger(score) || score < 1 || score > 100) return { error: '分值要 1–100 的整数' };
  const gate_kind = b.gate_kind === undefined || b.gate_kind === null || b.gate_kind === ''
    ? 'optional'
    : String(b.gate_kind);
  if (!GATE_KINDS.includes(gate_kind)) return { error: '卷子角色不对（optional=自选 / required=必答 / fixed=必定出现）' };

  // 抽题权重只影响被抽中概率，不影响分值；1–10，默认 1
  const rawWeight = b.weight;
  const weight = rawWeight === undefined || rawWeight === null || rawWeight === '' ? 1 : Number(rawWeight);
  if (!Number.isInteger(weight) || weight < 1 || weight > 10) return { error: '权重要是 1–10 的整数' };

  if (type === 'fill') {
    let answers = Array.isArray(b.answer) ? b.answer : String(b.answer ?? b.a ?? '').split(/[|\n｜]/);
    answers = answers.map(s => String(s ?? '').trim()).filter(Boolean);
    answers = [...new Set(answers)];
    if (!answers.length) return { error: '填空题至少写一个可接受答案' };
    if (answers.length > 6) return { error: '可接受答案最多 6 个' };
    if (answers.some(a => a.length > 60)) return { error: '单个答案不能超过 60 字' };
    return { cat, q, img, type, opts: [], answer: answers, a: 0, why, src_name, src_url, score, weight, gate_kind };
  }
  if (type === 'sub') {
    const ref = String((Array.isArray(b.answer) ? b.answer[0] : b.answer) ?? '').trim();
    if (ref.length < 5) return { error: '主观题要写参考答案（至少 5 个字）' };
    if (ref.length > 1000) return { error: '参考答案太长了' };
    return { cat, q, img, type, opts: [], answer: [ref], a: 0, why, src_name, src_url, score, weight, gate_kind };
  }

  const opts = type === 'bool' ? BOOL_OPTS.slice() : optList(b.opts);
  if (type !== 'bool') {
    if (opts.length < 2 || opts.length > MAX_OPTS) return { error: '选项至少 2 个，最多 100 个' };
    if (opts.some(o => !o || o.length > 120)) return { error: '选项不能为空，且每个不超过 120 字' };
    if (new Set(opts).size !== opts.length) return { error: '选项不能重复' };
  }
  if (type === 'bool') {
    // 判断题认 0/1、A/B、对/错、true/false
    const raw = b.answer !== undefined ? (Array.isArray(b.answer) ? b.answer[0] : b.answer) : b.a;
    let idx = NaN;
    if (typeof raw === 'boolean') idx = raw ? 0 : 1;
    else if (typeof raw === 'number' || /^\d+$/.test(String(raw ?? ''))) idx = Number(raw);
    else {
      const s = String(raw ?? '').trim().toLowerCase();
      if (['0', 'a', '对', '正确', 'true', '是', 't', 'y'].includes(s)) idx = 0;
      else if (['1', 'b', '错', '错误', 'false', '否', 'f', 'n'].includes(s)) idx = 1;
    }
    if (idx !== 0 && idx !== 1) return { error: '判断题要选「正确」或「错误」' };
    return { cat, q, img, type, opts, answer: [idx], a: idx, why, src_name, src_url, score, weight, gate_kind };
  }
  const rawAns = b.answer !== undefined ? b.answer : b.a;
  const answer = answerIndexes(rawAns, opts.length, { needMulti: type === 'multi' });
  if (!answer) return { error: type === 'multi' ? '多选题要勾 2 个以上正确答案' : '正确答案没选对' };
  return { cat, q, img, type, opts, answer, a: answer[0], why, src_name, src_url, score, weight, gate_kind };
}

async function insertQuestion(env, c, who) {
  const id = 'u-' + uid().slice(0, 12);
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO quiz_questions (id,cat,q,img,opts,a,type,answer,why,src_name,src_url,score,weight,gate_kind,status,created_by,updated_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?)`
  ).bind(id, c.cat, c.q, c.img, JSON.stringify(c.opts), c.a, c.type, JSON.stringify(c.answer),
    c.why, c.src_name, c.src_url, c.score, c.weight, c.gate_kind, who, who, ts, ts).run();
  await logEdit(env, who, 'create', id, null, JSON.stringify({ ...c, status: 'pending' }));
  return id;
}

// 出题：先进待审核，审核通过才进练习和准入抽题
export async function createQuestion(req, env, who) {
  await ensureQuizSeeded(env);
  const b = await req.json().catch(() => ({}));
  const c = cleanQuestion(b);
  if (c.error) return err(c.error, 400);
  const dup = await env.DB.prepare('SELECT id FROM quiz_questions WHERE q = ?').bind(c.q).first();
  if (dup) return err(`已经有同样的题目了（${dup.id}）`, 409);
  const id = await insertQuestion(env, c, who);
  return json({ ok: true, id });
}

// 编辑立即生效，题库和准入都用新内容；改动记进 quiz_edit_log
export async function updateQuestion(req, env, who) {
  await ensureQuizSeeded(env);
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const row = await env.DB.prepare('SELECT * FROM quiz_questions WHERE id = ?').bind(id).first();
  if (!row) return err('题目不存在', 404);
  const c = cleanQuestion(b);
  if (c.error) return err(c.error, 400);
  if (c.q !== row.q) {
    const dup = await env.DB.prepare('SELECT id FROM quiz_questions WHERE q = ? AND id <> ?').bind(c.q, id).first();
    if (dup) return err(`已经有同样的题目了（${dup.id}）`, 409);
  }
  const before = JSON.stringify({ cat: row.cat, q: row.q, img: row.img || '', opts: parseArr(row.opts), a: row.a, answer: parseArr(row.answer), type: row.type, why: row.why, src_name: row.src_name, src_url: row.src_url, score: row.score, weight: row.weight || 1, gate_kind: row.gate_kind });
  await env.DB.prepare(
    `UPDATE quiz_questions SET cat=?, q=?, img=?, opts=?, a=?, type=?, answer=?, why=?, src_name=?, src_url=?, score=?, weight=?, gate_kind=?, updated_by=?, updated_at=? WHERE id=?`
  ).bind(c.cat, c.q, c.img, JSON.stringify(c.opts), c.a, c.type, JSON.stringify(c.answer),
    c.why, c.src_name, c.src_url, c.score, c.weight, c.gate_kind, who, now(), id).run();
  await logEdit(env, who, 'update', id, before, JSON.stringify(c));
  return json({ ok: true, id });
}

export async function reviewQuestion(req, env, who) {
  await ensureQuizSeeded(env);
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const row = await env.DB.prepare('SELECT * FROM quiz_questions WHERE id = ?').bind(id).first();
  if (!row) return err('题目不存在', 404);
  if (row.status !== 'pending') return err('这道题不在待审核状态', 400);
  const st = b.approve ? 'active' : 'rejected';
  await env.DB.prepare('UPDATE quiz_questions SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .bind(st, who, now(), id).run();
  await logEdit(env, who, b.approve ? 'approve' : 'reject', id, row.status, st);
  return json({ ok: true, status: st });
}

// 下架后题库和准入都不用它，练习历史不受影响
export async function setQuestionStatus(req, env, who) {
  await ensureQuizSeeded(env);
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const st = String(b.status || '');
  if (!['off', 'active'].includes(st)) return err('状态不对');
  const row = await env.DB.prepare('SELECT * FROM quiz_questions WHERE id = ?').bind(id).first();
  if (!row) return err('题目不存在', 404);
  if (st === 'active' && row.status !== 'off') return err('只有已下架的题能恢复');
  if (st === 'off' && row.status !== 'active') return err('只有已启用的题能下架');
  await env.DB.prepare('UPDATE quiz_questions SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .bind(st, who, now(), id).run();
  await logEdit(env, who, st === 'off' ? 'off' : 'on', id, row.status, st);
  return json({ ok: true, status: st });
}

// 只允许删已下架或已驳回的题，别误删在用的
export async function deleteQuestion(req, env, who) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  const row = await env.DB.prepare('SELECT * FROM quiz_questions WHERE id = ?').bind(id).first();
  if (!row) return err('题目不存在', 404);
  if (row.status === 'active' || row.status === 'pending') return err('先下架（或驳回）才能彻底删除', 400);
  await env.DB.prepare('DELETE FROM quiz_questions WHERE id = ?').bind(id).run();
  await logEdit(env, who, 'delete', id, JSON.stringify({ q: row.q, status: row.status }), null);
  return json({ ok: true });
}

/* ---------------- 后台：批量导入 ---------------- */

function parseJsonQuestions(text) {
  const raw = JSON.parse(text);
  const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.questions) ? raw.questions : null;
  if (!arr) throw new Error('JSON 顶层要是题目数组，或者 {"questions":[...]}');
  return arr.map(x => {
    const src = Array.isArray(x.src) ? { name: x.src[0], url: x.src[1] } : (x.src && typeof x.src === 'object' ? x.src : {});
    return {
      cat: x.cat, q: x.q, type: x.type || 'single', opts: x.opts,
      a: x.a, answer: x.answer !== undefined ? x.answer : x.answers,
      why: x.why,
      src_name: x.src_name ?? src.name, src_url: x.src_url ?? src.url, img: x.img,
      score: x.score, weight: x.weight, gate_kind: x.gate_kind ?? x.kind,
    };
  });
}

// 极简 CSV 解析：支持双引号包裹、"" 转义、字段内换行
function parseCsvRows(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQ = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    if (ch === '\r') continue;
    field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

function parseCsvQuestions(text) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error('CSV 至少要有表头和一行数据');
  const head = rows[0].map(h => h.trim().toLowerCase());
  const at = name => head.indexOf(name);
  for (const need of ['q', 'why']) if (at(need) < 0) throw new Error(`CSV 缺少列：${need}`);
  return rows.slice(1).map(cells => {
    const get = name => (at(name) >= 0 ? String(cells[at(name)] ?? '').trim() : '');
    const type = (get('type') || 'single').toLowerCase();
    const item = {
      cat: get('cat'), q: get('q'), type, why: get('why'),
      src_name: get('src_name') || get('src'), src_url: get('src_url'), img: get('img'),
      score: get('score'), weight: get('weight'), gate_kind: get('gate_kind') || get('kind'),
    };
    if (type === 'fill') {
      item.answer = get('answer').split(/[|｜]/).map(s => s.trim()).filter(Boolean);
    } else if (type === 'sub') {
      item.answer = get('answer');
    } else if (type === 'bool') {
      item.answer = get('answer') || get('a');      // A/B、对/错、true/false 都由 cleanQuestion 认
    } else {
      const opts = [];
      for (let k = 1; k <= MAX_OPTS; k++) { const v = get('opt' + k); if (v) opts.push(v); }
      item.opts = opts;
      const raw = (get('answer') || get('a')).trim();
      item.answer = raw.split(/[,\s，、|]+/).filter(Boolean).map(t => {
        if (/^\d+$/.test(t)) return Number(t);
        if (/^[A-Fa-f]$/.test(t)) return t.toUpperCase().charCodeAt(0) - 65;
        return opts.indexOf(t);                     // 也允许直接写选项原文
      });
    }
    return item;
  });
}

export async function importQuestions(req, env, who) {
  await ensureQuizSeeded(env);
  const b = await req.json().catch(() => ({}));
  const format = String(b.format || 'json').toLowerCase();
  const text = String(b.text || '');
  if (!text.trim()) return err('先把题库内容粘进来');
  if (text.length > 200_000) return err('导入内容太大（上限 200 KB）');

  let items;
  try {
    items = format === 'csv' ? parseCsvQuestions(text) : parseJsonQuestions(text);
  } catch (e) {
    return err('解析失败：' + e.message);
  }
  if (!Array.isArray(items) || !items.length) return err('没解析出题目');
  if (items.length > 200) return err('一次最多导入 200 道');

  const errors = [], ids = [];
  for (let i = 0; i < items.length; i++) {
    const c = cleanQuestion(items[i]);
    if (c.error) { errors.push({ row: i + 1, error: c.error }); continue; }
    const dup = await env.DB.prepare('SELECT id FROM quiz_questions WHERE q = ?').bind(c.q).first();
    if (dup) { errors.push({ row: i + 1, error: `和已有题目重复（${dup.id}）` }); continue; }
    ids.push(await insertQuestion(env, c, who));
  }
  return json({ ok: true, imported: ids.length, ids, errors });
}

export async function quizStats(env) {
  await ensureQuizSeeded(env);
  const rows = (await env.DB.prepare('SELECT status, COUNT(*) n FROM quiz_questions GROUP BY status').all()).results;
  const counts = Object.fromEntries(['active', 'pending', 'off', 'rejected'].map(s => [s, 0]));
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

// 按卷子角色统计题量、最高分、总分，设置页拿来算「最多能拿几分」
export async function gateBankStats(env) {
  await ensureQuizSeeded(env);
  const rows = (await env.DB.prepare(
    "SELECT gate_kind, COUNT(*) n, COALESCE(MAX(score),0) mx, COALESCE(SUM(score),0) sm FROM quiz_questions WHERE status = 'active' GROUP BY gate_kind"
  ).all()).results;
  const out = {
    optional: { n: 0, mx: 0, sum: 0 },
    required: { n: 0, mx: 0, sum: 0 },
    fixed: { n: 0, mx: 0, sum: 0 },
  };
  for (const r of rows) if (out[r.gate_kind]) out[r.gate_kind] = { n: r.n, mx: r.mx, sum: r.sm };
  return out;
}
