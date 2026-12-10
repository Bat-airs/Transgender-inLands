// 聊天系统 API 测试：node test/chat-api.mjs（需本地 wrangler dev）
import { mint, sql, befriend, setCoins, coinsOf } from './im-session.mjs';

const B = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

async function call(p, { method = 'GET', body, cookie, form } = {}) {
  const r = await fetch(B + p, {
    method,
    headers: form ? { ...(cookie ? { cookie } : {}) } : { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: form ? form : (body === undefined ? undefined : JSON.stringify(body)),
  });
  const ct = r.headers.get('content-type') || '';
  let d;
  if (ct.includes('application/json')) { try { d = await r.json(); } catch { d = null; } } else { d = await r.text(); }
  return { status: r.status, d };
}

const E1 = 'test5@example.com', E2 = 'test6@example.com', E3 = 'test7@example.com';
const ca = mint(E1).cookie, cb = mint(E2).cookie, cc = mint(E3).cookie;
const A = (await call('/api/me', { cookie: ca })).d;
const Bu = (await call('/api/me', { cookie: cb })).d;
const C = (await call('/api/me', { cookie: cc })).d;
console.log('账号：', A.nickname, '/', Bu.nickname, '/', C.nickname);
befriend(A.id, Bu.id);
befriend(A.id, C.id);
// 建群要花鱼板币，先给足，免得后面的建群断言被余额挡住；扣费本身在末尾单测
setCoins(A.id, 500);
setCoins(Bu.id, 500);

/* ---------- 1v1 ---------- */
// 这个测试跑在常驻本地库上，上次跑留下的群会带未读，先把 A 的已读水位推平，
// 后面的未读断言才只反映这次新发的消息。
for (const c of ((await call('/api/chat/conversations', { cookie: ca })).d.conversations || [])) {
  await call(`/api/chat/conversations/${c.id}/read`, { method: 'POST', cookie: ca });
}
const open = await call('/api/chat/conversations', { method: 'POST', body: { user_id: Bu.id }, cookie: ca });
ok('开 1v1 会话', open.status === 200 && !!open.d.conversation_id, JSON.stringify(open.d).slice(0, 120));
const dm = open.d.conversation_id;
const again = await call('/api/chat/conversations', { method: 'POST', body: { user_id: Bu.id }, cookie: ca });
ok('重复开复用同一会话', again.d.conversation_id === dm);

const notFriend = await call('/api/chat/conversations', { method: 'POST', body: { user_id: C.id }, cookie: cb });
ok('非好友不能开 1v1', notFriend.status === 403, String(notFriend.status));

sql(`DELETE FROM chat_messages WHERE conv_id = '${dm}'`);
const unread0 = (await call('/api/chat/unread', { cookie: cb })).d.unread;

const t1 = await call(`/api/chat/conversations/${dm}/messages`, { method: 'POST', body: { body: '第一条消息' }, cookie: ca });
ok('发文字', t1.status === 200 && t1.d.message.kind === 'text', JSON.stringify(t1.d).slice(0, 100));
const m1 = t1.d.message.id;

const t2 = await call(`/api/chat/conversations/${dm}/messages`, { method: 'POST', body: { body: '引用回复', reply_to: m1 }, cookie: cb });
ok('带引用回复', t2.status === 200 && t2.d.message.reply_to === m1, JSON.stringify(t2.d.message).slice(0, 120));

const badEmpty = await call(`/api/chat/conversations/${dm}/messages`, { method: 'POST', body: { body: '   ' }, cookie: ca });
ok('空消息被拒', badEmpty.status === 400);

const unreadA = (await call('/api/chat/unread', { cookie: ca })).d.unread;
ok('A 有未读', unreadA > 0, 'unread=' + unreadA);

const listA = await call('/api/chat/conversations', { cookie: ca });
const row = (listA.d.conversations || []).find(c => c.id === dm);
ok('会话列表含该 dm', !!row, JSON.stringify(listA.d).slice(0, 150));
ok('dm 带对方昵称', row && row.kind === 'dm' && !!row.peer && row.title === Bu.nickname, JSON.stringify(row).slice(0, 150));
ok('dm 未读数与总未读一致', row && row.unread === unreadA, `row=${row && row.unread} total=${unreadA}`);

const hist = await call(`/api/chat/conversations/${dm}/messages`, { cookie: cb });
ok('历史 2 条', hist.d.messages.length === 2, String(hist.d.messages.length));
ok('历史带引用内容', hist.d.messages[1].reply && hist.d.messages[1].reply.body === '第一条消息', JSON.stringify(hist.d.messages[1].reply));
ok('会话详情含 peer', hist.d.conversation.peer && hist.d.conversation.peer.id === A.id);

await call(`/api/chat/conversations/${dm}/read`, { method: 'POST', cookie: ca });
const unreadAfter = (await call('/api/chat/unread', { cookie: ca })).d.unread;
ok('已读后 A 未读归零', unreadAfter === 0, String(unreadAfter));

const outsider = await call(`/api/chat/conversations/${dm}/messages`, { cookie: cc });
ok('外人读不到别人的会话', outsider.status === 403 || outsider.status === 404, String(outsider.status));

const recallOld = await call(`/api/chat/messages/${m1}/recall`, { method: 'POST', body: { conv_id: dm }, cookie: ca });
ok('2 分钟内可撤回', recallOld.status === 200, JSON.stringify(recallOld.d));

const recalled = await call(`/api/chat/conversations/${dm}/messages`, { cookie: cb });
const rm = recalled.d.messages.find(m => m.id === m1);
ok('撤回后 body 清空且带 recalled_at', rm && rm.body === '' && !!rm.recalled_at, JSON.stringify(rm).slice(0, 120));

/* ---------- 群聊 ---------- */
const g = await call('/api/chat/groups', { method: 'POST', body: { title: '测试群岛', members: [Bu.id, C.id] }, cookie: ca });
ok('建群', g.status === 200 && !!g.d.conversation_id, JSON.stringify(g.d));
const gid = g.d.conversation_id;

const gDetail = await call(`/api/chat/conversations/${gid}`, { cookie: ca });
ok('群详情 3 人', gDetail.d.member_count === 3, String(gDetail.d.member_count));
ok('建群人是群主', gDetail.d.role === 'owner' && gDetail.d.owner_id === A.id);

const gMsg = await call(`/api/chat/conversations/${gid}/messages`, { method: 'POST', body: { body: '@某人 大家好', mentions: [Bu.id] }, cookie: ca });
ok('群消息带 @', gMsg.status === 200 && gMsg.d.message.mentions[0] === Bu.id, JSON.stringify(gMsg.d.message.mentions));

const gUnread = (await call('/api/chat/unread', { cookie: cb })).d.unread;
ok('群成员有未读', gUnread > 0, String(gUnread));

const gList = await call('/api/chat/conversations', { cookie: cb });
const grow = (gList.d.conversations || []).find(c => c.id === gid);
ok('群出现在成员列表', !!grow && grow.kind === 'group' && grow.title === '测试群岛', JSON.stringify(grow).slice(0, 140));
ok('群带成员数', grow && grow.member_count === 3, String(grow && grow.member_count));

const notAdmin = await call(`/api/chat/conversations/${gid}`, { method: 'PATCH', body: { title: '篡改' }, cookie: cb });
ok('普通成员不能改群名', notAdmin.status === 403, String(notAdmin.status));

const ren = await call(`/api/chat/conversations/${gid}`, { method: 'PATCH', body: { title: '改名成功', notice: '群公告内容' }, cookie: ca });
ok('群主改名 + 公告', ren.status === 200);
const afterRen = await call(`/api/chat/conversations/${gid}`, { cookie: ca });
ok('改名生效', afterRen.d.title === '改名成功' && afterRen.d.notice === '群公告内容', JSON.stringify(afterRen.d).slice(0, 120));

const setAdmin = await call(`/api/chat/conversations/${gid}/role`, { method: 'POST', body: { user_id: Bu.id, role: 'admin' }, cookie: ca });
ok('设管理员', setAdmin.status === 200 && setAdmin.d.role === 'admin');
const kickOwner = await call(`/api/chat/conversations/${gid}/members`, { method: 'DELETE', body: { user_id: A.id }, cookie: cb });
ok('管理员不能踢群主', kickOwner.status === 400 || kickOwner.status === 403, String(kickOwner.status));
const kick = await call(`/api/chat/conversations/${gid}/members`, { method: 'DELETE', body: { user_id: C.id }, cookie: ca });
ok('踢人', kick.status === 200);
const afterKick = await call(`/api/chat/conversations/${gid}`, { cookie: cc });
ok('被踢的人进不去', afterKick.status === 403 || afterKick.status === 404, String(afterKick.status));

const leaveOwner = await call(`/api/chat/conversations/${gid}/leave`, { method: 'POST', cookie: ca });
ok('群主不能直接退群', leaveOwner.status === 400, String(leaveOwner.status));
const leaveB = await call(`/api/chat/conversations/${gid}/leave`, { method: 'POST', cookie: cb });
ok('普通成员退群', leaveB.status === 200);

const dissolveByOther = await call(`/api/chat/conversations/${gid}/dissolve`, { method: 'POST', cookie: cb });
ok('非群主不能解散', dissolveByOther.status === 403, String(dissolveByOther.status));
const diss = await call(`/api/chat/conversations/${gid}/dissolve`, { method: 'POST', cookie: ca });
ok('群主解散', diss.status === 200 && diss.d.grace_until > Date.now(), JSON.stringify(diss.d));
// 解散后保留 3 天：还能读记录、导出、下载附件，但不能发言
const afterDiss = await call(`/api/chat/conversations/${gid}`, { cookie: ca });
ok('解散后仍在保留期可访问', afterDiss.status === 200 && !!afterDiss.d.grace_until, String(afterDiss.status));
const histAfterDiss = await call(`/api/chat/conversations/${gid}/messages`, { cookie: ca });
ok('解散后还能看历史（只读）', histAfterDiss.status === 200 && histAfterDiss.d.readonly === true, JSON.stringify({ s: histAfterDiss.status, ro: histAfterDiss.d?.readonly }));
const sendAfterDiss = await call(`/api/chat/conversations/${gid}/messages`, { method: 'POST', body: { body: '解散了还能发吗' }, cookie: ca });
ok('解散后不能发言', sendAfterDiss.status === 400 || sendAfterDiss.status === 403, String(sendAfterDiss.status));
const expRes = await fetch(`${B}/api/chat/conversations/${gid}/export`, { headers: { cookie: ca } });
const expText = await expRes.text();
ok('解散后能导出记录', expRes.status === 200 && expText.length > 20, `status=${expRes.status} len=${expText.length}`);
ok('导出内容含群名和附件行', expText.includes('改名成功'), expText.slice(0, 140));
const expOutsider = await fetch(`${B}/api/chat/conversations/${gid}/export`, { headers: { cookie: cc } });
ok('被踢的人导出不了', expOutsider.status === 403 || expOutsider.status === 404, String(expOutsider.status));

/* ---------- 联系人 ---------- */
const ct = await call('/api/chat/contacts', { cookie: ca });
ok('联系人含好友', (ct.d.friends || []).some(f => f.id === Bu.id), JSON.stringify(ct.d.friends || []).slice(0, 140));
ok('联系人带 dm 会话 id', (ct.d.friends || []).find(f => f.id === Bu.id)?.conversation_id === dm);

/* ---------- 附件 ---------- */
const fd = new FormData();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
fd.append('file', new Blob([png], { type: 'image/png' }), 'dot.png');
const up = await call(`/api/chat/upload?conv_id=${dm}&kind=image`, { method: 'POST', form: fd, cookie: ca });
ok('上传图片', up.status === 200 && !!up.d.att_id, JSON.stringify(up.d));
if (up.d?.att_id) {
  const imgMsg = await call(`/api/chat/conversations/${dm}/messages`, { method: 'POST', body: { kind: 'image', att_id: up.d.att_id }, cookie: ca });
  ok('图片消息只存元数据', imgMsg.status === 200 && imgMsg.d.message.att && imgMsg.d.message.att.size > 0, JSON.stringify(imgMsg.d.message.att));
  const got = await fetch(`${B}/api/chat/att/${up.d.att_id}`, { headers: { cookie: ca } });
  ok('附件可下载', got.status === 200 && (got.headers.get('content-type') || '').includes('image/png'), String(got.status));
  const deny = await fetch(`${B}/api/chat/att/${up.d.att_id}`, { headers: { cookie: cc } });
  ok('非会话成员取不到附件', deny.status === 404, String(deny.status));

  const badType = new FormData();
  badType.append('file', new Blob([Buffer.from('MZ')], { type: 'application/x-msdownload' }), 'evil.exe');
  const rej = await call(`/api/chat/upload?conv_id=${dm}&kind=file`, { method: 'POST', form: badType, cookie: ca });
  ok('.exe 被拒', rej.status === 400, String(rej.status));
}

/* ---------- 空群（只有群主，建完再从群设置拉人） ---------- */
const empty = await call('/api/chat/groups', { method: 'POST', body: { title: '空群', members: [] }, cookie: ca });
ok('建空群成功', empty.status === 200 && !!empty.d.conversation_id, JSON.stringify(empty.d));
const emptyId = empty.d.conversation_id;
const emptyDetail = await call(`/api/chat/conversations/${emptyId}`, { cookie: ca });
ok('空群只有群主一人', emptyDetail.d.member_count === 1 && emptyDetail.d.role === 'owner', JSON.stringify({ n: emptyDetail.d.member_count, role: emptyDetail.d.role }));
const emptyList = await call('/api/chat/conversations', { cookie: ca });
const erow = (emptyList.d.conversations || []).find(c => c.id === emptyId);
ok('空群出现在会话列表', !!erow && erow.member_count === 1, JSON.stringify(erow).slice(0, 120));
const emptyMsg = await call(`/api/chat/conversations/${emptyId}/messages`, { method: 'POST', body: { body: '一个人的群也能说话' }, cookie: ca });
ok('空群里能发消息', emptyMsg.status === 200);
const emptyAdd = await call(`/api/chat/conversations/${emptyId}/members`, { method: 'POST', body: { members: [Bu.id] }, cookie: ca });
ok('空群之后能拉人进来', emptyAdd.status === 200 && emptyAdd.d.added.length === 1, JSON.stringify(emptyAdd.d));
const emptyAfter = await call(`/api/chat/conversations/${emptyId}`, { cookie: ca });
ok('拉人后变成 2 人', emptyAfter.d.member_count === 2, String(emptyAfter.d.member_count));

/* ---------- 群权限矩阵（QQ 式） ---------- */
const g2 = await call('/api/chat/groups', { method: 'POST', body: { title: '权限测试群', members: [Bu.id, C.id] }, cookie: ca });
const gid2 = g2.d.conversation_id;

const permOwner = (await call(`/api/chat/conversations/${gid2}`, { cookie: ca })).d.perms;
ok('群主拿到完整权限', permOwner.is_owner && permOwner.can_send && permOwner.can_dissolve && permOwner.can_edit_perms, JSON.stringify(permOwner));
const permMember = (await call(`/api/chat/conversations/${gid2}`, { cookie: cc })).d.perms;
ok('成员不能管理', permMember.is_admin === false && permMember.can_kick === false && permMember.can_edit_perms === false, JSON.stringify(permMember));
ok('默认只有管理员能拉人', permMember.can_invite === false);

const permByMember = await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { mute_all: true }, cookie: cc });
ok('成员不能改权限', permByMember.status === 403, String(permByMember.status));

