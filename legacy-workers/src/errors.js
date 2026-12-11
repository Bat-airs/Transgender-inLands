// 错误记录：把线上 500 / 未捕获异常落进 error_log，后台「系统 → 错误」页签看。
//
// 三条设计约束（改之前先读）：
//
// 1. **记录错误本身绝不能抛错**。调用点在 src/index.js 的 catch 兜底里，
//    那里已经在处理一个异常了；如果记一笔错误又炸一次，用户看到的还是 500，
//    但堆栈会变成「记日志失败」，真正的原因反而被盖掉。所以这里每个函数都自带 try/catch。
//
// 2. **合并靠主键，不靠先查后写**。hash = sha256(method + path + msg)，
//    一条 UPSERT 同时完成「新错误插入」和「老错误 count++」。
//    先 SELECT 再 INSERT/UPDATE 的写法在并发下会撞 UNIQUE，而且多一次往返。
//
// 3. **同一条错误不会把表撑爆**。前端死循环刷同一个接口，只会让一行 count 很大。
//    这样真正的新错误不会因为列表被刷屏而看不见 —— 这是这张表存在的意义。
import { now, json, sha256 } from './lib.js';

const MAX_MSG = 300;
const MAX_STACK = 2000;
const KEEP_DAYS = 30;

const cut = (s, n) => {
  const t = String(s == null ? '' : s);
  return t.length > n ? t.slice(0, n) + '…' : t;
};

// 入参 err 可能是 Error、字符串、或任何东西（有人 throw 一个字面量）。
export function errorText(e) {
  if (e instanceof Error) return e.message || e.name || 'Error';
  if (e && typeof e === 'object' && e.message) return String(e.message);
  return String(e == null ? 'unknown' : e);
}

function errorStack(e) {
  if (e && e.stack) return cut(e.stack, MAX_STACK);
  return '';
}

// 记一笔。返回 true 表示记进去了，false 表示没记（库不可用等）。
// 调用方不需要处理返回值——这个函数的设计前提就是「失败也无所谓」。
export async function recordError(env, { path = '', method = '', userId = '', error } = {}) {
  try {
    if (!env || !env.DB) return false;
    const msg = cut(errorText(error), MAX_MSG);
    const p = cut(path, 200);
    const m = cut(method, 10).toUpperCase();
    // 指纹里带 user_id 的「有/无」，不带具体是谁 —— 同一条路径同一条错误，
    // 不管谁来触发都该合并成一行，否则一个热门接口能刷出几百行。
    const hash = (await sha256(`${m}\n${p}\n${msg}`)).slice(0, 32);
    const t = now();
    await env.DB.prepare(`
      INSERT INTO error_log (hash, path, method, user_id, msg, stack, count, first_at, last_at)
      VALUES (?,?,?,?,?,?,1,?,?)
      ON CONFLICT(hash) DO UPDATE SET
        count    = count + 1,
        last_at  = excluded.last_at,
        user_id  = CASE WHEN excluded.user_id != '' THEN excluded.user_id ELSE error_log.user_id END,
        stack    = CASE WHEN excluded.stack != '' THEN excluded.stack ELSE error_log.stack END`)
      .bind(hash, p, m, String(userId || ''), msg, errorStack(error), t, t)
      .run();
    return true;
  } catch (e) {
    // 兜底：至少留一行给 wrangler tail，但不影响本来要返回的 500
    try { console.error('[ERRLOG] 记录失败', e && e.message ? e.message : e); } catch {}
    return false;
  }
}

// 后台列表：默认按最近一次排序，--sort count 按次数。
export async function listErrors(env, url) {
  const sort = url.searchParams.get('sort') === 'count' ? 'count DESC, last_at DESC' : 'last_at DESC';
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
  const day = Number(url.searchParams.get('days')) || 0;
  const args = [];
  let where = '';
  if (day > 0) { where = 'WHERE last_at > ?'; args.push(now() - day * 86400); }
  try {
    const rows = await env.DB.prepare(
      `SELECT hash, path, method, user_id, msg, stack, count, first_at, last_at
         FROM error_log ${where} ORDER BY ${sort} LIMIT ?`).bind(...args, limit).all();
    const total = (await env.DB.prepare('SELECT COUNT(*) n FROM error_log').first('n')) || 0;
    const sum = (await env.DB.prepare('SELECT COALESCE(SUM(count),0) n FROM error_log').first('n')) || 0;
    return json({ errors: rows.results, total, hits: sum, sort: sort.startsWith('count') ? 'count' : 'last' });
  } catch (e) {
    // 迁移没跑过的库：给一句能照做的话，而不是 500
    return json({ errors: [], total: 0, hits: 0, error: errorText(e) });
  }
}

// 删一条 / 删一批 / 清空。带 before 天数时只删那么久之前的。
export async function clearErrors(env, who, { hashes = [], beforeDays = 0, all = false } = {}) {
  try {
    let n = 0;
    if (all) {
      const r = await env.DB.prepare('DELETE FROM error_log').run();
      n = r.meta ? r.meta.changes : 0;
    } else if (hashes.length) {
      const ph = hashes.map(() => '?').join(',');
      const r = await env.DB.prepare(`DELETE FROM error_log WHERE hash IN (${ph})`).bind(...hashes).run();
      n = r.meta ? r.meta.changes : 0;
    } else {
      const days = beforeDays > 0 ? beforeDays : KEEP_DAYS;
      const r = await env.DB.prepare('DELETE FROM error_log WHERE last_at < ?').bind(now() - days * 86400).run();
      n = r.meta ? r.meta.changes : 0;
    }
    return json({ ok: true, deleted: n, by: who });
  } catch (e) {
    return json({ ok: false, deleted: 0, error: errorText(e) });
  }
}

export { KEEP_DAYS };
