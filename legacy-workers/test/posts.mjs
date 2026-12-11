import './dev-admin.mjs';
// 广场发帖：创建、时间线、@提及、图片、权限、删除、后台
// 用法：node test/posts.mjs（需本地 8787 的 wrangler dev）
import { QUIZ } from '../src/quiz.js';
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const byId = new Map(QUIZ.map(q => [q.id, q]));
const IP = '203.0.113.' + (Math.floor(Math.random() * 200) + 1);
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (let i = 0; i < 40; i++) {
  try { const r = await fetch(BASE + '/api/config'); if (r.ok) break; } catch {}
  await sleep(500);
}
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
const adminTok = process.env.ADMIN_TOKEN || '';

// 本地库的题库可能被后台/用户补过题（比 src/quiz.js 多），正确答案统一从后台题库取，
// 这样准入卷抽到库里新加的题也能答对。
let BANK = null;
async function answerBank() {
  if (!BANK) {
    const b = await admin('GET', '/quiz?status=active');
    BANK = new Map((b.d.questions || []).map(q => [q.id, q.answersText || []]));
  }
  return BANK;
}

async function makeUser(nick) {
  const inv = await admin('POST', '/invites/create', { max_uses: 1, days: 1, note: 'posts' });
  const email = `post-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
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
  const pr = await call('PUT', '/api/me/profile', { nickname: nick, city: '四川', contact_type: 'qq', contact_value: '1', consent: true, gate: good.d.token }, cookie);
  return { email, cookie, me, profile: pr, nick };
}

const A = await makeUser('帖甲' + String(Date.now()).slice(-4));
const B = await makeUser('帖乙' + String(Date.now()).slice(-4));
ok('测试账号注册并过准入', !!(A.cookie && B.cookie), JSON.stringify([A.profile.status, B.profile.status]));

console.log('== 直接发帖（不需要先过审）');
let r = await call('POST', '/api/posts', { content: '资料还没审，但广场可以直接发', board: 'friend' }, B.cookie);
ok('资料未过审也能直接发帖', r.status === 200 && !!r.d.id, JSON.stringify(r.d));
await sleep(3200);
await admin('POST', '/user', { id: A.me.id, action: 'approve' });
await admin('POST', '/user', { id: B.me.id, action: 'approve' });

console.log('== 创建与时间线');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
r = await call('POST', '/api/posts', { content: `第一条帖子，@${B.nick} 你好\n第二行`, board: 'friend', images: [{ type: 'image/png', data: PNG }] }, A.cookie);
ok('发帖成功', r.status === 200 && /^[a-f0-9]{32}$/.test(r.d.id), JSON.stringify(r.d));
const pid = r.d.id;
ok('带图返回图片地址', r.d.images.length === 1 && r.d.images[0].url.startsWith('/api/posts/img/'), JSON.stringify(r.d.images));

const feed = await call('GET', '/api/posts?page=1', undefined, B.cookie);
const p1 = (feed.d.list || []).find(p => p.id === pid);
ok('时间线能看到帖子', !!p1, JSON.stringify(feed.d.list?.length));
ok('作者信息正确', p1.author.id === A.me.id && p1.author.nickname === A.nick, JSON.stringify(p1?.author));
ok('正文和换行保留', p1.content.includes('第一条帖子') && p1.content.includes('\n'), p1.content);
ok('@提及解析成用户 id', p1.mentions[B.nick] && p1.mentions[B.nick].id === B.me.id, JSON.stringify(p1.mentions));
ok('配图在时间线里', p1.images.length === 1 && p1.images[0].id, JSON.stringify(p1.images));
ok('自己的帖子 mine=true', (await call('GET', '/api/posts?page=1', undefined, A.cookie)).d.list.find(p => p.id === pid).mine === true);
ok('帖子带板块字段', p1.board === 'friend' && p1.boardName === '交友', JSON.stringify([p1.board, p1.boardName]));

const img = await fetch(BASE + p1.images[0].url, { headers: { cookie: B.cookie } });
ok('配图可读', img.status === 200 && img.headers.get('content-type') === 'image/png', img.status + ' ' + img.headers.get('content-type'));
const anonImg = await fetch(BASE + p1.images[0].url);
ok('未登录不能读配图', anonImg.status === 401 || anonImg.status === 404, anonImg.status);

console.log('== 板块');
ok('配置下发 8 个板块', (await call('GET', '/api/config')).d.postBoards.length === 8);
ok('时间线带板块条与总数', feed.d.boards.length === 8 && typeof feed.d.total === 'number', JSON.stringify({ n: feed.d.boards?.length, total: feed.d.total }));
const friendFeed = await call('GET', '/api/posts?board=friend', undefined, B.cookie);
ok('按板块筛选只回该板块', friendFeed.d.board === 'friend' && friendFeed.d.list.some(p => p.id === pid) && friendFeed.d.list.every(p => p.board === 'friend'), JSON.stringify(friendFeed.d.list?.map(p => p.board)));
ok('板块计数包含这条', friendFeed.d.boards.find(b => b.key === 'friend').count >= 1, JSON.stringify(friendFeed.d.boards?.find(b => b.key === 'friend')));
const medFeed = await call('GET', '/api/posts?board=med', undefined, B.cookie);
ok('别的板块看不到这条', !medFeed.d.list.some(p => p.id === pid));
const badBoard = await call('GET', '/api/posts?board=whatever', undefined, B.cookie);
ok('不存在的板块参数按全部处理', badBoard.d.board === '' && badBoard.d.list.length > 0, JSON.stringify(badBoard.d.board));
r = await call('POST', '/api/posts', { content: '没选板块' }, A.cookie);
ok('发帖不选岛被拒', r.status === 400 && r.d.error.includes('岛'), JSON.stringify(r.d));
r = await call('POST', '/api/posts', { content: '乱填岛', board: 'nope' }, A.cookie);
ok('发帖填不存在的岛被拒', r.status === 400 && r.d.error.includes('岛'), JSON.stringify(r.d));

console.log('== 校验与限流');
r = await call('POST', '/api/posts', { content: '   ', board: 'med' }, A.cookie);
ok('空内容被拒', r.status === 400, JSON.stringify(r.d));
r = await call('POST', '/api/posts', { content: '字'.repeat(501), board: 'med' }, A.cookie);
ok('超过 500 字被拒', r.status === 400, JSON.stringify(r.d));
r = await call('POST', '/api/posts', { content: '这里可以代购', board: 'med' }, A.cookie);
ok('站规禁词被拒', r.status === 400 && r.d.error.includes('禁止'), JSON.stringify(r.d));
r = await call('POST', '/api/posts', { content: '发太快', board: 'med' }, A.cookie);
ok('两秒内连发被限流', r.status === 400 && r.d.error.includes('慢'), JSON.stringify(r.d));
r = await call('POST', '/api/posts', { content: '五张图', board: 'med', images: Array(5).fill({ type: 'image/png', data: PNG }) }, A.cookie);
ok('最多 4 张，多出的被忽略或拒绝', r.status === 400 || (r.status === 200 && r.d.images.length <= 4), JSON.stringify(r.d));
r = await call('POST', '/api/posts', { content: '坏图', board: 'med', images: [{ type: 'image/png', data: 'AAAA' }] }, A.cookie);
ok('坏图片被拒', r.status === 400, JSON.stringify(r.d));

console.log('== 删除与权限');
r = await call('DELETE', `/api/posts/${pid}`, undefined, B.cookie);
ok('不能删别人的帖子', r.status === 403, JSON.stringify(r.d));
r = await call('DELETE', `/api/posts/${pid}`, undefined, A.cookie);
ok('作者能删自己的帖子', r.status === 200, JSON.stringify(r.d));
ok('删除后时间线消失', !(await call('GET', '/api/posts', undefined, B.cookie)).d.list.some(p => p.id === pid));

console.log('== 其他人的帖子 / 后台');
await sleep(3200);
r = await call('POST', '/api/posts', { content: '留在时间线里的帖子', board: 'med' }, A.cookie);
ok('再发一条', r.status === 200, JSON.stringify(r.d));
const up = await call('GET', `/api/u/${A.me.id}/posts`, undefined, B.cookie);
ok('个人帖子接口能读', up.status === 200 && up.d.list.some(p => p.id === r.d.id), JSON.stringify(up.d.list?.length));
const adminList = await admin('GET', '/posts?page=1');
ok('后台能看帖子', adminList.status === 200 && adminList.d.posts.some(p => p.id === r.d.id), JSON.stringify(adminList.d.total));
ok('后台帖子带板块名', adminList.d.posts.some(p => p.id === r.d.id && p.boardName === '医疗'));
ok('后台带板块列表', adminList.d.boards.length === 8);
const adminMed = await admin('GET', '/posts?page=1&board=med');
ok('后台按板块筛选', adminMed.d.posts.every(p => p.board === 'med') && adminMed.d.total <= adminList.d.total, JSON.stringify([adminMed.d.total, adminList.d.total]));
const ad = await admin('POST', '/posts/delete', { id: r.d.id });
ok('后台能删帖子', ad.status === 200, JSON.stringify(ad.d));

console.log('== 岛：1000 字 + 附件');
const cfg = (await call('GET', '/api/config')).d;
const novelCfg = cfg.postBoards.find(b => b.key === 'novel');
const medCfg = cfg.postBoards.find(b => b.key === 'med');
ok('配置里岛 1000 字、可带附件', novelCfg.maxChars === 1000 && novelCfg.files === true, JSON.stringify(novelCfg));
ok('配置里别的板块仍是 500 字、不能带附件', medCfg.maxChars === 500 && !medCfg.files, JSON.stringify(medCfg));

async function upload(cookie, name, bytes) {
  const fd = new FormData();
  fd.append('file', new Blob([bytes]), name);
  const r = await fetch(BASE + '/api/posts/files', {
    method: 'POST',
    headers: { 'cf-connecting-ip': IP, ...(cookie ? { cookie } : {}) },
    body: fd,
  });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d };
}
const enc = s => new TextEncoder().encode(s);

await sleep(3200);
r = await call('POST', '/api/posts', { content: '字'.repeat(600), board: 'med' }, A.cookie);
ok('普通版 600 字仍被拒', r.status === 400 && r.d.error.includes('500'), JSON.stringify(r.d));
await sleep(3200);
r = await call('POST', '/api/posts', { content: '字'.repeat(1001), board: 'novel' }, A.cookie);
ok('岛 1001 字被拒', r.status === 400 && r.d.error.includes('1000'), JSON.stringify(r.d));

const anonUp = await upload('', 'a.txt', enc('匿名'));
ok('未登录不能传附件', anonUp.status === 401, anonUp.status);
const badExt = await upload(A.cookie, 'a.exe', enc('MZ'));
ok('不支持的后缀被拒', badExt.status === 400 && badExt.d.error.includes('txt'), JSON.stringify(badExt.d));
const bigTxt = await upload(A.cookie, 'big.txt', new Uint8Array(4 * 1024 * 1024 + 1).fill(0x41));
ok('txt 超过 4MB 被拒', bigTxt.status === 400 && bigTxt.d.error.includes('4MB'), JSON.stringify(bigTxt.d));
const fakeEpub = new Uint8Array(11 * 1024 * 1024);
fakeEpub.set(enc('PK\x03\x04'), 0);
fakeEpub.set(enc('application/epub+zip'), 30);
const bigEpub = await upload(A.cookie, 'big.epub', fakeEpub);
ok('epub 超过 10MB 被拒', bigEpub.status === 400 && bigEpub.d.error.includes('10MB'), JSON.stringify(bigEpub.d));
const badEpub = await upload(A.cookie, 'bad.epub', enc('not a zip at all, definitely not an epub file'));
ok('假 epub 被拒', badEpub.status === 400, JSON.stringify(badEpub.d));

const txt = await upload(A.cookie, '第一章 相遇.md', enc('# 第一章\n\n她说："走吧。"\n'));
ok('md 上传成功', txt.status === 200 && /^[a-f0-9]{32}$/.test(txt.d.id || ''), JSON.stringify(txt.d));
ok('附件返回原名与大小', txt.d.name === '第一章 相遇.md' && txt.d.size > 0, JSON.stringify([txt.d.name, txt.d.size]));
const gbk = await upload(A.cookie, 'gbk.txt', new Uint8Array([0xb2, 0xe2, 0xca, 0xd4]));
ok('GBK 文本也能传', gbk.status === 200, JSON.stringify(gbk.d));
const smallEpub = new Uint8Array(600);
smallEpub.set(enc('PK\x03\x04'), 0);
smallEpub.set(enc('application/epub+zip'), 30);
const epub = await upload(A.cookie, 'book.epub', smallEpub);
ok('epub 上传成功', epub.status === 200 && epub.d.ext === 'epub', JSON.stringify(epub.d));

await sleep(3200);
r = await call('POST', '/api/posts', { content: '这是岛带附件的帖子：' + '文'.repeat(900), board: 'novel', files: [txt.d.id, epub.d.id, gbk.d.id] }, A.cookie);
ok('岛 1000 字以内能发，带 3 个附件', r.status === 200 && r.d.files.length === 3, JSON.stringify(r.d));
const novelPid = r.d.id;
const novelFeed = await call('GET', '/api/posts?board=novel', undefined, B.cookie);
const np = novelFeed.d.list.find(p => p.id === novelPid);
ok('时间线带附件名/大小/下载地址', !!np && np.files.length === 3 && np.files[0].name && np.files[0].size > 0 && np.files[0].url.startsWith('/api/posts/file/'), JSON.stringify(np?.files));

const mdUrl = np.files.find(f => f.ext === 'md').url;
const gbkUrl = np.files.find(f => f.name === 'gbk.txt').url;
const epubUrl = np.files.find(f => f.ext === 'epub').url;
const coinsB0 = (await call('GET', '/api/me/coins', undefined, B.cookie)).d.coins;
ok('下载前 B 有鱼板币', coinsB0 >= 10, String(coinsB0));

// 在线看：免费，md 返回原文
const pv = await fetch(BASE + mdUrl + '/preview', { headers: { cookie: B.cookie } });
const pvD = await pv.json();
ok('md 能在线看，返回原文', pv.status === 200 && pvD.text.includes('第一章') && pvD.ext === 'md' && pvD.truncated === false, JSON.stringify(pvD).slice(0, 160));
const pvCoins = (await call('GET', '/api/me/coins', undefined, B.cookie)).d.coins;
ok('在线看不扣鱼板币', pvCoins === coinsB0, `${coinsB0} → ${pvCoins}`);
const pvEpub = await fetch(BASE + epubUrl + '/preview', { headers: { cookie: B.cookie } });
ok('epub 不能在线看（400）', pvEpub.status === 400, pvEpub.status);
const pvAnon = await fetch(BASE + mdUrl + '/preview');
ok('未登录不能在线看', pvAnon.status === 401 || pvAnon.status === 404, pvAnon.status);

// 下载：别人下扣 1 个鱼板币
const dl = await fetch(BASE + mdUrl, { headers: { cookie: B.cookie } });
const dlText = await dl.text();
ok('附件能下载，内容对得上', dl.status === 200 && dlText.includes('第一章') && /attachment/.test(dl.headers.get('content-disposition') || ''), dl.status + ' ' + dl.headers.get('content-disposition'));
ok('下载扣 1 个鱼板币', dl.headers.get('x-coin-cost') === '1' && Number(dl.headers.get('x-coins')) === coinsB0 - 1, `cost=${dl.headers.get('x-coin-cost')} bal=${dl.headers.get('x-coins')}`);
const mdTxn = (await call('GET', '/api/me/coins', undefined, B.cookie)).d;
ok('流水里记了下载附件', mdTxn.coins === coinsB0 - 1 && mdTxn.txns.some(t => t.reason === 'download' && t.delta === -1 && t.label === '下载附件'), JSON.stringify(mdTxn.txns.slice(0, 2)));

// 作者下载自己的免费
const coinsA0 = (await call('GET', '/api/me/coins', undefined, A.cookie)).d.coins;
const gbkDl = await fetch(BASE + gbkUrl, { headers: { cookie: A.cookie } });
ok('GBK 已转成 UTF-8', (await gbkDl.text()) === '测试');
ok('作者下载自己的附件免费', gbkDl.headers.get('x-coin-cost') === '0' && (await call('GET', '/api/me/coins', undefined, A.cookie)).d.coins === coinsA0, `${coinsA0}`);

// 把 B 的余额花光：再下 9 次，第 11 次应被拦
let left = coinsB0 - 1;
while (left > 0) {
  const r2 = await fetch(BASE + mdUrl, { headers: { cookie: B.cookie } });
  await r2.arrayBuffer();
  left--;
}
const poor = await fetch(BASE + mdUrl, { headers: { cookie: B.cookie } });
const poorD = await poor.json().catch(() => ({}));
ok('鱼板币不够时下载被拒（403）', poor.status === 403 && /不够/.test(poorD.error || ''), JSON.stringify(poorD));
const afterPoor = (await call('GET', '/api/me/coins', undefined, B.cookie)).d;
ok('被拒时余额保持 0、不扣费', afterPoor.coins === 0, String(afterPoor.coins));

const anonDl = await fetch(BASE + np.files[0].url);
ok('未登录不能下载附件', anonDl.status === 401 || anonDl.status === 404, anonDl.status);

// 超长文本：在线看只给前 20 万字
await sleep(3200);
const longTxt = await upload(A.cookie, 'long.txt', enc('甲'.repeat(200000) + '尾巴'));
const longPost = await call('POST', '/api/posts', { content: '超长预览测试', board: 'novel', files: [longTxt.d.id] }, A.cookie);
ok('20 万字的长附件能发', longPost.status === 200 && longPost.d.files.length === 1, JSON.stringify(longPost.d).slice(0, 120));
const pvLong = await (await fetch(BASE + longPost.d.files[0].url + '/preview', { headers: { cookie: A.cookie } })).json();
ok('超过 20 万字只返回前 20 万字', pvLong.truncated === true && pvLong.text.length === 200000, `${pvLong.truncated} ${pvLong.text.length}`);

await sleep(3200);
const fresh = [];
for (let i = 0; i < 4; i++) fresh.push(await upload(A.cookie, `f${i}.txt`, enc('你好' + i)));
const fileOnFriend = await call('POST', '/api/posts', { content: '普通版硬塞附件', board: 'friend', files: [fresh[0].d.id] }, A.cookie);
ok('非岛带附件被拒', fileOnFriend.status === 400 && fileOnFriend.d.error.includes('附件'), JSON.stringify(fileOnFriend.d));
const steal = await call('POST', '/api/posts', { content: '抢别人的附件', board: 'novel', files: [fresh[0].d.id] }, B.cookie);
ok('不能用别人传的附件', steal.status === 400, JSON.stringify(steal.d));

await sleep(3200);
const tooMany = await call('POST', '/api/posts', { content: '四个附件', board: 'novel', files: fresh.map(f => f.d.id) }, A.cookie);
ok('最多 3 个附件', tooMany.status === 400 && tooMany.d.error.includes('3'), JSON.stringify(tooMany.d));

r = await call('DELETE', `/api/posts/${novelPid}`, undefined, A.cookie);
ok('删帖成功', r.status === 200, JSON.stringify(r.d));
const goneDl = await fetch(BASE + np.files[0].url, { headers: { cookie: B.cookie } });
ok('删帖后附件也失效', goneDl.status === 404, goneDl.status);

console.log(`\n== ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);