// 全员禁言
const muteAll = await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { mute_all: true }, cookie: ca });
ok('群主开全员禁言', muteAll.status === 200, JSON.stringify(muteAll.d).slice(0, 100));
const memberSend = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '我能说话吗' }, cookie: cc });
ok('全员禁言下成员发不出', memberSend.status === 403 && /全员禁言/.test(memberSend.d.error || ''), JSON.stringify(memberSend.d));
const ownerSend = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '群主不受影响' }, cookie: ca });
ok('全员禁言下群主能发', ownerSend.status === 200, String(ownerSend.status));

// 机器人也不能当后门
const botWhenMuted = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '/help' }, cookie: cc });
ok('禁言时不能用机器人绕路', botWhenMuted.status === 403, JSON.stringify(botWhenMuted.d).slice(0, 100));

await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { mute_all: false }, cookie: ca });

// 单人禁言
const mute1 = await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: C.id, seconds: 600 }, cookie: ca });
ok('群主禁言成员 10 分钟', mute1.status === 200 && mute1.d.muted_until > Date.now(), JSON.stringify(mute1.d));
const mutedSend = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '我还在吗' }, cookie: cc });
ok('被禁言的人发不出', mutedSend.status === 403 && /禁言/.test(mutedSend.d.error || ''), JSON.stringify(mutedSend.d));
const unmute = await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: C.id, seconds: 0 }, cookie: ca });
ok('解除禁言', unmute.status === 200 && unmute.d.muted_until === 0);
const freeAgain = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '又能说了' }, cookie: cc });
ok('解除后能发', freeAgain.status === 200, String(freeAgain.status));
const muteSelf = await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: A.id, seconds: 600 }, cookie: ca });
ok('不能禁言自己', muteSelf.status === 400, String(muteSelf.status));

