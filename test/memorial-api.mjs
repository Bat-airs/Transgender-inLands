import './dev-admin.mjs';
// 纪念墙接口测试：公开读取 + 后台增删改 + 隐藏后不出现在前台
// 需要本地 wrangler dev 跑在 8787 且 DEV_MODE=1（后台免登录）
const BASE = 'http://127.0.0.1:8787';
let pass = 0, fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
}
async function j(path, opts = {}) {
  const r = await fetch(BASE + path, opts);
  const d = await r.json().catch(() => ({}));
  return { status: r.status, d };
}
const post = (path, body) => j(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const pub = await j('/api/memorials');
ok('公开列表 200', pub.status === 200);
ok('公开列表是数组', Array.isArray(pub.d.items));

const before = pub.d.items.length;
const created = await post('/admin/api/memorials/save', { name: '接口测试·甲', years: '1900–1999', city: '测试城', note: '测试纪念语', sort: 123 });
ok('新增成功', created.status === 200 && created.d.id);
const id = created.d.id;

const after = (await j('/api/memorials')).d.items;
ok('新增后公开可见', after.some(x => x.id === id && x.name === '接口测试·甲'));

await post('/admin/api/memorials/save', { id, name: '接口测试·乙', sort: -5 });
const upd = (await j('/api/memorials')).d.items.find(x => x.id === id);
ok('更新即时生效', upd && upd.name === '接口测试·乙' && upd.sort === -5);

await post('/admin/api/memorials/save', { id, visible: 0 });
const hidden = (await j('/api/memorials')).d.items;
ok('隐藏后不出现在前台', !hidden.some(x => x.id === id));
const adminList = (await j('/admin/api/memorials')).d.items;
ok('后台仍能看到隐藏条目', adminList.some(x => x.id === id && x.visible === 0));

const bad = await post('/admin/api/memorials/save', { name: '   ' });
ok('空姓名被拒', bad.status === 400 && bad.d.error);
const tooLong = await post('/admin/api/memorials/save', { name: 'x'.repeat(41) });
ok('姓名超长被拒', tooLong.status === 400);

const del = await post('/admin/api/memorials/delete', { id });
ok('删除成功', del.status === 200 && del.d.ok);
ok('删除后前台不可见', !(await j('/api/memorials')).d.items.some(x => x.id === id));
const delAgain = await post('/admin/api/memorials/delete', { id });
ok('重复删除返回 404', delAgain.status === 404);

// 生卒年不限年份、可精确到年月日（含今年去世）
const full = await post('/admin/api/memorials/save', { name: '接口测试·丙', years: '1980年3月5日—2026年7月1日', sort: 124 });
ok('可精确到年月日的生卒年', full.status === 200 && full.d.id);
const fullRow = (await j('/admin/api/memorials')).d.items.find(x => x.id === full.d.id);
ok('年月日原样保存', !!fullRow && fullRow.years === '1980年3月5日—2026年7月1日', JSON.stringify(fullRow && fullRow.years));
await post('/admin/api/memorials/delete', { id: full.d.id });

// 照片：后台上传 → 建条目 → 公开可取 → 换图删图 → 删条目一起清理
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const up1 = await post('/admin/api/memorial-img', { data: PNG1 });
ok('照片上传成功', up1.status === 200 && /^[a-f0-9]{32}$/.test(up1.d.id) && up1.d.url === '/api/memorials/img/' + up1.d.id);
const img1 = await fetch(BASE + up1.d.url);
ok('公开照片能取到（png）', img1.status === 200 && (img1.headers.get('content-type') || '').startsWith('image/png'));
const badUp = await post('/admin/api/memorial-img', { data: 'bm90IGFuIGltYWdl' });
ok('非图片被拒', badUp.status === 400);
const bigUp = await post('/admin/api/memorial-img', { data: 'A'.repeat(720000) });
ok('超大照片被拒', bigUp.status === 400);

const withPhoto = await post('/admin/api/memorials/save', { name: '接口测试·照', years: '1960—2026', note: '有照片', sort: 125, photo: up1.d.id });
ok('带照片新增成功', withPhoto.status === 200 && withPhoto.d.id);
const rowP = (await j('/api/memorials')).d.items.find(x => x.id === withPhoto.d.id);
ok('前台返回照片地址', !!rowP && rowP.photo === up1.d.id && rowP.photoUrl === '/api/memorials/img/' + up1.d.id, JSON.stringify(rowP && rowP.photoUrl));

const up2 = await post('/admin/api/memorial-img', { data: PNG1 });
ok('第二次上传成功', up2.status === 200 && up2.d.id !== up1.d.id);
await post('/admin/api/memorials/save', { id: withPhoto.d.id, photo: up2.d.id });
ok('换照片后旧图删除', (await fetch(BASE + up1.d.url)).status === 404);
const rowP2 = (await j('/api/memorials')).d.items.find(x => x.id === withPhoto.d.id);
ok('换照片后新图可访问', !!rowP2 && rowP2.photo === up2.d.id && (await fetch(BASE + rowP2.photoUrl)).status === 200);

await post('/admin/api/memorials/save', { id: withPhoto.d.id, photo: '' });
const rowP3 = (await j('/api/memorials')).d.items.find(x => x.id === withPhoto.d.id);
ok('清空照片后 photoUrl 为空', !!rowP3 && rowP3.photoUrl === '' && (await fetch(BASE + up2.d.url)).status === 404);

const badRef = await post('/admin/api/memorials/save', { name: '接口测试·坏照片', photo: 'a'.repeat(32) });
ok('照片 id 不存在被拒', badRef.status === 400 && badRef.d.error);

const up3 = await post('/admin/api/memorial-img', { data: PNG1 });
const withPhoto2 = await post('/admin/api/memorials/save', { name: '接口测试·照二', sort: 126, photo: up3.d.id });
await post('/admin/api/memorials/delete', { id: withPhoto2.d.id });
ok('删除条目后照片一起删', (await fetch(BASE + up3.d.url)).status === 404);
await post('/admin/api/memorials/delete', { id: withPhoto.d.id });

const finalCount = (await j('/api/memorials')).d.items.length;
ok('数据回到测试前', finalCount === before, `before=${before} after=${finalCount}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

