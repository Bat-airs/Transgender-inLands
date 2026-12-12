import './dev-admin.mjs';
// 工单系统：用户提交 / 查看 / 回复 / 关闭，管理员列表 / 回复 / 流转状态
// 用法：node test/tickets.mjs（需本地 8787 的 wrangler dev）
import { QUIZ } from '../src/quiz.js';
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const byId = new Map(QUIZ.map(q => [q.id, q]));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

async function call(method, p, body, cookie = '') {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = r.headers.get('set-cookie');
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, cookie: sc ? sc.split(';')[0] : '' };
}
const admin = (m, p, b) => call(m, '/admin/api' + p, b);

let BANK = null;
async function answerBank() {
  if (!BANK) {
    const b = await admin('GET', '/quiz?status=active');
    BANK = new Map((b.d.questions || []).map(q => [q.id, q.answersText || []]));
  }
  return BANK;
}
async function makeUser(nick) {
  const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'tickets' });
  const email = `tickets-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const rc = await call('POST', '/api/auth/request-code', { email });
  const vc = await call('POST', '/api/auth/verify-code', { handle: 'u' + String(email).replace(/[^A-Za-z0-9]/g, '').slice(0, 18), email, code: rc.d.devCode, invite: inv.d.code });
  const cookie = vc.cookie;
  const me = (await call('GET', '/api/me', undefined, cookie)).d;
  const paper = await call('GET', '/api/quiz/gate', undefined, cookie);
  const bank = await answerBank();
  const right = {};
  for (const q of paper.d.questions) {
    const texts = bank.get(q.id) || (() => { const src = byId.get(q.id); return src ? [src.opts[src.a]] : []; })();
    right[q.id] = q.type === 'multi' ? texts : (texts[0] || '__unknown__');
  }
  const good = await call('POST', '/api/quiz/gate', { answers: right, paper: paper.d.paper }, cookie);
  await call('PUT', '/api/me/profile', { nickname: nick, city: '四川', contact_type: 'qq', contact_value: '1', consent: true, gate: good.d.token }, cookie);
  return { email, cookie, me, nick };
}

const U = await makeUser('工单甲' + String(Date.now()).slice(-4));
const V = await makeUser('工单乙' + String(Date.now()).slice(-4));
ok('两个测试账号过准入', !!(U.cookie && V.cookie) && !!U.me.id);

console.log('== 未登录');
let r = await call('GET', '/api/tickets');
ok('未登录看工单 401', r.status === 401 && r.d.error === '请先登录', JSON.stringify(r.d));
r = await call('POST', '/api/tickets', { category: 'bug', title: 't', body: 'b' });
ok('未登录发工单 401', r.status === 401);

console.log('== 新建工单');
r = await call('POST', '/api/tickets', { category: 'bug', title: '小说岛发帖一直转圈', body: '正文写好了，点发布后转圈，刷新后帖子在，但当时没有成功提示。' }, U.cookie);
ok('能新建工单并返回 id', r.status === 200 && /^[a-f0-9]{32}$/.test(r.d.id || ''), JSON.stringify(r.d));
const tid = r.d.id;

r = await call('POST', '/api/tickets', { category: 'nope', title: '类别不对', body: 'x' }, U.cookie);
ok('未知类别 400', r.status === 400 && r.d.error.includes('类别'), JSON.stringify(r.d));
r = await call('POST', '/api/tickets', { category: 'bug', title: '   ', body: 'x' }, U.cookie);
ok('空标题 400', r.status === 400 && r.d.error.includes('标题'), JSON.stringify(r.d));
r = await call('POST', '/api/tickets', { category: 'bug', title: '违规词', body: '加微信付费' }, U.cookie);
ok('站规禁止词被拦', r.status === 400 && r.d.error.includes('禁止'), JSON.stringify(r.d));

r = await call('POST', '/api/tickets', { category: 'feedback', title: 'x'.repeat(80), body: 'y'.repeat(2500) }, U.cookie);
ok('超长字段被截断后仍能建单', r.status === 200 && /^[a-f0-9]{32}$/.test(r.d.id || ''), JSON.stringify(r.d));
const tLong = r.d.id;
const longDetail = await call('GET', '/api/tickets/' + tLong, undefined, U.cookie);
ok('标题截到 60 字、正文截到 2000 字', longDetail.d.ticket.title.length === 60 && longDetail.d.messages[0].body.length === 2000,
  JSON.stringify({ title: longDetail.d.ticket.title.length, body: longDetail.d.messages[0]?.body.length }));

console.log('== 我的工单');
r = await call('GET', '/api/tickets', undefined, U.cookie);
ok('列表包含刚建的工单', (r.d.items || []).some(t => t.id === tid), JSON.stringify((r.d.items || []).map(t => t.id).slice(0, 3)));
ok('新工单未读为 0、状态待处理', (() => { const t = (r.d.items || []).find(x => x.id === tid); return t && t.unread === 0 && t.status === 'open'; })());
ok('列表带类别 / 状态字典', r.d.categories && r.d.categories.bug === '故障上报' && r.d.statuses && r.d.statuses.open === '待处理', JSON.stringify(r.d.statuses));

r = await call('GET', '/api/tickets/' + tid, undefined, U.cookie);
ok('详情有第一条消息（用户发的）', r.status === 200 && r.d.messages.length === 1 && r.d.messages[0].author_type === 'user' && r.d.messages[0].body.includes('转圈'), JSON.stringify(r.d.messages?.[0]));
ok('详情不带管理员账号 id', !('author_id' in (r.d.messages[0] || {})));

r = await call('GET', '/api/tickets/' + tid, undefined, V.cookie);
ok('别人打不开我的工单（404）', r.status === 404);
r = await call('GET', '/api/tickets', undefined, V.cookie);
ok('别人的列表里没有我的工单', !(r.d.items || []).some(t => t.id === tid));
r = await call('POST', '/api/tickets/' + tid + '/messages', { body: '我是别人' }, V.cookie);
ok('别人不能回复我的工单', r.status === 404);

console.log('== 用户补充');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
r = await call('POST', '/api/tickets/' + tid + '/messages', { body: '补充：是 Chrome，清了缓存也不行。', images: [{ type: 'image/png', data: 'aGVsbG8=' }] }, U.cookie);
ok('坏图数据被拦（400）', r.status === 400 && r.d.error.includes('图片'), JSON.stringify(r.d));
r = await call('POST', '/api/tickets/' + tid + '/messages', { body: '补充：是 Chrome，清了缓存也不行。', images: Array.from({ length: 4 }, () => ({ type: 'image/png', data: PNG })) }, U.cookie);
ok('用户回复能带图', r.status === 200, JSON.stringify(r.d));
r = await call('POST', '/api/tickets/' + tid + '/messages', { body: '   ' }, U.cookie);
ok('空回复 400', r.status === 400);
const beforeAdmin = await call('GET', '/api/tickets/' + tid, undefined, U.cookie);
ok('消息变成 2 条（首条 + 补充）', beforeAdmin.d.messages.length === 2, String(beforeAdmin.d.messages.length));
ok('回复里配图最多 3 张', beforeAdmin.d.messages[1].images.length === 3, String(beforeAdmin.d.messages[1].images?.length));
const userImg = beforeAdmin.d.messages[1].images[0]?.id || '';
ok('配图 URL 指向工单图片接口', (beforeAdmin.d.messages[1].images[0]?.url || '') === '/api/tickets/img/' + userImg, beforeAdmin.d.messages[1].images[0]?.url);
const imgRes = await fetch(BASE + '/api/tickets/img/' + userImg, { headers: { cookie: U.cookie } });
ok('本人能取到配图（200 image/png）', imgRes.status === 200 && imgRes.headers.get('content-type') === 'image/png', imgRes.status + ' ' + imgRes.headers.get('content-type'));
const imgOther = await fetch(BASE + '/api/tickets/img/' + userImg, { headers: { cookie: V.cookie } });
ok('别人取不到配图（404）', imgOther.status === 404, String(imgOther.status));

console.log('== 后台列表 / 回复');
r = await admin('GET', '/tickets?status=open');
ok('后台待处理列表能看到', (r.d.items || []).some(t => t.id === tid), JSON.stringify((r.d.items || []).length));
const admItem = (r.d.items || []).find(t => t.id === tid) || {};
ok('后台列表带昵称和邮箱', admItem.nickname === U.nick && admItem.email === U.email, JSON.stringify({ nick: admItem.nickname, email: admItem.email }));
ok('后台状态计数有 open/working/resolved/closed', ['open', 'working', 'resolved', 'closed'].every(k => typeof r.d.counts[k] === 'number'));

r = await admin('GET', '/ticket?id=' + tid);
ok('后台详情能看到完整对话', r.status === 200 && r.d.messages.length === 2);
ok('后台详情带用户信息和状态字典', r.d.ticket.nickname === U.nick && r.d.statuses.resolved === '已解决');

r = await admin('POST', '/tickets/reply', { id: tid, body: '收到，正在查；先确认一下你是从哪里发的。', images: [{ type: 'image/png', data: PNG }] });
ok('管理员回复成功，工单推进到处理中', r.status === 200 && r.d.status === 'working', JSON.stringify(r.d));

r = await call('GET', '/api/tickets', undefined, U.cookie);
const afterReply = (r.d.items || []).find(t => t.id === tid) || {};
ok('用户列表看到状态处理中、未读 1', afterReply.status === 'working' && afterReply.unread === 1, JSON.stringify({ st: afterReply.status, unread: afterReply.unread }));
r = await call('GET', '/api/tickets/unread', undefined, U.cookie);
ok('未读接口 n=1', r.d.n === 1, JSON.stringify(r.d));
ok('列表 unread 合计 = 1', (await call('GET', '/api/tickets', undefined, U.cookie)).d.unread === 1);

const seen = await call('GET', '/api/tickets/' + tid, undefined, U.cookie);
const adminMsg = (seen.d.messages || []).filter(m => m.author_type === 'admin').pop() || {};
ok('用户能看到管理员的配图', adminMsg.images && adminMsg.images.length === 1 && adminMsg.images[0].url === '/api/tickets/img/' + adminMsg.images[0].id, JSON.stringify(adminMsg.images));
const adminImgId = adminMsg.images[0]?.id || '';
const aimg = await fetch(BASE + '/admin/api/ticket-img?id=' + adminImgId);
ok('后台能取到工单配图（200 image/png）', aimg.status === 200 && aimg.headers.get('content-type') === 'image/png', aimg.status + ' ' + aimg.headers.get('content-type'));
r = await call('GET', '/api/tickets/unread', undefined, U.cookie);
ok('打开详情后未读清零', r.d.n === 0, JSON.stringify(r.d));

r = await admin('POST', '/tickets/reply', { id: tid, body: '确认了，是前端缓存；已经修好，你再试一次。', status: 'resolved' });
ok('管理员回复并标记已解决', r.status === 200 && r.d.status === 'resolved', JSON.stringify(r.d));
r = await call('GET', '/api/tickets', undefined, U.cookie);
const resolvedItem = (r.d.items || []).find(t => t.id === tid) || {};
ok('用户看到已解决、未读 1', resolvedItem.status === 'resolved' && resolvedItem.unread === 1, JSON.stringify({ st: resolvedItem.status, unread: resolvedItem.unread }));

console.log('== 关闭 / 重开');
r = await call('POST', '/api/tickets/' + tid + '/close', {}, U.cookie);
ok('用户能关闭自己的工单', r.status === 200);
r = await call('GET', '/api/tickets/' + tid, undefined, U.cookie);
ok('关闭后状态是已关闭', r.d.ticket.status === 'closed');
r = await call('POST', '/api/tickets/' + tid + '/messages', { body: '再补一句' }, U.cookie);
ok('已关闭的工单不能再回复（400）', r.status === 400 && r.d.error.includes('关闭'), JSON.stringify(r.d));
await admin('POST', '/tickets/reply', { id: tid, body: '如果又出问题，我再开一张。', status: 'open' });
ok('管理员能把状态改成待处理（重开）', (await call('GET', '/api/tickets/' + tid, undefined, U.cookie)).d.ticket.status === 'open');
// 不带状态的回话：待处理会顺带推进到处理中；已经是处理中就不动状态
await admin('POST', '/tickets/reply', { id: tid, body: '再确认一下：问题真的解决了吗？' });
ok('不带状态的回复把待处理推进到处理中', (await admin('GET', '/ticket?id=' + tid)).d.ticket.status === 'working');
await admin('POST', '/tickets/reply', { id: tid, body: '还在跟进，有结果我再说。' });
ok('处理中再回复不改状态', (await admin('GET', '/ticket?id=' + tid)).d.ticket.status === 'working');

console.log('== 拉黑工单 / 恢复');
r = await call('POST', '/api/tickets', { category: 'other', title: '测试拉黑', body: '我先正常提交一张。' }, V.cookie);
const vtid = r.d.id;
ok('V 能正常开单', r.status === 200 && /^[a-f0-9]{32}$/.test(vtid || ''), JSON.stringify(r.d));
r = await admin('POST', '/tickets/block', { id: vtid, action: 'block', days: 7 });
ok('管理员能按工单拉黑用户（7 天）', r.status === 200 && typeof r.d.until === 'number' && r.d.until > 0, JSON.stringify(r.d));
r = await call('POST', '/api/tickets', { category: 'feedback', title: '拉黑后还想发', body: '应该被拒。' }, V.cookie);
ok('被拉黑后新建工单 403（带剩余天数）', r.status === 403 && r.d.error.includes('还有'), JSON.stringify(r.d));
r = await call('POST', '/api/tickets/' + vtid + '/messages', { body: '回复也拦' }, V.cookie);
ok('被拉黑后回复工单 403', r.status === 403 && r.d.error.includes('关闭'), JSON.stringify(r.d));
r = await call('GET', '/api/tickets', undefined, V.cookie);
ok('被拉黑仍能看自己的工单列表', r.status === 200 && (r.d.items || []).some(t => t.id === vtid));
ok('列表带 blocked 状态（7 天）', r.d.blocked && r.d.blocked.active === true && r.d.blocked.daysLeft === 7, JSON.stringify(r.d.blocked));
r = await admin('GET', '/tickets?status=all&q=' + encodeURIComponent('测试拉黑'));
ok('后台列表标出被禁用户', (r.d.items || []).some(t => t.id === vtid && t.blocked === true), JSON.stringify((r.d.items || []).map(x => x.blocked)));
r = await admin('GET', '/audit?page=1');
ok('日志里有拉黑记录', (r.d.items || []).some(x => x.action === 'ticket_block'));
r = await admin('POST', '/tickets/block', { id: vtid, action: 'block', days: 'forever' });
ok('能永久拉黑', r.status === 200 && r.d.until === -1, JSON.stringify(r.d));
r = await call('POST', '/api/tickets', { category: 'feedback', title: '永久还想发', body: 'x' }, V.cookie);
ok('永久拉黑后新建 403（永久提示）', r.status === 403 && r.d.error.includes('永久'), JSON.stringify(r.d));
r = await admin('POST', '/tickets/block', { id: vtid, action: 'unblock' });
ok('能恢复接收工单', r.status === 200 && r.d.until === null, JSON.stringify(r.d));
r = await call('POST', '/api/tickets', { category: 'feedback', title: '恢复后能发', body: '恢复后再提交。' }, V.cookie);
ok('恢复后能正常开单', r.status === 200, JSON.stringify(r.d));
ok('恢复后列表 blocked.active=false', (await call('GET', '/api/tickets', undefined, V.cookie)).d.blocked.active === false);
r = await admin('GET', '/ticket?id=' + vtid);
ok('后台详情带用户的封禁信息', r.d.ticket.block && typeof r.d.ticket.block.active === 'boolean');

console.log('== 每天上限');
for (let i = 0; i < 3; i++) {
  r = await call('POST', '/api/tickets', { category: 'suggest', title: '测试上限 ' + i, body: '为了把当天 5 张额度用满。' }, U.cookie);
  ok('第 ' + (i + 3) + ' 张工单能建', r.status === 200, JSON.stringify(r.d));
}
r = await call('POST', '/api/tickets', { category: 'suggest', title: '第六张', body: '应该被拦。' }, U.cookie);
ok('同一天第 6 张被拦（429）', r.status === 429 && r.d.error.includes('明天'), JSON.stringify(r.d));

console.log('== 后台概览 / 日志');
r = await admin('GET', '/overview');
ok('概览有进行中工单数', typeof r.d.tickets === 'number' && r.d.tickets >= 1, JSON.stringify(r.d.tickets));
r = await admin('GET', '/audit?page=1');
ok('日志里有回复工单记录', (r.d.items || []).some(x => x.action === 'ticket_reply' && x.target === tid));
ok('日志里有处理工单记录', (r.d.items || []).some(x => x.action === 'ticket_status' && x.target === tid));

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