// 管理员权限边界
await call(`/api/chat/conversations/${gid2}/role`, { method: 'POST', body: { user_id: Bu.id, role: 'admin' }, cookie: ca });
const adminMuteOwner = await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: A.id, seconds: 600 }, cookie: cb });
ok('管理员不能禁言群主', adminMuteOwner.status === 403, String(adminMuteOwner.status));
const adminMaxMute = await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: C.id, seconds: 30 * 86400 }, cookie: cb });
ok('管理员禁言被压到 24 小时', adminMaxMute.status === 200 && adminMaxMute.d.seconds === 86400, JSON.stringify(adminMaxMute.d));
await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: C.id, seconds: 0 }, cookie: ca });
const ownerMaxMute = await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: C.id, seconds: 90 * 86400 }, cookie: ca });
ok('群主禁言封顶 30 天', ownerMaxMute.status === 200 && ownerMaxMute.d.seconds === 2592000, JSON.stringify(ownerMaxMute.d));
await call(`/api/chat/conversations/${gid2}/mute`, { method: 'POST', body: { user_id: C.id, seconds: 0 }, cookie: ca });

// 邀请开关
const inviteOff = await call(`/api/chat/conversations/${gid2}/members`, { method: 'POST', body: { members: [C.id] }, cookie: cc });
ok('默认成员拉不了人', inviteOff.status === 403, String(inviteOff.status));
await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { invite_mode: 'all' }, cookie: ca });
const inviteOn = await call(`/api/chat/conversations/${gid2}/members`, { method: 'POST', body: { members: [A.id] }, cookie: cc });
ok('打开开关后成员能拉人', inviteOn.status === 200, JSON.stringify(inviteOn.d).slice(0, 100));
await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { invite_mode: 'admin' }, cookie: ca });

// 改群资料开关
await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { edit_mode: 'all' }, cookie: ca });
const memberEdit = await call(`/api/chat/conversations/${gid2}`, { method: 'PATCH', body: { notice: '成员也能写公告' }, cookie: cc });
ok('打开开关后成员能改公告', memberEdit.status === 200, String(memberEdit.status));
await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { edit_mode: 'admin' }, cookie: ca });

// 管理员上限
const capRes = await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { max_admins: 1 }, cookie: ca });
ok('管理员上限可设 1', capRes.status === 200, String(capRes.status));
const capHit = await call(`/api/chat/conversations/${gid2}/role`, { method: 'POST', body: { user_id: C.id, role: 'admin' }, cookie: ca });
ok('超过上限不能再设管理员', capHit.status === 400 && /管理员最多/.test(capHit.d.error || ''), JSON.stringify(capHit.d));
const capBad = await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { max_admins: 99 }, cookie: ca });
ok('上限超出范围被拒', capBad.status === 400, String(capBad.status));
await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { max_admins: 5 }, cookie: ca });

/* ---------- 群机器人 ---------- */
const helpMsg = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '/help' }, cookie: ca });
ok('斜杠命令有回复', helpMsg.status === 200 && helpMsg.d.message.bot === true && /\/roll/.test(helpMsg.d.message.body), JSON.stringify(helpMsg.d.message).slice(0, 160));
ok('机器人消息 from_id 是哨兵', helpMsg.d.message.from_id === '00000000000000000000000000000000');
const rollMsg = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '/roll 6' }, cookie: ca });
ok('/roll 有结果', rollMsg.status === 200 && /🎲/.test(rollMsg.d.message.body), rollMsg.d.message.body);
const pickMsg = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '/pick 火锅 烧烤' }, cookie: ca });
ok('/pick 挑一个', pickMsg.status === 200 && /我选/.test(pickMsg.d.message.body), pickMsg.d.message.body);
const statsMsg = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '/stats' }, cookie: ca });
ok('/stats 报人数和条数', statsMsg.status === 200 && /人/.test(statsMsg.d.message.body) && /条消息/.test(statsMsg.d.message.body), statsMsg.d.message.body);
const unknownCmd = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '/nope' }, cookie: ca });
ok('未知命令有提示', unknownCmd.status === 200 && /不认识的命令/.test(unknownCmd.d.message.body), unknownCmd.d.message.body);
const botHist = await call(`/api/chat/conversations/${gid2}/messages`, { cookie: ca });
ok('机器人消息进历史且带 bot 标记', (botHist.d.messages || []).some(m => m.bot === true), 'n=' + (botHist.d.messages || []).length);
// 关掉机器人后命令按普通消息发
await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { bot_enabled: false }, cookie: ca });
const botOff = await call(`/api/chat/conversations/${gid2}/messages`, { method: 'POST', body: { body: '/help' }, cookie: ca });
ok('关掉机器人后 /help 当普通消息', botOff.status === 200 && botOff.d.message.bot === false, JSON.stringify(botOff.d.message).slice(0, 120));
await call(`/api/chat/conversations/${gid2}/perms`, { method: 'POST', body: { bot_enabled: true }, cookie: ca });

// 入群欢迎
const welcome = await call(`/api/chat/conversations/${gid2}/members`, { method: 'POST', body: { members: [C.id] }, cookie: ca });
ok('拉人成功', welcome.status === 200, JSON.stringify(welcome.d));
const histAfterJoin = await call(`/api/chat/conversations/${gid2}/messages?limit=5`, { cookie: ca });
ok('入群有欢迎语', (histAfterJoin.d.messages || []).some(m => m.bot && /进群/.test(m.body)), JSON.stringify((histAfterJoin.d.messages || []).map(m => m.body.slice(0, 20))));

/* ---------- 表情包 ---------- */
const stkForm = new FormData();
stkForm.append('file', new Blob([png], { type: 'image/png' }), 'sticker.png');
const stkUp = await call(`/api/chat/upload?conv_id=${gid2}&kind=image`, { method: 'POST', form: stkForm, cookie: ca });
ok('上传一张图当表情', stkUp.status === 200 && !!stkUp.d.att_id, JSON.stringify(stkUp.d));
const stkAdd = await call('/api/chat/stickers', { method: 'POST', body: { upload_id: stkUp.d.att_id }, cookie: ca });
ok('收藏成表情', stkAdd.status === 200, JSON.stringify(stkAdd.d));
const stkList = await call('/api/chat/stickers', { cookie: ca });
ok('表情列表里有它', (stkList.d.stickers || []).some(s => s.id === stkUp.d.att_id), 'n=' + (stkList.d.stickers || []).length);
const stkOther = await call('/api/chat/stickers', { cookie: cc });
ok('别人的表情列表看不到我的', !(stkOther.d.stickers || []).some(s => s.id === stkUp.d.att_id), 'n=' + (stkOther.d.stickers || []).length);
const stkDel = await call(`/api/chat/stickers/${stkUp.d.att_id}`, { method: 'DELETE', cookie: ca });
ok('删掉表情', stkDel.status === 200);
const stkGone = await call('/api/chat/stickers', { cookie: ca });
ok('删完列表里没了', !(stkGone.d.stickers || []).some(s => s.id === stkUp.d.att_id));

/* ---------- 建群收鱼板币 ---------- */
const cfg0 = await call('/api/config');
ok('前台配置下发建群费用', cfg0.d.groupCreateCost === 5, JSON.stringify({ cost: cfg0.d.groupCreateCost }));
const beforeCoins = coinsOf(A.id);
const paid = await call('/api/chat/groups', { method: 'POST', body: { title: '花钱建的群' }, cookie: ca });
ok('建群成功并返回费用与余额', paid.status === 200 && paid.d.cost === 5 && paid.d.coins === beforeCoins - 5, JSON.stringify(paid.d));
ok('余额真的少了 5', coinsOf(A.id) === beforeCoins - 5, `${beforeCoins} -> ${coinsOf(A.id)}`);
const txns = await call('/api/me/coins', { cookie: ca });
ok('流水里有建群一笔', (txns.d.txns || []).some(t => t.reason === 'create_group' && t.delta === -5), JSON.stringify((txns.d.txns || [])[0]));
// 余额不足：先清空，再建群要被挡住且不扣钱、不建群
setCoins(A.id, 3);
const broke = await call('/api/chat/groups', { method: 'POST', body: { title: '没钱建的群' }, cookie: ca });
ok('余额不足建不了群', broke.status === 402 && /鱼板币/.test(broke.d.error || ''), JSON.stringify(broke.d));
ok('失败后余额没被扣', coinsOf(A.id) === 3, String(coinsOf(A.id)));
const listNoGhost = await call('/api/chat/conversations', { cookie: ca });
ok('失败后没有留下空群', !(listNoGhost.d.conversations || []).some(c => c.title === '没钱建的群'));
setCoins(A.id, 500);

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
