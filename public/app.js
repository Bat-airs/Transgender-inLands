'use strict';
const $app = document.getElementById('app');
const $nav = document.getElementById('nav');
const $dlg = document.getElementById('dlg');
const state = { me: null, cfg: {}, city: '', page: 1, cities: [], intents: {}, genders: {}, gateToken: '', gateTheme: '', homeMd: undefined, coins: 0 };
// 准入令牌：刷新后还能用，30 分钟过期
try { state.gateToken = sessionStorage.getItem('gateToken') || ''; } catch {}
// 答题方向也存 session，重试沿用
try { state.gateTheme = sessionStorage.getItem('gateTheme') || ''; } catch {}
const TYPE = { qq: 'QQ', tg: 'TG', wechat: '微信', email: '邮箱', other: '其他' };
// 自定义平台用用户自己填的名称
const typeLabel = (t, fallback = '其他') => TYPE[t] || String(t || '').trim() || fallback;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 复制小段文本；非安全上下文没有剪贴板，退回 prompt
async function copyText(text, btn) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (btn) { const old = btn.textContent; btn.textContent = '已复制'; setTimeout(() => { btn.textContent = old; }, 1200); }
  } catch { await sitePrompt('复制', { value: text, okText: '关闭' }); }
}

// otpauth 链接 → SVG 二维码。库没加载或编码失败返回空串，调用方退回显示密钥
function qrSvg(text, size = 200) {
  try {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    return q.createSvgTag({ cellSize: Math.max(3, Math.floor(size / (n + 8))), margin: 4, scalable: true });
  } catch { return ''; }
}

async function api(path, opts = {}) {  const r = await fetch(path, {
    method: opts.method || 'GET',
    // opts.raw：FormData / Blob 直接交给 fetch，别套 JSON
    headers: opts.raw ? {} : (opts.body ? { 'content-type': 'application/json' } : {}),
    body: opts.raw ? opts.raw : (opts.body ? JSON.stringify(opts.body) : undefined),
    credentials: 'same-origin',
  });
  const data = await r.json().catch(() => ({}));
  // 没有 error 字段时（多半 500）带上状态码
  if (!r.ok) throw Object.assign(new Error(data.error || `请求失败（${r.status}）`), { status: r.status, data });
  return data;
}

function dialog(html, onMount) {
  $dlg.innerHTML = html;
  $dlg.showModal();
  $dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $dlg.close());
  onMount && onMount($dlg);
}
// 统一用 ui-dialog.js 的 siteConfirm，和后台同款
function confirmBox(title, text, okText = '确定') {
  return window.siteConfirm(text, { title, okText });
}

/* ---------- 全站右键菜单 ----------
 * 一个浮层，#ctx-menu，挂在 body 上；同一时刻只开一个。
 * 用法：openCtxMenu(x, y, [{ label, hint, danger, disabled, onClick } | '-'])
 *   '-' 是分隔线；onClick 拿不到就说明是纯标题行。
 * 交互：点外部 / Esc / 滚动 / 窗口 resize 一律关掉；菜单贴边时自动翻转，不超出视口。
 */
const CTX_EDGE = 6;

function ctxEl() {
  let el = document.getElementById('ctx-menu');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ctx-menu';
    el.className = 'ctx-menu';
    el.setAttribute('role', 'menu');
    document.body.appendChild(el);
  }
  return el;
}

function closeCtxMenu() {
  const el = document.getElementById('ctx-menu');
  if (el) el.classList.remove('open');
}

function openCtxMenu(x, y, items) {
  const list = (items || []).filter(Boolean);
  if (!list.length) return;
  const el = ctxEl();
  el.innerHTML = list.map((it, i) => {
    if (it === '-') return '<div class="ctx-sep"></div>';
    if (it.head) return `<div class="ctx-head">${esc(it.head)}</div>`;
    return `<button type="button" class="ctx-item${it.danger ? ' danger' : ''}" role="menuitem"
      data-i="${i}"${it.disabled ? ' disabled' : ''}>${esc(it.label)}${
      it.hint ? `<span class="ctx-hint">${esc(it.hint)}</span>` : ''}</button>`;
  }).join('');

  el.classList.add('open');
  // 先摆到左上，量出实际尺寸再决定放哪边
  el.style.left = '0px';
  el.style.top = '0px';
  const w = el.offsetWidth || 200;
  const h = el.offsetHeight || 0;
  const vw = window.innerWidth, vh = window.innerHeight;
  let left = x, top = y;
  if (left + w + CTX_EDGE > vw) left = x - w;
  if (top + h + CTX_EDGE > vh) top = y - h;
  // 兜底：不管传进来的坐标多离谱（贴边、负值、超屏），都保证整块留在视口里
  left = Math.min(Math.max(CTX_EDGE, left), Math.max(CTX_EDGE, vw - w - CTX_EDGE));
  top = Math.min(Math.max(CTX_EDGE, top), Math.max(CTX_EDGE, vh - h - CTX_EDGE));
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';

  el.querySelectorAll('.ctx-item').forEach(b => {
    b.onclick = async ev => {
      ev.stopPropagation();
      const it = list[Number(b.dataset.i)];
      closeCtxMenu();
      if (!it || !it.onClick) return;
      try { await it.onClick(); } catch (e) { siteAlert(e.message); }
    };
  });
  return el;
}

// 全局只绑一次：点别处 / Esc / 滚动 / 改窗口大小都关菜单
if (!window.__ctxBound) {
  window.__ctxBound = true;
  document.addEventListener('pointerdown', e => {
    const el = document.getElementById('ctx-menu');
    if (el && el.classList.contains('open') && !el.contains(e.target)) closeCtxMenu();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCtxMenu(); }, true);
  window.addEventListener('resize', closeCtxMenu);
  window.addEventListener('blur', closeCtxMenu);
  // 触摸设备上长按也会走 contextmenu，同样要能关
  document.addEventListener('scroll', closeCtxMenu, true);
}

// 触摸设备没有右键：长按 500ms 当右键用。
// 手指一动就取消，避免滚动列表时误弹菜单。
function bindLongPress(el, handler, ms = 500) {
  if (!el) return;
  let timer = null, sx = 0, sy = 0, fired = false;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  el.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY; fired = false;
    clear();
    timer = setTimeout(() => {
      fired = true;
      // 用长按位置伪造一个鼠标事件给同一个 handler
      handler({ clientX: sx, clientY: sy, preventDefault() {}, stopPropagation() {}, target: el });
    }, ms);
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    const t = e.touches[0];
    if (!t) return;
    if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) clear();
  }, { passive: true });
  el.addEventListener('touchend', e => {
    clear();
    // 长按已经弹了菜单就吃掉这次点击，免得又进会话
    if (fired) { e.preventDefault(); fired = false; }
  });
  el.addEventListener('touchcancel', clear);
}

// 给元素挂右键：handler 收 (event) 自己决定菜单内容
function onCtx(el, handler) {
  if (!el) return;
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
    handler(e);
  });
}

/* ---------- 图片处理：压缩 + 头像裁剪 ---------- */
function compressImage(file, maxSide = 1280, quality = 0.82) {
  return new Promise((res, rej) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL('image/jpeg', quality).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('这张图读不出来')); };
    img.src = url;
  });
}

/* 上传前压到 base64 500KB 以内：长边和质量一起降 */
async function compressUpload(file, maxSide = 1280) {
  const LIMIT = Math.floor(500 * 1024 * 0.9 * 4 / 3); // 约 450KB 原始字节
  let data = await compressImage(file, maxSide, 0.82);
  for (const [side, q] of [[Math.min(maxSide, 1000), 0.72], [900, 0.62], [720, 0.52], [560, 0.45]]) {
    if (data.length <= LIMIT) return data;
    data = await compressImage(file, side, q);
  }
  if (data.length > LIMIT) throw new Error('这张图压不到 500KB 以内，换一张试试');
  return data;
}

// 头像裁剪：拖动缩放，导出 320×320 方图
function openAvatarCropper(file, onDone) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const S = 260;
    let zoom = 1, ox = 0, oy = 0, drag = null;
    const base = () => S / Math.min(img.naturalWidth, img.naturalHeight);
    const size = () => base() * zoom;
    const clamp = () => {
      const w = img.naturalWidth * size(), h = img.naturalHeight * size();
      ox = Math.min(0, Math.max(S - w, ox));
      oy = Math.min(0, Math.max(S - h, oy));
    };
    ox = (S - img.naturalWidth * base()) / 2;
    oy = (S - img.naturalHeight * base()) / 2;
    dialog(`<h3>调整头像</h3>
      <p class="muted" style="margin-top:0">拖动图片、用滑块缩放，让脸落在圆框中间。</p>
      <canvas id="cav" width="${S}" height="${S}" class="crop-canvas"></canvas>
      <input type="range" id="cz" min="1" max="3" step="0.01" value="1" class="crop-zoom">
      <div class="actions"><button class="btn ghost" data-close>取消</button><button class="btn" id="cavok">使用这张</button></div>`, d => {
      const cv = d.querySelector('#cav');
      const ctx = cv.getContext('2d');
      const draw = () => {
        clamp();
        ctx.clearRect(0, 0, S, S);
        ctx.save();
        ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(img, ox, oy, img.naturalWidth * size(), img.naturalHeight * size());
        ctx.restore();
        ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2 - 1, 0, Math.PI * 2);
        ctx.strokeStyle = '#f5a9b8'; ctx.lineWidth = 2; ctx.stroke();
      };
      draw();
      d.querySelector('#cz').oninput = e => { zoom = Number(e.target.value); draw(); };
      cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', e => {
        if (!drag) return;
        ox += e.clientX - drag.x; oy += e.clientY - drag.y;
        drag = { x: e.clientX, y: e.clientY };
        draw();
      });
      cv.addEventListener('pointerup', () => { drag = null; });
      cv.addEventListener('pointercancel', () => { drag = null; });
      d.querySelector('#cavok').onclick = () => {
        const OUT = 320, k = OUT / S;
        const oc = document.createElement('canvas');
        oc.width = oc.height = OUT;
        const octx = oc.getContext('2d');
        octx.fillStyle = '#fff';
        octx.fillRect(0, 0, OUT, OUT);
        octx.drawImage(img, ox * k, oy * k, img.naturalWidth * size() * k, img.naturalHeight * size() * k);
        const data = oc.toDataURL('image/jpeg', 0.88).split(',')[1];
        $dlg.close();
        onDone(data);
      };
    });
  };
  img.onerror = () => siteAlert('这张图读不出来');
  img.src = url;
}

function pickFile(accept, onFile, multiple = false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => { const fs = [...(input.files || [])]; if (fs.length) onFile(fs); };
  input.click();
}

// 左侧分组导航：可折叠，当前页所在分组自动展开
const FRONT_NAV_OPEN = 'tr-front-nav-open';
function renderNav(pending = 0, unread = 0, friendPending = 0, coins = 0, ticketUnread = 0) {
  const r = (location.hash || '#/').split('?')[0];
  const hit = h => (h === '#/' ? r === '#/' : r === h || r.startsWith(h + '/'));
  const badge = n => (n ? `<span class="badge">${n}</span>` : '');
  let openSet = null;
  try { const raw = localStorage.getItem(FRONT_NAV_OPEN); if (raw) openSet = new Set(JSON.parse(raw)); } catch {}

  const groups = state.me
    ? [
      ['浏览', [['#/feed', '广场'], ['#/meet', '漂流瓶'], ['#/anime', '文化作品']]],
      ['社交', [['#/im', '聊天' + badge(unread)], ['#/friends', '好友' + badge(friendPending)], ['#/requests', '申请' + badge(pending)]]],
      ['我的', [['#/me/edit', '我的资料'], ['#/tickets', '工单' + badge(ticketUnread)]]],
      ['资料', [
        ['https://mtf.wiki/zh-cn/docs', 'MtF Wiki'],
        ['https://hrtyaku.com/zh', 'HRT 科普'],
      ]],
    ]
    : [
      ['资料', [
        ['https://mtf.wiki/zh-cn/docs', 'MtF Wiki'],
        ['https://hrtyaku.com/zh', 'HRT 科普'],
      ]],
    ];
  const item = (h, t) => /^https?:\/\//.test(h)
    ? `<a href="${h}" target="_blank" rel="noopener noreferrer">${t}</a>`
    : `<a href="${h}" class="${hit(h) ? 'on' : ''}">${t}</a>`;
  const group = ([title, items]) => {
    const open = openSet ? (openSet.has(title) || items.some(([h]) => hit(h))) : true;
    return `<details class="sn-grp" data-g="${title}"${open ? ' open' : ''}>
      <summary><span>${title}</span><i class="caret"></i></summary>
      <div class="sn-links">${items.map(([h, t]) => item(h, t)).join('')}</div>
    </details>`;
  };

  const util = state.me
    ? `<a href="#/coins" class="coin-nav${hit('#/coins') ? ' on' : ''}" title="鱼板币">🍥 <b>${coins}</b></a><a href="#" id="logout">退出</a>`
    : `<a href="#/login" class="${hit('#/login') ? 'on' : ''}">登录</a><a href="#/register" class="${hit('#/register') ? 'on' : ''}">注册</a>`;

  $nav.innerHTML = `<a class="sn-home${hit('#/') ? ' on' : ''}" href="#/">群岛</a>` +
    (state.me
      ? groups.map(group).join('')
      : item('#/anime', '文化作品') + groups.map(group).join('')) +
    `<div class="sn-foot">${util}</div>`;

  $nav.querySelectorAll('details.sn-grp').forEach(d => d.addEventListener('toggle', () => {
    const s = [...$nav.querySelectorAll('details.sn-grp[open]')].map(x => x.dataset.g);
    try { localStorage.setItem(FRONT_NAV_OPEN, JSON.stringify(s)); } catch {}
  }));
  const lo = document.getElementById('logout');
  if (lo) lo.onclick = async e => { e.preventDefault(); await api('/api/auth/logout', { method: 'POST' }); state.me = null; state.gateToken = ''; state.gateTheme = ''; try { sessionStorage.removeItem('gateToken'); sessionStorage.removeItem('gateTheme'); } catch {} location.hash = '#/'; route(); };
  syncNavDrawer();
}

/* ---------- 手机端导航抽屉 ----------
 * 桌面端（>860px）这三样都 display:none，JS 这边只是同步 class，
 * 不参与断点判断，避免 resize 时状态错乱。 */
function navDrawerOpen(on) {
  const nav = document.getElementById('nav');
  const scrim = document.getElementById('nav-scrim');
  const fab = document.getElementById('nav-fab');
  if (!nav) return;
  const want = on === undefined ? !nav.classList.contains('open') : on;
  nav.classList.toggle('open', want);
  document.body.classList.toggle('nav-open', want);
  if (scrim) { scrim.hidden = false; scrim.classList.toggle('show', want); }
  if (fab) { fab.classList.toggle('open', want); fab.setAttribute('aria-expanded', want ? 'true' : 'false'); }
}
// 路由切换后收起抽屉，否则点完链接它还盖在页面上
function syncNavDrawer() {
  const nav = document.getElementById('nav');
  if (nav && (nav.classList.contains('open') || document.body.classList.contains('nav-open'))) navDrawerOpen(false);
}
if (!window.__navFabBound) {
  window.__navFabBound = true;
  document.addEventListener('click', e => {
    if (e.target.closest('#nav-fab')) { navDrawerOpen(); return; }
    if (e.target.closest('#nav-scrim')) { navDrawerOpen(false); return; }
    const nav = document.getElementById('nav');
    // 抽屉开着时点里面的链接就收起来
    if (nav && nav.classList.contains('open') && e.target.closest('#nav a')) setTimeout(() => navDrawerOpen(false), 0);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') navDrawerOpen(false); });
  window.addEventListener('resize', () => { if (innerWidth > 860) navDrawerOpen(false); });
}

async function loadMe() {
  try { state.me = await api('/api/me'); } catch { state.me = null; }
}

/* ---------- 群岛 ---------- */
async function viewList() {
  const data = await api(`/api/profiles?city=${encodeURIComponent(state.city)}&page=${state.page}`);
  state.cities = data.cities; state.intents = data.intents;
  state.genders = data.genders || state.genders;
  if (state.homeMd === undefined) {
    try { state.homeMd = (await api('/api/home')).md || ''; } catch { state.homeMd = ''; }
  }
  let hint = '';
  if (!state.me) {
    const cfg = state.cfg || {};
    const closed = cfg.registrationOpen === false;
    const needInvite = cfg.inviteRequired !== false;
    const btns = socialButtons(cfg);
    // 全部平台都下线时不画空按钮行，也不提第三方账号（免得指向不存在的入口）
    hint = `<div class="box" id="homeLogin">
      <p style="margin:0 0 10px"><b>${closed ? '登录' : '登录 / 注册'}</b></p>
      ${btns ? `<div style="display:flex;gap:8px">${btns}</div>` : ''}
      ${!closed && needInvite ? `<label style="margin-top:12px">邀请码 <small class="muted">（第一次注册必填）</small></label>
      <input type="text" id="homeinv" placeholder="向站内朋友要一个" autocomplete="off" autocapitalize="characters">` : ''}
      <p class="muted" style="margin-top:8px"><small>${btns ? '第三方账号第一次用会先让你留个邮箱（可选），再答准入题。' : ''}${closed ? '本站暂时关闭注册，老用户可以照常登录。' : `邮箱登录在<a href="#/login">登录页</a>，新账号去<a href="#/register">注册页</a>。`}</small></p>
      <p class="muted" style="margin:0;margin-top:4px"><small>登录后才能看到简介和联系方式。</small></p>
    </div>`;
  }
  else if (!state.me.consented) hint = `<p class="notice calm">你还没填资料，别人看不到你。<a href="#/me/edit">现在去填</a></p>`;
  else if (!state.me.reviewed) hint = `<p class="notice calm">你的资料在等人工审核，通过后会出现在群岛里。</p>`;

  // 手机上卡片走两列，放不下这么多文字按钮：操作收进「⋯」菜单。
  // 数据存一份，菜单点开时按 id 取，避免把状态写进 DOM 属性。
  state.__people = new Map(data.list.map(p => [p.id, p]));
  const cards = data.list.map(p => `
    <div class="person" data-id="${p.id}">
      <div class="head">
        ${p.avatar ? `<img class="av" src="${esc(p.avatar)}" alt="" loading="lazy">`
          : `<span class="av ph">${esc((p.nickname || '?').slice(0, 1))}</span>`}
        <span class="name">${esc(p.nickname)}</span>
        ${p.gender ? `<span class="pill gender">${esc(p.gender)}</span>` : ''}
        ${state.me ? `<button class="more" type="button" data-act="menu" aria-label="更多操作">⋯</button>` : ''}
        <span class="city">${esc(p.city)}${p.region ? ' · ' + esc(p.region) : ''}</span>
        <span class="tags">${(p.intent || []).map(k => `<i>${esc(data.intents[k])}</i>`).join('')}</span>
      </div>
      ${p.bio ? `<div class="bio">${esc(p.bio)}</div>` : ''}
      ${state.me ? `<div class="foot">
        ${p.offline ? '<span class="muted">暂时隐藏了联系方式</span>'
          : `<span class="slot"><button class="btn ghost" data-act="reveal">${p.contact_visibility === 'public' ? '看' + esc(typeLabel(p.contact_type)) : '申请看' + esc(typeLabel(p.contact_type))}</button></span>`}
        <span class="right"><a class="linkbtn" href="#/u/${p.id}">主页</a>${
          p.friend ? '<button class="linkbtn" data-act="dm">私信</button>'
            : p.pending_friend ? '<span class="muted">已申请好友</span>'
            : '<button class="linkbtn" data-act="friend">加好友</button>'
        }<button class="linkbtn" data-act="block">拉黑</button><button class="linkbtn" data-act="report">举报</button></span>
      </div>` : ''}
    </div>`).join('');

  const home = state.page === 1 && state.homeMd ? `<section class="home-md">${renderMd(state.homeMd)}</section>` : '';
  $app.innerHTML = `
    ${home}
    <p class="notice">城市与联系方式均由用户本人填写，本站未做真伪核实。见面请自行判断安全，优先选择公共场所，并告知朋友行程。</p>
    ${hint}
    <div class="people">${cards || '<div class="empty">这里还没有人。</div>'}</div>
    <div class="pager">
      <button class="btn ghost" id="prev" ${state.page <= 1 ? 'disabled' : ''}>上一页</button>
      <button class="btn ghost" id="next" ${data.hasMore ? '' : 'disabled'}>下一页</button>
    </div>`;

  mountMd();
  $app.querySelector('#prev').onclick = () => { state.page--; viewList(); };
  $app.querySelector('#next').onclick = () => { state.page++; viewList(); };
  $app.querySelectorAll('#homeLogin [data-social]').forEach(b => {
    b.onclick = () => {
      const inv = $app.querySelector('#homeinv');
      const q = inv && inv.value.trim() ? '?invite=' + encodeURIComponent(inv.value.trim()) : '';
      location.href = '/api/auth/' + b.dataset.social + '/start' + q;
    };
  });
  $app.querySelectorAll('.person [data-act]').forEach(b => b.onclick = () => {
    const card = b.closest('.person');
    if (b.dataset.act === 'menu') return openPersonMenu(card, b);
    ({ reveal: doReveal, block: doBlock, report: doReport, dm: doDM, friend: doFriend })[b.dataset.act](card.dataset.id, card);
  });
}

// 手机端卡片右上「⋯」：把挤不下的操作收进来（桌面端也有，不碍事）
function openPersonMenu(card, btn) {
  const p = state.__people && state.__people.get(card.dataset.id);
  if (!p) return;
  const r = btn.getBoundingClientRect();
  const items = [
    { label: '查看主页', onClick: () => { location.hash = '#/u/' + p.id; } },
    p.friend
      ? { label: '发私信', onClick: () => doDM(p.id, card) }
      : p.pending_friend ? { label: '已申请好友', disabled: true }
      : { label: '加好友', onClick: () => doFriend(p.id, card) },
    '-',
    { label: '拉黑', danger: true, onClick: () => doBlock(p.id, card) },
    { label: '举报', danger: true, onClick: () => doReport(p.id, card) },
  ];
  openCtxMenu(Math.round(r.right - 180), Math.round(r.bottom + 6), items);
}

async function doReveal(id, card) {
  const slot = card.querySelector('.slot');
  let r;
  try { r = await api(`/api/profiles/${id}/reveal`, { method: 'POST' }); } catch (e) { return siteAlert(e.message); }
  const name = card.querySelector('.name').textContent;
  if (r.state === 'shown') {
    const list = (r.contacts && r.contacts.length) ? r.contacts : [{ type: r.contact_type, value: r.contact_value }];
    slot.innerHTML = list.map(c => `${esc(typeLabel(c.type))}：<span class="contact">${esc(c.value)}</span>`).join('<br>') + ` <small class="muted">今天还能看 ${r.left} 次</small>`;
    card.querySelector('.foot').insertAdjacentHTML('beforeend',
      '<div class="warn">警惕任何以「代购激素」「手术中介」「先转账」为由的索要钱财行为，一律举报。</div>');
  } else if (r.state === 'need_request') {
    dialog(`<h3>向 ${esc(name)} 发申请</h3>
      <p class="muted">对方同意后，你们能互相看到联系方式。</p>
      <label>说一句话（可不填）</label><textarea id="msg" maxlength="140" placeholder="比如：我也在徐汇，周末想找人一起吃饭"></textarea>
      <div class="err" id="e"></div>
      <div class="actions"><button class="btn ghost" data-close>取消</button><button class="btn" id="send">发送</button></div>`, d => {
      d.querySelector('#send').onclick = async () => {
        try {
          await api('/api/contact-requests', { method: 'POST', body: { target_id: id, message: d.querySelector('#msg').value } });
          $dlg.close(); slot.innerHTML = '<span class="muted">已申请，等对方回复</span>';
        } catch (e) { d.querySelector('#e').textContent = e.message; }
      };
    });
  } else {
    const txt = { pending: '已申请，等对方回复', rejected: '对方没有同意', offline: '对方暂时隐藏了联系方式', quota: `今天的 ${r.limit} 次查看用完了，明天再来` }[r.state];
    slot.innerHTML = `<span class="muted">${txt}</span>`;
  }
}

async function doFriend(id, card) {
  const name = card.querySelector('.name') ? card.querySelector('.name').textContent : '';
  askFriendRequest(id, name, () => {
    const b = card.querySelector('[data-act="friend"]');
    if (b) b.outerHTML = '<span class="muted">已申请好友</span>';
  });
}

// 加好友弹窗，留言可选
async function askFriendRequest(id, name, onDone) {
  if (!state.me) { location.hash = '#/login'; return; }
  dialog(`<h3>加 ${esc(name || 'TA')} 为好友</h3>
    <p class="muted">对方同意后，你们就能互相私信。</p>
    <label>说一句话（可不填）</label><textarea id="fmsg" maxlength="140" placeholder="比如：我也在徐汇，想认识一下"></textarea>
    <div class="err" id="fe"></div>
    <div class="actions"><button class="btn ghost" data-close>取消</button><button class="btn" id="fsend">发送申请</button></div>`, d => {
    d.querySelector('#fsend').onclick = async () => {
      const btn = d.querySelector('#fsend');
      btn.disabled = true;
      try {
        await api('/api/friend-requests', { method: 'POST', body: { target_id: id, message: d.querySelector('#fmsg').value } });
        $dlg.close();
        onDone && onDone();
      } catch (e) { d.querySelector('#fe').textContent = e.message; btn.disabled = false; }
    };
  });
}

async function doBlock(id, card) {
  if (!(await confirmBox('拉黑', '拉黑后你们互相看不到对方。', '拉黑'))) return;
  await api('/api/blocks', { method: 'POST', body: { target_id: id } });
  card.remove();
}

function doReport(id) {
  const reasons = { scam: '诈骗 / 要钱', harassment: '骚扰', spam: '广告', other: '其他' };
  dialog(`<h3>举报</h3>
    <label>原因</label><select id="rs">${Object.entries(reasons).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <label>补充说明（可不填）</label><textarea id="dt" maxlength="500"></textarea>
    <div class="err" id="e"></div>
    <div class="actions"><button class="btn ghost" data-close>取消</button><button class="btn" id="go">提交</button></div>`, d => {
    d.querySelector('#go').onclick = async () => {
      try {
        await api('/api/reports', { method: 'POST', body: { target_id: id, reason: d.querySelector('#rs').value, detail: d.querySelector('#dt').value } });
        d.innerHTML = '<h3>收到了</h3><p>我们会尽快处理。</p><div class="actions"><button class="btn" data-close>好</button></div>';
        d.querySelector('[data-close]').onclick = () => $dlg.close();
      } catch (e) { d.querySelector('#e').textContent = e.message; }
    };
  });
}

/* ---------- 登录 ---------- */
const SOCIAL_ICONS = {
  github: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" style="vertical-align:-3px;margin-right:6px"><path d="M12 .5C5.4.5 0 5.9 0 12.5c0 5.3 3.4 9.8 8.2 11.4.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.5-1.4-1.3-1.8-1.3-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-6 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.7-2.8 5.7-5.5 6 .4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 24 12.5C24 5.9 18.6.5 12 .5z"/></svg>',
  google: '<svg viewBox="0 0 24 24" width="18" height="18" style="vertical-align:-3px;margin-right:6px"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29A11.94 11.94 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" style="vertical-align:-2px;margin-right:6px"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>',
};

const SOCIAL_LABELS = [['github', 'GitHub'], ['google', 'Google'], ['x', 'X']];

// 第三方登录按钮：SOCIAL_HIDDEN 里点名的平台连灰按钮都不画（后端也已拒绝），
// 其余没配凭据的照旧画成灰色禁用。
function socialButtons(cfg) {
  const soc = (cfg && cfg.social) || {};
  const hidden = (cfg && cfg.socialHidden) || [];
  return SOCIAL_LABELS
    .filter(([k]) => !hidden.includes(k))
    .map(([k, label]) => {
      const on = !!soc[k];
      return `<button type="button" class="btn" data-social="${k}" style="flex:1;padding:10px 6px"${on ? '' : ' disabled title="还没配置应用凭据"'}>${SOCIAL_ICONS[k]}${label}</button>`;
    }).join('');
}

const LOGIN_ERRORS = {
  expired: '登录超时了，请重新点一次登录按钮。',
  closed: '本站暂时关闭注册，老用户可以照常登录。',
  invite: '注册需要有效的邀请码，回登录页填好再来，或者向站内朋友要一个。',
  email: '跨岛账号没有返回邮箱，没法在本站建档。',
  banned: '这个账号已被封禁。',
  deleted: '这个账号已删除。',
  token: '和跨岛账号服务器握手失败，稍后再试。',
  discovery: '跨岛账号服务器暂时连不上，稍后再试。',
  userinfo: '读取跨岛账号资料失败，稍后再试。',
  social: '第三方登录失败了，稍后再试。',
  social_denied: '你取消了第三方授权。',
  social_off: '这个登录方式已经关闭。',
  social_token: '和第三方平台握手失败，稍后再试。',
  social_profile: '读取第三方账号资料失败，稍后再试。',
  handle: '第一次用跨岛账号注册，用户名是必填的：去注册页填好用户名，再点一次跨岛注册。',
  handle_taken: '这个用户名已经有人用了，换一个再登一次。',
};
function viewLogin(qs) { viewAuth(qs, 'login'); }
function viewRegister(qs) { viewAuth(qs, 'register'); }

// 登录/注册共用表单，mode 决定问哪些字段
function viewAuth(qs, mode) {
  const isReg = mode === 'register';
  if (state.me) { location.hash = '#/'; return; }
  const cfg = state.cfg || {};
  const closed = cfg.registrationOpen === false;
  const needInvite = cfg.inviteRequired !== false;
  const preEmail = (qs && qs.get('email')) || '';
  const gateMix = `自选 ${cfg.gateOptional ?? 5} + 必答 ${cfg.gateRequired ?? 0}` + (cfg.gateFixedCount ? ` + 必定出现 ${cfg.gateFixedCount}` : '');
  const lerr = state.loginError ? (LOGIN_ERRORS[state.loginError] || '登录失败，请重试。') : '';
  state.loginError = '';
  const socialBtns = socialButtons(cfg);
  const visible = SOCIAL_LABELS.filter(([k]) => !((cfg.socialHidden) || []).includes(k)).map(([, l]) => l).join(' / ');
  const socialBox = !socialBtns ? '' : `<div class="box">
      <p style="margin:0 0 10px"><b>${isReg ? '用第三方账号注册' : '用第三方账号登录'}</b></p>
      <div style="display:flex;gap:8px">${socialBtns}</div>
      ${isReg && needInvite ? `<label style="margin-top:12px">邀请码 <small class="muted">（注册必填）</small></label>
      <input type="text" id="socialinv" placeholder="向站内朋友要一个" autocomplete="off" autocapitalize="characters">` : ''}
      <p class="muted" style="margin-top:8px"><small>${isReg
        ? `${visible} 授权后，再问你一次用户名和邮箱（邮箱可选），然后答准入题。灰色的还没配置应用凭据。`
        : `${visible} 账号登录；第一次用的会自动走注册流程（要用户名和邀请码）。灰色的还没配置应用凭据。`}</small></p>
    </div>`;
  $app.innerHTML = `
    <h1>${isReg ? '注册' : '登录'}</h1>
    ${lerr ? `<p class="notice">${esc(lerr)}</p>` : ''}
    ${closed && !isReg ? `<p class="notice">本站暂时关闭注册，老用户可以照常登录。开放时间留意首页公告。</p>` : ''}
    ${closed && isReg ? `<p class="notice">本站暂时关闭注册，老用户可以照常登录。<a href="#/login">去登录</a>，或者留意首页公告等重新开放。</p>` : ''}
    ${cfg.keycloak && !isReg ? `<div class="box">
      <button class="btn" id="kc">用跨岛账号登录</button>
      <p class="muted" style="margin-top:8px"><small>跨岛账号是项目组统一账号，登录会跳过邮箱验证码。第一次用请先去<a href="#/register">注册页</a>填用户名。</small></p>
    </div>` : ''}
    ${cfg.keycloak && isReg ? `<div class="box">
      <button class="btn" id="kc">用跨岛账号注册</button>
      <label style="margin-top:12px">用户名 <small class="muted">（必填，设定后不可更改）</small></label>
      <input type="text" id="kchandle" placeholder="例如 yuki，英文字母开头" autocomplete="off" maxlength="20">
      ${needInvite ? `<label style="margin-top:12px">邀请码 <small class="muted">（注册必填）</small></label>
      <input type="text" id="kcinv" placeholder="向站内朋友要一个" autocomplete="off">` : ''}
      <p class="muted" style="margin-top:8px"><small>跨岛账号是项目组统一账号，注册会跳过邮箱验证码；第一次用也要答准入题。</small></p>
    </div>` : ''}
    ${closed && isReg ? '' : socialBox}
    ${closed && isReg ? '' : `<p class="muted" style="text-align:center">—— 或者用邮箱 ——</p>
    ${isReg ? `<p class="muted">只用邮箱，不要手机号。没注册过的邮箱就是新账号：设一个用户名（设定后不可更改）${needInvite ? '，还需要邀请码（可以先问问站内认识的人）' : ''}，验证完再答 ${cfg.gateTotal || 5} 道题（${gateMix}），及格 ${cfg.gatePassScore || 4} 分才能填资料。</p>`
      : `<p class="muted">只用邮箱，不要手机号。这里只给注册过的邮箱登录；新邮箱请先去<a href="#/register">注册</a>。</p>`}
    <p class="muted" style="margin-top:-6px"><small>只想先试试流程？<a href="/sim.html">做一遍模拟答题（不注册账号） →</a></small></p>
    <form class="box" id="f1">
      <label>邮箱</label><input type="email" id="email" required autocomplete="email" value="${esc(preEmail)}">
      <div id="ts" style="margin-top:12px"></div>
      ${isReg ? `<div class="check"><input type="checkbox" id="consent" required><span>我已读过<a href="/rules.html" target="_blank">站规</a>和<a href="/privacy.html" target="_blank">隐私政策</a></span></div>` : ''}
      <button class="btn" id="b1">发验证码</button>
      <div class="err" id="e1"></div>
    </form>
    <form class="box" id="f2" hidden>
      <label>邮箱里的 6 位数字</label><input type="text" id="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
      ${isReg ? `<label>用户名 <small class="muted">（必填，设定后不可更改）</small></label>
      <input type="text" id="handle" maxlength="20" placeholder="例如 yuki，英文字母开头" autocomplete="off">
      ${needInvite ? `<label>邀请码 <small class="muted">（必填）</small></label>
      <input type="text" id="invite" placeholder="向站内朋友要一个" autocomplete="off" autocapitalize="characters">` : ''}`
      : `<label id="totplab" hidden>二次验证码 <small class="muted">（验证器 App 里的 6 位数字）</small></label>
      <input type="text" id="totp" inputmode="numeric" maxlength="6" autocomplete="one-time-code" hidden>
      <div class="check"><input type="checkbox" id="trust" checked><span>这台设备 30 天内不用再输验证码</span></div>`}
      <button class="btn">${isReg ? '完成注册' : '登录'}</button>
      <button type="button" class="linkbtn" id="back" style="margin-left:10px">换个邮箱</button>
      <p class="muted"><small>没收到的话看看垃圾邮件箱，QQ 邮箱和 163 有时会把它拦进去。</small></p>
      <div class="err" id="e2"></div>
    </form>`}
    <p class="muted" style="text-align:center">${isReg
      ? `已经有账号了？<a href="#/login">去登录 →</a>`
      : `还没有账号？<a href="#/register">去注册 →</a>`}</p>
    <div class="notice calm" id="devbox" hidden></div>`;
  let tsToken = '';
  const mountTs = () => {
    if (!state.cfg.turnstileSiteKey) return;
    if (!document.getElementById('ts')) return;
    if (!window.turnstile) return setTimeout(mountTs, 300);
    turnstile.render('#ts', { sitekey: state.cfg.turnstileSiteKey, callback: t => tsToken = t });
  };
  mountTs();

  const kc = $app.querySelector('#kc');
  if (kc) kc.onclick = () => {
    const inv = $app.querySelector('#kcinv');
    const h = $app.querySelector('#kchandle');
    const q = new URLSearchParams();
    if (isReg && h && h.value.trim()) q.set('handle', h.value.trim());
    if (inv && inv.value.trim()) q.set('invite', inv.value.trim());
    location.href = '/api/auth/keycloak/start' + (q.toString() ? '?' + q : '');
  };
  $app.querySelectorAll('[data-social]').forEach(b => {
    b.onclick = () => {
      const inv = $app.querySelector('#socialinv');
      const q = inv && inv.value.trim() ? '?invite=' + encodeURIComponent(inv.value.trim()) : '';
      location.href = '/api/auth/' + b.dataset.social + '/start' + q;
    };
  });

  const f1 = $app.querySelector('#f1'), f2 = $app.querySelector('#f2');
  // 走错页时带着邮箱跳转，省得重输
  const jumpLink = (hash, email) =>
    `<a class="btn" style="margin-top:10px" href="${hash}?email=${encodeURIComponent(email)}">${hash === '#/register' ? '去注册 →' : '去登录 →'}</a>`;

  if (f1) f1.onsubmit = async e => {
    e.preventDefault();
    const b = f1.querySelector('#b1'); b.disabled = true;
    try {
      const r = await api('/api/auth/request-code', { method: 'POST', body: { email: f1.email.value, turnstile: tsToken, mode } });
      f1.hidden = true; f2.hidden = false; f2.code.focus();
      if (r && r.devCode) {
        const box = $app.querySelector('#devbox');
        box.hidden = false;
        box.innerHTML = `本地测试模式，不会真发邮件。这次的验证码是 <b>${esc(r.devCode)}</b>，已经填好了。`;
        f2.code.value = r.devCode;
      }
    } catch (err) {
      const e1 = f1.querySelector('#e1');
      const code = err.data && err.data.code;
      e1.innerHTML = esc(err.message) + (code === 'not_registered' ? jumpLink('#/register', f1.email.value.trim())
        : code === 'already_registered' ? jumpLink('#/login', f1.email.value.trim()) : '');
      if (window.turnstile && state.cfg.turnstileSiteKey) turnstile.reset('#ts');
    } finally { b.disabled = false; }
  };
  if (f2) {
    f2.querySelector('#back').onclick = () => { f2.hidden = true; f1.hidden = false; };
    f2.onsubmit = async e => {
      e.preventDefault();
      const inv = f2.querySelector('#invite');
      const hEl = f2.querySelector('#handle');
      const totpEl = f2.querySelector('#totp');
      const trustEl = f2.querySelector('#trust');
      const handle = hEl ? hEl.value.trim() : '';
      if (isReg && !handle) {
        f2.querySelector('#e2').textContent = '第一次注册得先设一个用户名';
        hEl.focus();
        return;
      }
      if (handle && !/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(handle)) {
        f2.querySelector('#e2').textContent = '用户名要以英文字母开头，3–20 位，只能用字母、数字、下划线';
        return;
      }
      try {
        await api('/api/auth/verify-code', {
          method: 'POST',
          body: {
            email: f1.email.value,
            code: f2.code.value,
            trust: trustEl ? trustEl.checked : true,
            invite: inv ? inv.value.trim() : '',
            handle,
            totp: totpEl ? totpEl.value.trim() : '',
            mode,
          },
        });
        await loadMe();
        // 换账号后不继承上一个账号的准入令牌
        state.gateToken = '';
        state.gateTheme = '';
        try { sessionStorage.removeItem('gateToken'); sessionStorage.removeItem('gateTheme'); } catch {}
        // 新用户先答题再填资料；已通过的不再拦
        location.hash = state.me && !state.me.nickname && !state.me.gatePassed ? '#/gate'
          : state.me && !state.me.consented ? '#/me/edit' : '#/';
      } catch (err) {
        const e2 = f2.querySelector('#e2');
        e2.innerHTML = esc(err.message) + (err.data && err.data.code === 'already_registered'
          ? jumpLink('#/login', f1.email.value.trim()) : '');
        if (err.data?.needTotp) {
          const lab = $app.querySelector('#totplab');
          if (lab) lab.hidden = false;
          if (totpEl) { totpEl.hidden = false; totpEl.focus(); }
        }
        if (inv && /邀请码/.test(err.message)) inv.focus();
        if (hEl && /用户名/.test(err.message)) hEl.focus();
      }
    };
  }
}

/* ---------- 第三方注册：授权后补邮箱再建档 ---------- */
async function viewSignup() {
  const readTicket = () => { try { return sessionStorage.getItem('socialSignupTicket') || ''; } catch { return ''; } };
  const clearTicket = () => { try { sessionStorage.removeItem('socialSignupTicket'); } catch {} };
  const ticket = readTicket();
  if (!ticket) { location.hash = '#/login'; return; }
  if (state.me) { location.hash = '#/'; return; }
  let d;
  try { d = await api('/api/auth/social/signup-info?ticket=' + encodeURIComponent(ticket)); }
  catch (e) {
    clearTicket();
    $app.innerHTML = `<h1>继续注册</h1><p class="notice">${esc(e.message)}</p><p><a class="btn" href="#/login">回登录页</a></p>`;
    return;
  }
  const label = d.label || '第三方账号';
  const needInvite = !!d.inviteRequired;
  $app.innerHTML = `
    <h1>继续注册</h1>
    <p class="muted">已通过 ${esc(label)} 授权${d.name ? `（${esc(d.name)}）` : ''}。留个邮箱方便以后找回账号，没有也可以先跳过。</p>
    <div class="box">
      <label>用户名 <small class="muted">（必填，设定后不可更改）</small></label>
      <input type="text" id="suhandle" maxlength="20" placeholder="例如 yuki，英文字母开头" autocomplete="off">
      <p class="muted" style="margin:4px 0 12px"><small>用户名就是主页短地址 /#/用户名，也是别人 @ 你时用的名字；注册后不能改。英文字母开头，3–20 位，字母、数字、下划线，区分大小写。</small></p>
      ${needInvite ? `<label>邀请码 <small class="muted">（第一次注册必填）</small></label>
      <input type="text" id="suinv" value="${esc(d.invite || '')}" placeholder="向站内朋友要一个" autocomplete="off" autocapitalize="characters">
      <div style="height:12px"></div>` : ''}
      <label>邮箱 <small class="muted">（可选）</small></label>
      <input type="email" id="suemail" value="${esc(d.email || '')}" placeholder="填一个能收信的邮箱" autocomplete="email">
      <div id="suts" style="margin-top:12px"></div>
      <button type="button" class="btn ghost" id="sucode" style="margin-top:10px">发验证码</button>
      <label>邮箱里的 6 位数字</label>
      <input type="text" id="sucodeval" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
      <p class="muted"><small>${d.emailVerified
        ? '这个邮箱是平台已验证的，直接点「完成注册」就行；换成别的邮箱要重新收一次验证码。'
        : `填了邮箱要收一次验证码；没有邮箱就点「没有邮箱，先跳过」，只是以后只能用 ${esc(label)} 登录，没法用邮箱找回。`}</small></p>
      <div class="err" id="sue"></div>
      <button class="btn" id="suok">完成注册</button>
      <button type="button" class="linkbtn" id="suskip" style="margin-left:10px">没有邮箱，先跳过</button>
    </div>`;
  let tsToken = '';
  const mountTs = () => {
    if (!state.cfg.turnstileSiteKey || !document.getElementById('suts')) return;
    if (!window.turnstile) return setTimeout(mountTs, 300);
    turnstile.render('#suts', { sitekey: state.cfg.turnstileSiteKey, callback: t => tsToken = t });
  };
  mountTs();
  const emailEl = $app.querySelector('#suemail');
  const errEl = $app.querySelector('#sue');
  const btnOk = $app.querySelector('#suok');
  const sendBtn = $app.querySelector('#sucode');
  sendBtn.onclick = async () => {
    const em = emailEl.value.trim();
    if (!em) { errEl.textContent = '先填邮箱'; emailEl.focus(); return; }
    sendBtn.disabled = true;
    try {
      const r = await api('/api/auth/request-code', { method: 'POST', body: { email: em, turnstile: tsToken } });
      errEl.textContent = r && r.devCode ? '本地测试模式：验证码已填好。' : '验证码已发出，检查邮箱（含垃圾箱）。';
      if (r && r.devCode) $app.querySelector('#sucodeval').value = r.devCode;
      if (window.turnstile && state.cfg.turnstileSiteKey) turnstile.reset('#suts');
    } catch (e) {
      errEl.textContent = e.message;
      if (window.turnstile && state.cfg.turnstileSiteKey) turnstile.reset('#suts');
    } finally { sendBtn.disabled = false; }
  };
  const submit = async (skipEmail) => {
    const handleEl = $app.querySelector('#suhandle');
    const handle = handleEl ? handleEl.value.trim() : '';
    if (!/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(handle)) {
      errEl.textContent = '用户名是必填项：英文字母开头，3–20 位，只能用字母、数字、下划线';
      handleEl && handleEl.focus();
      return;
    }
    btnOk.disabled = true;
    const invEl = $app.querySelector('#suinv');
    const body = { ticket, handle, email: skipEmail ? '' : emailEl.value.trim(), invite: invEl ? invEl.value.trim() : '' };
    const codeEl = $app.querySelector('#sucodeval');
    if (!skipEmail && codeEl) body.code = codeEl.value.trim();
    try {
      await api('/api/auth/social/signup', { method: 'POST', body });
      clearTicket();
      state.gateToken = '';
      state.gateTheme = '';
      try { sessionStorage.removeItem('gateToken'); sessionStorage.removeItem('gateTheme'); } catch {}
      await loadMe();
      location.hash = state.me && !state.me.nickname && !state.me.gatePassed ? '#/gate'
        : state.me && !state.me.consented ? '#/me/edit' : '#/';
    } catch (e) {
      errEl.textContent = e.message;
      if (invEl && /邀请码/.test(e.message)) invEl.focus();
      btnOk.disabled = false;
    }
  };
  btnOk.onclick = () => submit(false);
  $app.querySelector('#suskip').onclick = async () => {
    if (!await confirmBox('跳过邮箱', `以后这个账号只能用 ${label} 登录，没法用邮箱找回。确定跳过吗？`, '跳过')) return;
    await submit(true);
  };
}

/* ---------- 注册准入测试：先选方向，再逐题作答 ---------- */
const GATE_THEME_LABEL = { med: '医疗向', slang: '圈内黑话', medguide: '用药指南', anime: '文化作品' };
const GATE_THEME_HINT = { med: '雌激素 · 抗雄 · 检查 · 风险 · 就医', slang: '黑话 · 名词 · 观念', medguide: '药名 · 剂量 · 服用与监测', anime: '跨儿角色 · 作品 · 认同与梗' };

const gateSelected = () => new Set(String(state.gateTheme || '').split(',').filter(Boolean));

// 选方向：全选或挑几类，再按方向抽题
function gateThemePick() {
  const T = state.cfg.gateThemes || GATE_THEME_LABEL;
  const total = state.cfg.gateTotal || 5;
  const need = state.cfg.gatePassScore || 4;
  const fixed = state.cfg.gateFixedCount || 0;
  const mix = `自选 ${state.cfg.gateOptional || 0} + 必答 ${state.cfg.gateRequired || 0}` + (fixed ? ` + 必定出现 ${fixed}` : '');
  $app.innerHTML = `
    <h1>入站前，先答 ${total} 道题</h1>
    <p class="muted">先选想考的方向：可以全选，也可以只挑一两类，或者只选一个。卷子组成：${mix}；及格 ${need} 分。做完一起判，不会的可以点「不知道」。</p>
    <div class="theme-pick">
      ${Object.entries(T).map(([k, label]) => `<button type="button" class="theme-card" data-theme="${esc(k)}" aria-pressed="false"><b>${esc(label)}</b><small>${GATE_THEME_HINT[k] || ''}</small></button>`).join('')}
    </div>
    <p class="mini">已选 <b id="gcount">0</b> 个方向　<button type="button" class="btn ghost small" id="gall">全选</button> <button type="button" class="btn ghost small" id="gnone">清空</button></p>
    <p><button type="button" class="btn" id="gstart" disabled>开始答题</button></p>
    <p class="mini">题目主要出自 <a href="https://mtf.wiki/zh-cn/docs/" target="_blank" rel="noopener">MtF.wiki</a> 与公开作品资料；各方向难度一样，只是主题不同。</p>`;
  const start = $app.querySelector('#gstart');
  const sync = () => {
    const set = gateSelected();
    $app.querySelector('#gcount').textContent = set.size;
    start.disabled = set.size === 0;
    $app.querySelectorAll('[data-theme]').forEach(b => {
      const on = set.has(b.dataset.theme);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  };
  sync();
  $app.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => {
    const set = gateSelected();
    const k = b.dataset.theme;
    if (set.has(k)) set.delete(k); else set.add(k);
    state.gateTheme = [...set].join(',');
    sync();
  });
  $app.querySelector('#gall').onclick = () => { state.gateTheme = Object.keys(T).join(','); sync(); };
  $app.querySelector('#gnone').onclick = () => { state.gateTheme = ''; sync(); };
  start.onclick = () => {
    if (!gateSelected().size) return;
    try { sessionStorage.setItem('gateTheme', state.gateTheme); } catch {}
    viewGate();
  };
}

function gateThemeName(k) {
  const T = state.cfg.gateThemes || GATE_THEME_LABEL;
  return String(k || '').split(',').filter(Boolean).map(x => T[x] || GATE_THEME_LABEL[x] || x).join(' + ');
}

async function viewGate() {
  if (!state.me) { location.hash = '#/login'; return; }
  if (state.me.nickname) { location.hash = '#/me/edit'; return; }
  if (state.me.gatePassed) { location.hash = '#/me/edit'; return; }
  if (state.gateToken) { location.hash = '#/me/edit'; return; }
  if (!state.gateTheme) { gateThemePick(); return; }
  let d;
  try { d = await api('/api/quiz/gate?theme=' + encodeURIComponent(state.gateTheme)); }
  catch (e) { $app.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  if (!d.need) { location.hash = '#/me/edit'; return; }

  const qs = d.questions;
  const answers = {};
  let idx = 0;
  const rich = s => (window.renderRich ? window.renderRich(s) : esc(s));

  const hasAnswer = q => {
    const v = answers[q.id];
    if (v === '__unknown__') return true;
    if (q.type === 'multi') return Array.isArray(v) && v.length > 0;
    return String(v ?? '').trim() !== '';
  };

  $app.innerHTML = `
    <h1>入站前，先答 ${d.total} 道题</h1>
    ${d.theme ? `<p class="mini">方向：<b>${esc(gateThemeName(d.theme))}</b>　<button type="button" class="btn ghost small" id="gt-switch">换方向</button></p>` : ''}
    <p class="muted">题目主要出自 <a href="https://mtf.wiki/zh-cn/docs/" target="_blank" rel="noopener">MtF.wiki</a> 与公开作品资料：用药、检查、风险、黑话、二次元角色这些真的会用到的常识（单选、多选、判断、填空都有）。
      及格线 ${d.passScore} 分（满分 ${d.maxScore} 分）。这一组已经抽好了，做完一起判；不会的直接选「不知道」。</p>
    <div class="box quiz" id="gq"><div id="gstep"></div><div class="err" id="ge"></div></div>
    <div id="gresult"></div>`;

  const sw = $app.querySelector('#gt-switch');
  if (sw) sw.onclick = () => {
    state.gateTheme = '';
    try { sessionStorage.removeItem('gateTheme'); } catch {}
    viewGate();
  };

  const stepBox = $app.querySelector('#gstep');
  const errBox = $app.querySelector('#ge');

  const submit = async () => {
    const missing = qs.filter(q => !hasAnswer(q)).length;
    if (missing) { errBox.textContent = `还有 ${missing} 题没答（不会可以点「不知道，跳过」）`; return; }
    stepBox.querySelectorAll('button').forEach(b => b.disabled = true);
    try {
      const r = await api('/api/quiz/gate', { method: 'POST', body: { answers, paper: d.paper } });
      $app.querySelector('#gq').hidden = true;
      const res = $app.querySelector('#gresult');
      res.innerHTML = `
        <div class="callout ${r.passed ? 'good' : 'bad'}">
          <strong>${r.passed
            ? `通过：${r.score} / ${r.maxScore} 分（答对 ${r.correct}/${r.total} 题）`
            : `差一点：${r.score} / ${r.maxScore} 分，及格要 ${r.passScore} 分（答对 ${r.correct}/${r.total} 题）`}</strong>
        </div>
        ${r.items.map((it, i) => `<div class="q ${it.ok ? 'yes' : 'no'}">
          <div class="qh"><span class="qn">${it.ok ? '✓' : '✗'}</span><span class="rich">${rich(it.q)}</span></div>
          <p class="muted">你选了：${esc(it.chosenText)}${it.ok ? '' : `　正确答案：<b>${rich(it.aText)}</b>`}</p>
          <p class="rich why">${rich(it.why)}</p>
          <p class="src"><a href="${esc(it.src[1])}" target="_blank" rel="noopener">来源：${esc(it.src[0])}</a></p>
        </div>`).join('')}
        ${r.passed ? '<p><a class="btn" href="#/me/edit">去填资料</a></p>'
          : '<p><button class="btn" id="again">换一组再试</button></p>'}`;
      if (r.passed) { state.gateToken = r.token; state.me.gatePassed = true; try { sessionStorage.setItem('gateToken', r.token); } catch {} }
      else $app.querySelector('#again').onclick = () => viewGate();
    } catch (err) {
      errBox.textContent = err.message;
      stepBox.querySelectorAll('button').forEach(b => b.disabled = false);
    }
  };

  const optsHtml = (q, sel) => {
    if (q.type === 'fill') return '<input class="fillin" id="fillin" maxlength="120" placeholder="在这里输入答案" autocomplete="off">';
    const multi = q.type === 'multi';
    const set = new Set(multi && Array.isArray(sel) ? sel : []);
    return `<div class="opts">${q.opts.map(o => `<label class="opt">
      <input type="${multi ? 'checkbox' : 'radio'}" name="opt" value="${esc(o)}" ${multi ? (set.has(o) ? 'checked' : '') : (sel === o ? 'checked' : '')}>
      <span class="rich">${rich(o)}</span></label>`).join('')}</div>`;
  };

  const render = () => {
    const q = qs[idx];
    const sel = answers[q.id];
    const last = idx === qs.length - 1;
    stepBox.innerHTML = `
      <div class="quizbar">
        <span>第 <b>${idx + 1}</b> / ${qs.length} 题</span>
        <span class="dots">${qs.map((_, i) => `<i class="${i < idx ? 'done' : i === idx ? 'cur' : ''}"></i>`).join('')}</span>
      </div>
      <div class="q">
        <div class="qh"><span class="qn">${idx + 1}</span><span class="rich">${rich(q.q)}</span><span class="qmeta">${q.kind === 'fixed' ? '必定出现 · ' : q.kind === 'required' ? '必答 · ' : ''}${q.score} 分</span></div>${q.img ? `<img class="qimg" src="${q.img}" alt="题目配图" loading="lazy">` : ''}
        ${optsHtml(q, sel)}
        ${q.type === 'multi' ? '<p class="mini">多选：勾选所有正确项，再点下一题</p>' : q.type === 'fill' ? '<p class="mini">填空：判分时忽略空格、全半角和标点</p>' : ''}
      </div>
      <div class="gbtns">
        ${idx > 0 ? '<button type="button" class="btn ghost" id="prev">上一题</button>' : ''}
        <button type="button" class="btn ghost" id="dunno">不知道，跳过</button>
        <button type="button" class="btn" id="next" ${hasAnswer(q) ? '' : 'disabled'}>${last ? '提交' : '下一题'}</button>
      </div>`;

    const next = stepBox.querySelector('#next');
    stepBox.querySelectorAll('input[name=opt]').forEach(el => el.onchange = () => {
      if (q.type === 'multi') {
        const chosen = [...stepBox.querySelectorAll('input[name=opt]:checked')].map(i => i.value);
        if (chosen.length) answers[q.id] = chosen; else delete answers[q.id];
      } else answers[q.id] = el.value;
      next.disabled = !hasAnswer(q);
    });
    const fi = stepBox.querySelector('#fillin');
    if (fi) {
      if (answers[q.id] && answers[q.id] !== '__unknown__') fi.value = answers[q.id];
      fi.oninput = () => {
        if (fi.value.trim()) answers[q.id] = fi.value; else delete answers[q.id];
        next.disabled = !hasAnswer(q);
      };
      fi.focus();
      fi.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (!next.disabled) next.click(); } };
    }
    const prev = stepBox.querySelector('#prev');
    if (prev) prev.onclick = () => { idx--; render(); };
    stepBox.querySelector('#dunno').onclick = () => {
      answers[q.id] = '__unknown__';
      errBox.textContent = '';
      if (last) submit(); else { idx++; render(); }
    };
    next.onclick = () => {
      if (!hasAnswer(q)) return;
      errBox.textContent = '';
      if (last) submit(); else { idx++; render(); }
    };
  };

  render();
}

/* ---------- 题库练习 ---------- */
async function viewQuiz() {
  if (!state.me) { location.hash = '#/login'; return; }
  if (!state.me.admin) { $app.innerHTML = '<p class="err">页面不存在。</p>'; return; }
  if (!state.quiz) state.quiz = await api('/api/quiz/questions');
  const d = state.quiz;
  state.quizDone = state.quizDone || { ok: 0, total: 0 };
  const rich = s => (window.renderRich ? window.renderRich(s) : esc(s));
  const chips = Object.entries(d.cats).map(([k, v]) =>
    `<button class="chip" data-cat="${esc(k)}">${esc(v)} <small>${d.counts[k]}</small></button>`).join('');

  const card = q => {
    const opts = q.type === 'sub'
      ? `<div class="fillrow"><textarea class="subin" rows="3" placeholder="写下你的答案（不判对错，提交后对照参考答案）"></textarea></div>
         <button type="button" class="btn small subgo" style="margin-top:8px">提交</button>`
      : q.type === 'fill'
      ? `<div class="fillrow"><input class="fillin" maxlength="120" placeholder="输入答案" autocomplete="off"><button type="button" class="btn small fillgo">判对错</button></div>`
      : `<div class="opts">${q.opts.map(o => q.type === 'multi'
          ? `<label class="opt" data-text="${esc(o)}"><input type="checkbox" value="${esc(o)}"><span class="rich">${rich(o)}</span></label>`
          : `<button type="button" class="opt" data-text="${esc(o)}"><span class="rich">${rich(o)}</span></button>`).join('')}</div>
         ${q.type === 'multi' ? '<button type="button" class="btn small multigo" style="margin-top:8px">判对错</button>' : ''}`;
    return `<div class="q" data-id="${esc(q.id)}" data-cat="${esc(q.cat)}" data-type="${q.type}">
      <div class="qh"><span class="qn">${esc(d.cats[q.cat])}</span><span class="rich">${rich(q.q)}</span></div>${q.img ? `<img class="qimg" src="${q.img}" alt="题目配图" loading="lazy">` : ''}
      ${opts}
      <button type="button" class="btn ghost dunno" style="margin-top:8px">不知道</button>
      <div class="why"></div>
    </div>`;
  };

  $app.innerHTML = `
    <h1>题库</h1>
    <p class="muted">${d.total} 题，全部来自 MtF.wiki。点选项当场判对错并给解析（多选勾完点「判对错」，填空写完点「判对错」）。
      本组已答 <b id="qdone">${state.quizDone.total}</b> 题，答对 <b id="qok">${state.quizDone.ok}</b> 题。</p>
    <div class="chips" id="qcats"><button class="chip on" data-cat="">全部 <small>${d.total}</small></button>${chips}</div>
    <div id="qlist">${d.questions.map(card).join('')}</div>`;

  const showCat = cat => {
    $app.querySelectorAll('#qcats .chip').forEach(c => c.classList.toggle('on', c.dataset.cat === cat));
    $app.querySelectorAll('#qlist .q').forEach(q => { q.hidden = cat && q.dataset.cat !== cat; });
  };
  $app.querySelectorAll('#qcats .chip').forEach(c => c.onclick = () => showCat(c.dataset.cat));

  $app.querySelectorAll('#qlist .q').forEach(qEl => {
    const type = qEl.dataset.type;
    const answer = async (choice, btn) => {
      if (qEl.dataset.done) return;
      if (btn) btn.disabled = true;
      let r;
      try { r = await api('/api/quiz/answer', { method: 'POST', body: { id: qEl.dataset.id, choice } }); }
      catch (e) { if (btn) btn.disabled = false; return; }
      qEl.dataset.done = '1';
      const correct = new Set(r.aTexts || [r.aText]);
      qEl.querySelectorAll('.opt').forEach(o => {
        o.classList.add('locked');
        if (correct.has(o.dataset.text)) o.classList.add('correct');
        else if (type !== 'multi' && o.dataset.text === choice) o.classList.add('wrong');
        const inp = o.querySelector('input');
        if (inp) { inp.disabled = true; if (inp.checked && !correct.has(o.dataset.text)) o.classList.add('wrong'); }
      });
      const dunno = qEl.querySelector('.dunno');
      if (dunno) dunno.disabled = true;
      const fill = qEl.querySelector('.fillin');
      if (fill) { fill.disabled = true; const go = qEl.querySelector('.fillgo'); if (go) go.disabled = true; }
      const verdict = r.subjective ? '<b class="ok">已提交</b>'
        : r.ok ? '<b class="ok">对了</b>'
        : r.unknown ? `<b>没选，正确答案：${rich(r.aText)}</b>`
        : `<b>错了，正确答案：${rich(r.aText)}</b>`;
      qEl.querySelector('.why').innerHTML =
        `${verdict}<div class="rich">${rich(r.why)}</div>` +
        (r.src[1] ? `<div class="src"><a href="${esc(r.src[1])}" target="_blank" rel="noopener">来源：${esc(r.src[0])}</a></div>` : '');
      state.quizDone.total++; if (r.ok) state.quizDone.ok++;
      $app.querySelector('#qdone').textContent = state.quizDone.total;
      $app.querySelector('#qok').textContent = state.quizDone.ok;
    };

    if (type === 'sub') {
      const input = qEl.querySelector('.subin'), go = qEl.querySelector('.subgo');
      go.onclick = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } answer(v, go); };
    } else if (type === 'fill') {
      const input = qEl.querySelector('.fillin'), go = qEl.querySelector('.fillgo');
      go.onclick = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } answer(v, go); };
      input.onkeydown = e => { if (e.key === 'Enter') go.click(); };
    } else if (type === 'multi') {
      const go = qEl.querySelector('.multigo');
      go.onclick = () => {
        const chosen = [...qEl.querySelectorAll('.opt input:checked')].map(i => i.value);
        if (!chosen.length) return;
        answer(chosen, go);
      };
    } else {
      qEl.querySelectorAll('.opt').forEach(btn => btn.onclick = () => answer(btn.dataset.text, btn));
    }
    qEl.querySelector('.dunno').onclick = () => answer('__unknown__', qEl.querySelector('.dunno'));
  });
}

/* ---------- 我的资料 ---------- */
/* ---------- 个人主页 ---------- */
/* ---------- 可视化主页（GrapesJS）公共件 ---------- */
let _homeFrameUid = 0;
function homeSiteFrame(html, css) {
  const id = 'homeb' + (++_homeFrameUid);
  const fn = '__hh' + id;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<link rel="stylesheet" href="/gjs-base.css"><style>${String(css || '')}</style></head><body>`
    + String(html || '')
    + `<script>function ${fn}(){try{parent.postMessage({__home:1,id:${JSON.stringify(id)},h:document.documentElement.scrollHeight},'*')}catch(e){}}`
    + `if(window.ResizeObserver)new ResizeObserver(${fn}).observe(document.documentElement);window.addEventListener('load',${fn});${fn}();<\/script>`
    + `</body></html>`;
  return `<iframe class="home-site-frame" id="${id}" data-home="1" sandbox="allow-scripts allow-popups allow-forms" loading="lazy" srcdoc="${esc(doc)}"></iframe>`;
}

async function uploadHomeImage(file) {
  const data = await compressUpload(file, 1600);
  const r = await api('/api/me/home/img', { method: 'POST', body: { type: 'image/jpeg', data } });
  return r.url;
}

let _gjsAssetsPromise = null;
function loadGjsAssets() {
  if (window.grapesjs) return Promise.resolve();
  if (_gjsAssetsPromise) return _gjsAssetsPromise;
  _gjsAssetsPromise = (async () => {
    await new Promise((res, rej) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = '/vendor/grapesjs/grapes.min.css'; l.dataset.gjs = '1';
      l.onload = res; l.onerror = () => rej(new Error('GrapesJS 样式加载失败'));
      document.head.appendChild(l);
    });
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = '/vendor/grapesjs/grapes.min.js';
      s.onload = res; s.onerror = () => rej(new Error('GrapesJS 脚本加载失败'));
      document.head.appendChild(s);
    });
  })();
  return _gjsAssetsPromise;
}

async function viewUserHome(id) {
  let d;
  try { d = await api('/api/u/' + id + '/home'); } catch (e) { $app.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; return; }
  const u = d.user, h = d.home, owner = !!d.owner, p = d.profile || {};
  // 自己的主页归一到 #/me，旧 #/u/<id> 换成 #/Number/<uid>
  const hashNow = location.hash || '';
  if (state.me && u.id === state.me.id) {
    if (hashNow !== '#/me') { try { history.replaceState(null, '', '#/me'); } catch {} }
  } else if (hashNow === '#/u/' + id && u.uid) {
    try { history.replaceState(null, '', '#/Number/' + u.uid); } catch {}
  }
  if (!state.genders || !Object.keys(state.genders).length) { try { state.genders = (await api('/api/profiles?page=1')).genders || {}; } catch {} }
  let note = '';
  if (owner && h && (h.status === 'rejected' || h.status === 'hidden')) note = '<p class="notice">这一版已被管理员下架，改完再点「保存并发布」。原因见编辑页。</p>';

  // 本人看原始值，别人只看公开值
  const gLabel = owner ? (p.gender_label || '') : (p.gender || '');
  const hrt = owner ? p.hrt_start_raw : p.hrt_start;
  const birthday = owner ? p.birthday_raw : p.birthday;
  const twitter = owner ? p.twitter_raw : p.twitter;
  const region = owner ? p.region_raw : p.region;
  const district = owner ? p.district_raw : p.district;
  const hiddenTag = vis => (owner && vis === 'hidden' ? ' <span class="mini">（仅自己可见）</span>' : '');
  const tags = [...(p.intents || []).map(t => `<span class="tag">${esc(t)}</span>`)];
  const canContact = state.me && !owner && p.contact_type && p.contact_visibility;
  const contactBtn = canContact
    ? `<button class="btn ghost small" id="revealbtn">${p.contact_visibility === 'public' ? '看' + esc(typeLabel(p.contact_type, '联系方式')) : '申请看' + esc(typeLabel(p.contact_type, '联系方式'))}</button>`
    : '';
  const isFriend = p.rel === 'friend';
  const dmBtn = state.me && !owner && isFriend ? '<button class="btn ghost small" id="dmbtn">私信</button>' : '';
  const friendBtn = state.me && !owner
    ? (isFriend ? '<span class="mini">已是好友</span>'
      : p.rel === 'outgoing' ? '<button class="btn ghost small" disabled>已申请好友</button>'
      : p.rel === 'incoming' ? '<a class="btn ghost small" href="#/friends">处理好友申请</a>'
      : '<button class="btn ghost small" id="friendbtn">加好友</button>')
    : '';

  const aboutRows = [];
  if (gLabel) aboutRows.push(['性别', `<span class="pill gender">${esc(gLabel)}</span>${hiddenTag(p.gender_vis)}`]);
  if (hrt) aboutRows.push(['HRT 开始时间', `${esc(hrt)}${hiddenTag(p.hrt_vis)}`]);
  if (birthday) aboutRows.push(['出生日期', `${esc(birthday)}${hiddenTag(p.birthday_vis)}`]);
  if (twitter) aboutRows.push(['推特号', `<a href="https://x.com/${encodeURIComponent(twitter)}" target="_blank" rel="noopener nofollow">@${esc(twitter)}</a>${hiddenTag(p.twitter_vis)}`]);
  if (district) aboutRows.push(['区县', `${esc(district)} <span class="mini">（只用于同城匹配，不公开）</span>`]);

  const album = (p.album || []).length
    ? `<section class="pf-card">
        <div class="pf-head"><div class="pf-ico">▧</div><div class="pf-ttl"><b>相册</b><span>${owner ? (p.album_vis === 'public' ? '公开' : '隐藏') : '公开'}</span></div></div>
        <div class="album pub-album">${p.album.map(a => `<a class="alb" href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="相册照片" loading="lazy"></a>`).join('')}</div>
      </section>`
    : '';

  $app.innerHTML = `
    <p><a class="linkbtn" href="#/">← 返回群岛</a></p>
    <div class="pub-hero">
      <div class="pub-avatar">${p.avatar ? `<img src="${esc(p.avatar)}" alt="${esc(u.nickname || '')}的头像">` : '<span>🍥</span>'}</div>
      <div class="pub-info">
        <h1>${esc(u.nickname || '未命名')}${owner ? ' <span class="mini">（我）</span>' : ''}</h1>
        ${u.handle ? `<div class="mini">@${esc(u.handle)}</div>` : ''}
        <div class="mini">${esc(u.city || '')}${region ? ' · ' + esc(region) : ''}${owner ? ' · <a href="#/me/edit">编辑资料</a>' : ''}</div>
        ${state.me && p.uid ? `<div class="mini">UID <b class="uidnum">${esc(p.uid)}</b> <button type="button" class="linkbtn" data-copy="${esc(p.uid)}">复制</button></div>` : ''}
        ${tags.length ? `<div class="pub-tags">${tags.join('')}</div>` : ''}
        ${(owner || state.me) && p.bio ? `<p class="pub-bio">${esc(p.bio)}</p>` : ''}
        <div class="foot">${contactBtn}${friendBtn}${dmBtn}<span class="slot"></span>
          ${owner ? '<a class="btn ghost small" href="#/me/home">编辑我的主页</a>' : ''}</div>
      </div>
    </div>
    ${note}
    ${h && h.html ? `<section class="home-md home-builder">${homeSiteFrame(h.html, h.css)}</section>`
      : h && h.md ? `<section class="home-md">${renderMd(h.md, { overlay: true })}</section>`
      : (owner ? '<div class="empty">你的主页还是空的，<a href="#/me/home">去布置一下</a>。</div>'
               : '<div class="empty">这个人还没布置主页。</div>')}
    ${aboutRows.length ? `<section class="pf-card">
      <div class="pf-head"><div class="pf-ico">🍥</div><div class="pf-ttl"><b>关于我</b><span>资料由本人填写</span></div></div>
      <div class="kv">${aboutRows.map(([k, v]) => `<b>${k}</b><span>${v}</span>`).join('')}</div>
    </section>` : ''}
    ${album}
    ${state.me ? '<section id="user-posts" class="user-posts"></section>' : ''}
    <p class="mini">主页由用户本人编写，保存后直接发布；管理员会定期巡查，违规内容会被下架。脚本、小游戏或外链不完全可信，请不要在页面里输入账号密码等敏感信息。</p>`;

  const rb = $app.querySelector('#revealbtn');
  if (rb) rb.onclick = () => doReveal(id, $app.querySelector('.pub-hero'));
  const db = $app.querySelector('#dmbtn');
  if (db) db.onclick = () => doDM(id);
  const fb2 = $app.querySelector('#friendbtn');
  if (fb2) fb2.onclick = () => askFriendRequest(id, u.nickname, () => viewUserHome(id));
  const cp = $app.querySelector('[data-copy]');
  if (cp) cp.onclick = () => copyText(cp.dataset.copy, cp);
  mountMd();
  if (state.me) loadUserPosts(id, owner);
}

/* ---------- 广场（板块版，X 风格发帖） ---------- */
// 兜底板块；正常以 /api/config 的 postBoards 为准
const FEED_BOARDS_FALLBACK = [
  { key: 'med', name: '医疗' },
  { key: 'friend', name: '交友' },
  { key: 'makeup', name: '化妆' },
  { key: 'cute', name: '今天也很可爱呢' },
  { key: 'game', name: '游戏' },
  { key: 'novel', name: '小说岛', maxChars: 1000, files: true },
  { key: 'ops', name: '网站运营' },
  { key: 'sos', name: '紧急求助', alert: true, private: true },
];
// 附件规则，与服务端 src/posts.js 的 FILE_RULES 对齐
const ATTACH_MAX = 3;
const ATTACH_RULES = { txt: 4 * 1024 * 1024, md: 4 * 1024 * 1024, epub: 10 * 1024 * 1024 };
const fmtSize = n => n >= 1048576 ? (n / 1048576).toFixed(n % 1048576 ? 1 : 0) + 'MB' : (n >= 1024 ? Math.round(n / 1024) + 'KB' : n + 'B');

async function uploadPostFile(file, name) {
  const fd = new FormData();
  fd.append('file', file, name);
  const r = await fetch('/api/posts/files', { method: 'POST', body: fd, credentials: 'same-origin' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `上传失败（${r.status}）`), { status: r.status });
  return data;
}
const feedBoards = () => (state.cfg && Array.isArray(state.cfg.postBoards) && state.cfg.postBoards.length
  ? state.cfg.postBoards : FEED_BOARDS_FALLBACK);
const boardOfHash = h => {
  const m = String(h || '').match(/^#\/feed\/([a-z0-9_-]+)$/);
  return m ? m[1] : '';
};

// 紧急求助热线：号码是 2026 年核过的，改前先核实
const CRISIS_CARD = `
  <section class="crisis-card" id="crisis-card">
    <div class="crisis-title">如果你或身边的人现在很危险</div>
    <p class="crisis-lead">先打一个电话，别等站内回复。本站不是急救机构，能做的只是把这条求助尽快推到管理员面前。</p>
    <div class="crisis-lines">
      <div><b>大陆 24 小时心理援助热线</b><a href="tel:12356">12356</a></div>
      <div><b>北京心理危机研究与干预中心</b><a href="tel:01082951332">010-82951332</a></div>
      <div><b>希望 24 热线</b><a href="tel:4001619995">400-161-9995</a></div>
      <div><b>急救 / 报警</b><a href="tel:120">120</a> · <a href="tel:110">110</a></div>
      <div class="crisis-sub"><b>台湾</b> 1925 安心专线 · <b>香港</b> 2896 0000 撒玛利亚防止自杀会</div>
    </div>
    <p class="crisis-note">发在这里的求助<strong>只有你和管理员能看到</strong>。写清楚你在哪、现在什么情况、身边有没有人；管理员会用站内私信或你留的邮箱联系你。</p>
  </section>`;

function timeAgo(ts) {
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = Math.floor((Date.now() - ms) / 1000);
  if (d < 60) return '刚刚';
  if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
  if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
  const dt = new Date(ms);
  return `${dt.getMonth() + 1}月${dt.getDate()}日`;
}

function postText(s, mentions) {
  const chunk = text => {
    let out = '', last = 0, m;
    const re = /@([\u4e00-\u9fa5A-Za-z0-9_]{1,20})/g;
    while ((m = re.exec(text))) {
      out += esc(text.slice(last, m.index));
      const hit = mentions && mentions[m[1]];
      // @用户名优先走 handle 短链，否则用 /#/Number/<uid>
      const href = hit ? (typeof hit === 'string' ? '#/u/' + hit : (hit.handle ? '#/' + encodeURIComponent(hit.handle) : '#/Number/' + hit.id)) : '';
      out += href ? `<a class="mention" href="${href}">@${esc(m[1])}</a>` : esc(m[0]);
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  };
  return String(s || '').split(/(https?:\/\/[^\s<]+)/g).map(part =>
    /^https?:\/\//.test(part)
      ? `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>`
      : chunk(part)).join('').replace(/\n/g, '<br>');
}

function postCard(p) {
  return `<article class="post" data-id="${p.id}">
    <a class="post-av" href="#/u/${p.author.id}" title="${esc(p.author.nickname)}">
      ${p.author.avatar ? `<img src="${esc(p.author.avatar)}" alt="" loading="lazy">` : `<span>${esc((p.author.nickname || '?').slice(0, 1))}</span>`}
    </a>
    <div class="post-main">
      <div class="post-head">
        <a class="post-name" href="#/u/${p.author.id}">${esc(p.author.nickname)}</a>
        ${p.board && p.boardName ? `<a class="post-board${p.board === 'sos' ? ' sos' : ''}" href="#/feed/${esc(p.board)}" title="进入${esc(p.boardName)}">${esc(p.boardName)}</a>` : ''}
        <span class="post-meta">${esc(p.author.city || '')}${p.author.city ? ' · ' : ''}${timeAgo(p.created_at)}</span>
        ${p.mine ? `<button type="button" class="post-del" data-del="${p.id}">删除</button>` : ''}
      </div>
      <div class="post-body">${postText(p.content, p.mentions)}</div>
      ${p.images && p.images.length ? `<div class="post-imgs n${Math.min(p.images.length, 4)}">${p.images.map(im =>
        `<a href="${esc(im.url)}" target="_blank" rel="noopener"><img src="${esc(im.url)}" alt="配图" loading="lazy"></a>`).join('')}</div>` : ''}
      ${p.files && p.files.length ? `<div class="post-files">${p.files.map(f => {
        const viewable = f.ext === 'txt' || f.ext === 'md';
        return `<div class="file-chip" data-fid="${esc(f.id)}" data-name="${esc(f.name)}" data-ext="${esc(f.ext)}" data-url="${esc(f.url)}" data-own="${p.mine ? 1 : 0}">
          <span class="file-ext ${esc(f.ext)}">${esc(String(f.ext).toUpperCase())}</span>
          ${viewable
            ? `<button type="button" class="file-name file-view" data-view title="在线看（免费）">${esc(f.name)}</button>`
            : `<span class="file-name">${esc(f.name)}</span>`}
          <span class="file-size">${fmtSize(f.size)}</span>
          <a class="file-dl" href="${esc(f.url)}" download title="${p.mine ? '下载（自己的文件免费）' : '下载消耗 1 个 🍥'}">${p.mine ? '下载' : '下载 1🍥'}</a>
        </div>`;
      }).join('')}</div>` : ''}
    </div>
  </article>`;
}

/* ---------- 帖子右键 ---------- */
// 帖子的右键菜单：复制正文 / 看作者 / 进板块 / 删除（自己的）
function bindPostCtx(root, onDeleted) {
  root.querySelectorAll('.post').forEach(card => {
    card.oncontextmenu = e => {
      // 右键点在图片/链接上时别抢：让浏览器自己出「另存为」那套
      if (e.target.closest('a,img,input,textarea,audio,video')) return;
      e.preventDefault();
      const id = card.dataset.id;
      const name = card.querySelector('.post-name')?.textContent?.trim() || '';
      const bodyEl = card.querySelector('.post-body');
      const text = bodyEl?.innerText?.trim() || '';
      const authorHref = card.querySelector('.post-name')?.getAttribute('href') || '';
      const boardHref = card.querySelector('.post-board')?.getAttribute('href') || '';
      const delBtn = card.querySelector('[data-del]');
      const items = [{ head: name || '帖子' }];
      if (text) items.push({ label: '复制正文', onClick: () => copyText(text) });
      if (authorHref) items.push({ label: '看作者主页', onClick: () => { location.hash = authorHref; } });
      if (boardHref) items.push({ label: '进入这个板块', onClick: () => { location.hash = boardHref; } });
      const imgs = [...card.querySelectorAll('.post-imgs a')].map(a => a.getAttribute('href')).filter(Boolean);
      if (imgs.length) {
        items.push('-');
        items.push({ label: `打开第 1 张图（共 ${imgs.length} 张）`, onClick: () => window.open(imgs[0], '_blank', 'noopener') });
        items.push({ label: '复制图片链接', onClick: () => copyText(imgs[0]) });
      }
      if (delBtn) {
        items.push('-');
        items.push({ label: '删除这条帖子', danger: true, onClick: () => delBtn.click() });
      }
      openCtxMenu(e.clientX, e.clientY, items);
    };
    bindLongPress(card, e => card.oncontextmenu(e));
  });
}

function noteCoinsDelta(delta) {
  if (typeof state.coins !== 'number') return;
  state.coins = Math.max(0, state.coins + delta);
  const nb = document.querySelector('nav a.coin-nav b');
  if (nb) nb.textContent = state.coins;
  const el = $app.querySelector('#post-coins');
  if (el) el.textContent = state.coins;
  const cn = $app.querySelector('#coinnum');
  if (cn) cn.textContent = state.coins;
}

async function downloadFile(name, url, own) {
  if (own) { location.href = url; return; }
  if (typeof state.coins === 'number' && state.coins < 1) {
    return siteAlert('鱼板币不够了：下载要 1 个 🍥。在线看是免费的，先去「鱼板币」签到攒一个。');
  }
  if (!(await confirmBox('下载附件', `下载「${name}」要花 1 个 🍥。在线看是免费的，可以先看完再决定。`, '花 1 🍥 下载'))) return;
  noteCoinsDelta(-1);
  location.href = url;
}

async function previewPostFile(chip) {
  const id = chip.dataset.fid, name = chip.dataset.name, ext = chip.dataset.ext;
  const own = chip.dataset.own === '1', url = chip.dataset.url;
  let d;
  try { d = await api('/api/posts/file/' + id + '/preview'); }
  catch (e) { return siteAlert(e.message); }
  const body = d.ext === 'md'
    ? `<div class="preview-md">${renderMd(d.text)}</div>`
    : `<pre class="preview-text">${esc(d.text)}</pre>`;
  dialog(`<h3 class="preview-title">${esc(d.name)}</h3>
    <p class="mini preview-meta">${esc(String(d.ext).toUpperCase())} · ${fmtSize(d.size)}${d.truncated ? ' · 太长，只显示前 20 万字' : ''} · 在线看免费</p>
    <div class="preview-body">${body}</div>
    <div class="actions">
      <button class="btn ghost" data-close>关闭</button>
      <button class="btn" data-dl>${own ? '下载（自己的，免费）' : '下载（1 🍥）'}</button>
    </div>`, dlg => {
    dlg.querySelector('[data-dl]').onclick = () => { $dlg.close(); downloadFile(name, url, own); };
  });
  $dlg.classList.add('preview-dlg');
  $dlg.addEventListener('close', () => $dlg.classList.remove('preview-dlg'), { once: true });
}

function bindFileChips(root) {
  root.querySelectorAll('.file-chip[data-fid]').forEach(chip => {
    const view = chip.querySelector('[data-view]');
    if (view) view.onclick = () => previewPostFile(chip);
    const dl = chip.querySelector('.file-dl');
    if (dl && chip.dataset.own !== '1') {
      dl.onclick = e => { e.preventDefault(); downloadFile(chip.dataset.name, chip.dataset.url, false); };
    }
  });
}

async function deletePostAsk(id, done) {
  if (!(await confirmBox('删除帖子', '删掉这条帖子？图片也会一起删掉。', '删除'))) return;
  try { await api('/api/posts/' + id, { method: 'DELETE' }); done && done(); }
  catch (e) { siteAlert(e.message); }
}

async function loadUserPosts(id, owner) {
  const box = $app.querySelector('#user-posts');
  if (!box) return;
  try {
    const d = await api(`/api/u/${id}/posts?page=1`);
    if (!d.list.length) {
      if (owner) box.innerHTML = '<h2>我的帖子</h2><p class="mini">还没发过帖，<a href="#/feed">去广场发一条</a>。</p>';
      return;
    }
    box.innerHTML = `<h2>${owner ? '我的帖子' : 'TA 的帖子'}</h2>
      <div class="feed small">${d.list.slice(0, 5).map(postCard).join('')}</div>
      ${d.hasMore ? '<p><a class="linkbtn" href="#/feed">去广场看更多</a></p>' : ''}`;
    box.querySelectorAll('[data-del]').forEach(b => b.onclick = () => deletePostAsk(b.dataset.del, () => loadUserPosts(id, owner)));
    bindFileChips(box);
    bindPostCtx(box);
  } catch {}
}

/* ---------- 聊天（QQ 式三栏） ---------- */
let chatTimer = null;
function chatStop() { if (chatTimer) { clearInterval(chatTimer); chatTimer = null; } }
const imStop = chatStop;            // 旧名字留着，别处还在调

const pad2 = n => String(n).padStart(2, '0');
const clockOf = ms => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
// 今天只显示时分，更早带日期
const stampOf = ms => {
  const d = new Date(ms);
  return dayOf(ms) === dayOf(Date.now()) ? clockOf(ms) : `${d.getMonth() + 1}-${pad2(d.getDate())} ${clockOf(ms)}`;
};
const dayLabel = ms => {
  const d = new Date(ms), t = new Date();
  if (dayOf(ms) === dayOf(t.getTime())) return '今天';
  const y = new Date(t.getTime() - 86400e3);
  if (dayOf(ms) === dayOf(y.getTime())) return '昨天';
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
};
const fileSize = n => {
  if (!n) return '';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
};
const EMOJI = ('😀 😄 😅 😂 🙂 😉 😊 😍 😘 😜 🤔 🤨 😴 😢 😭 😤 😡 🥺 😳 😱 🤯 ' +
  '👍 👎 👌 ✌️ 🙏 🤝 💪 🎉 ✨ ❤️ 💔 🔥 💯 🌸 🌙 ⭐ 🍥 🐟 🐳 🍀 🌈 🌊 ☕ 🍰 ' +
  '😺 🐶 🐱 🦊 🌷 🌻 🎀 💐 🫂 🥰 😌 😇 🥳 🤗 😎 🫠 😮‍💨').split(' ').filter(Boolean);

const mentionTokenOf = (id, name) => `@[${id}:${name}]`;

// 解散保留期 / 禁言剩余时间的说法
const graceText = ts => {
  const ms = Number(ts) - Date.now();
  if (!(ms > 0)) return '已到期';
  const h = Math.floor(ms / 3600e3), d = Math.floor(h / 24);
  return d >= 1 ? `${d} 天 ${h % 24} 小时后` : `${Math.max(1, Math.ceil(ms / 60e3 / 60))} 小时后`;
};
const muteLeftText = ts => {
  const ms = Number(ts) - Date.now();
  if (!(ms > 0)) return '已解除';
  const m = Math.ceil(ms / 60e3);
  return m >= 60 ? `还有 ${Math.floor(m / 60)} 小时 ${m % 60} 分钟` : `还有 ${m} 分钟`;
};

// 把正文里的 @[id:名字] 渲染成高亮，并抽出被 @ 的 id
function renderChatText(body, myId) {
  const ids = [];
  let hitMe = false;
  const html = esc(body).replace(/@\[([a-f0-9]{32}):([^\]]{0,40})\]/g, (m, id, name) => {
    if (!ids.includes(id)) ids.push(id);
    if (id === myId) hitMe = true;
    return `<span class="mention">@${esc(name)}</span>`;
  });
  return { html, ids, hitMe };
}

/* ---------- 会话列表项 ---------- */

function chatItem(row) {
  const unread = row.unread || 0;
  const prev = row.last_text || (row.kind === 'group' ? '群聊已创建' : '开始聊天吧');
  const av = row.kind === 'dm'
    ? (row.peer && row.peer.avatar
      ? `<img class="av" src="${esc(row.peer.avatar)}" alt="">`
      : `<span class="av ph">${esc((row.title || '?').slice(0, 1))}</span>`)
    : `<span class="av ph sq">群</span>`;
  return `<div class="chat-item${row.id === state.chatCur ? ' on' : ''}${unread ? ' has-unread' : ''}" data-id="${esc(row.id)}" data-kind="${esc(row.kind)}">
    ${av}
    <div class="chat-meta">
      <div class="chat-top"><b>${esc(row.title || '对话')}</b>
        ${row.muted ? '<span class="muted-dot" title="免打扰">🔕</span>' : ''}
        <span class="chat-time">${row.last_at ? timeAgo(row.last_at) : ''}</span>
      </div>
      <div class="chat-prev">${esc(String(prev).slice(0, 40))}</div>
    </div>
    ${unread ? `<span class="badge">${unread > 99 ? '99+' : unread}</span>` : ''}
  </div>`;
}

function friendItem(f) {
  return `<div class="chat-item" data-peer="${esc(f.id)}" data-conv="${esc(f.conversation_id || '')}" title="点一下开始聊天">
    ${f.avatar ? `<img class="av" src="${esc(f.avatar)}" alt="">` : `<span class="av ph">${esc((f.nickname || '?').slice(0, 1))}</span>`}
    <div class="chat-meta">
      <div class="chat-top"><b>${esc(f.nickname || '好友')}</b>${f.active ? '' : '<span class="muted-dot">离线</span>'}</div>
      <div class="chat-prev">${f.conversation_id ? '聊过 · 点开继续' : '还没聊过'}</div>
    </div>
  </div>`;
}

function groupItem(g) {
  return `<div class="chat-item" data-conv="${esc(g.id)}">
    <span class="av ph sq">群</span>
    <div class="chat-meta">
      <div class="chat-top"><b>${esc(g.title || '未命名群')}</b></div>
      <div class="chat-prev">${g.member_count || 0} 人${g.last_text ? ' · ' + esc(String(g.last_text).slice(0, 24)) : ''}</div>
    </div>
  </div>`;
}

/* ---------- 消息气泡 ---------- */

const BOT_ID = '00000000000000000000000000000000';
const isBot = m => m.from_id === BOT_ID || !!m.bot;

function chatMsgHtml(m, conv, memberMap) {
  const bot = isBot(m);
  const mine = !bot && m.from_id === state.me.id;
  const who = mine ? '我'
    : bot ? (m.bot_nick || conv.bot_nick || '群岛助手')
    : (memberMap.get(m.from_id)?.nickname || memberMap.get(m.from_id)?.nick || '对方');
  const avatar = mine
    ? (state.me.avatar_url ? `<img class="av" src="${esc(state.me.avatar_url)}" alt="">` : `<span class="av ph">${esc((state.me.nickname || '?').slice(0, 1))}</span>`)
    : bot ? '<span class="av ph bot">🤖</span>'
    : (memberMap.get(m.from_id)?.avatar
      ? `<img class="av" src="${esc(memberMap.get(m.from_id).avatar)}" alt="">`
      : `<span class="av ph">${esc(String(who).slice(0, 1))}</span>`);

  if (m.recalled_at) {
    return `<div class="cm${mine ? ' mine' : ''}" data-mid="${esc(m.id)}">
      ${avatar}
      <div class="cm-body"><div class="cm-recall">${mine ? '你' : esc(who)}撤回了一条消息</div></div>
    </div>`;
  }

  const rt = renderChatText(m.body || '', state.me.id);
  let inner;
  if (m.kind === 'image' && m.att) {
    inner = `<a href="${esc(m.att.url)}" target="_blank" rel="noopener"><img class="cm-img" src="${esc(m.att.url)}" alt="${esc(m.att.name)}" loading="lazy"></a>`;
  } else if (m.kind === 'voice' && m.att) {
    inner = `<audio controls preload="metadata" src="${esc(m.att.url)}"></audio>${m.dur_ms ? ` <span class="mini">${Math.round(m.dur_ms / 1000)}″</span>` : ''}`;
  } else if (m.kind === 'file' && m.att) {
    inner = `<a class="cm-file" href="${esc(m.att.url)}" download><span class="fi">📄</span><span><span class="fn">${esc(m.att.name)}</span><br><span class="fs">${fileSize(m.att.size)}</span></span></a>`;
  } else {
    inner = `<div class="cm-text">${rt.html}</div>`;
  }

  let quote = '';
  if (m.reply) {
    const qWho = m.reply.from_id === state.me.id ? '我' : (memberMap.get(m.reply.from_id)?.nickname || '对方');
    const qBody = m.reply.kind === 'text' ? String(m.reply.body || '').slice(0, 40) : `[${m.reply.kind === 'image' ? '图片' : m.reply.kind === 'voice' ? '语音' : '文件'}]`;
    quote = `<div class="cm-quote" data-goto="${esc(m.reply.id)}"><b>${esc(qWho)}：</b>${esc(qBody)}</div>`;
  }

  // 撤回：自己 2 分钟内；群主/管理员对别人的消息也能撤（QQ 群同款）
  // 引用 / 撤回 / 存表情 都不再常显在气泡旁边，改走右键（手机上长按）菜单
  return `<div class="cm${mine ? ' mine' : ''}${bot ? ' bot' : ''}" data-mid="${esc(m.id)}" data-ts="${m.created_at}">
    ${avatar}
    <div class="cm-body">
      ${conv.kind === 'group' && !mine ? `<div class="cm-who">${esc(who)}${bot ? ' · 机器人' : ''}</div>` : ''}
      <div class="cm-row">
        <div class="cm-bubble">${quote}${inner}</div>
      </div>
      <div class="cm-stamp">${stampOf(m.created_at)}</div>
    </div>
  </div>`;
}

function chatMsgsHtml(list, conv, memberMap) {
  let out = '', day = '';
  for (const m of list) {
    const d = dayOf(m.created_at);
    if (d !== day) { day = d; out += `<div class="chat-day"><span>${dayLabel(m.created_at)}</span></div>`; }
    out += chatMsgHtml(m, conv, memberMap);
  }
  return out;
}

/* ---------- 主视图 ---------- */

async function viewIM(cid) {
  chatStop();
  if (!state.me) { location.hash = '#/login'; return; }
  state.chatCur = cid || '';

  let convs = [];
  try { convs = (await api('/api/chat/conversations')).conversations || []; }
  catch (e) { $app.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  state.chatConvs = convs;

  $app.innerHTML = `
    <div class="chat-wrap${cid ? ' has-open' : ''}">
      <nav class="chat-rail">
        <button class="chat-rail-btn on" id="rail-chat"><span class="ic">💬</span>聊天</button>
        <button class="chat-rail-btn" id="rail-contacts"><span class="ic">👥</span>联系人</button>
        <div class="chat-rail-foot">
          <button class="chat-rail-btn" id="rail-new" title="发起聊天"><span class="ic">＋</span>新会话</button>
        </div>
      </nav>
      <section class="chat-list" id="chat-list">
        <div class="chat-list-head">
          <h1 id="list-title">聊天</h1>
          <input class="chat-search" id="chat-search" placeholder="搜索会话 / 好友" autocomplete="off">
          <div class="chat-tools" id="list-tools">
            <button class="btn ghost" id="tool-friend">加好友</button>
            <button class="btn ghost" id="tool-group">建群</button>
          </div>
        </div>
        <div class="chat-scroll" id="chat-scroll"></div>
      </section>
      <section class="chat-pane" id="chat-pane">
        ${cid ? '<div class="chat-empty">加载中…</div>' : '<div class="chat-empty">选一个会话开始聊天。<br>左边可以在「聊天」和「联系人」之间切换。</div>'}
      </section>
    </div>`;

  const scroll = $app.querySelector('#chat-scroll');
  const title = $app.querySelector('#list-title');
  let mode = 'chat', kw = '';

  const renderList = async () => {
    if (mode === 'chat') {
      title.textContent = '聊天';
      const list = convs.filter(c => !kw || String(c.title || '').toLowerCase().includes(kw));
      scroll.innerHTML = list.length
        ? list.map(chatItem).join('')
        : `<div class="chat-empty">${kw ? '没有匹配的会话' : '还没有聊天。<br>点「＋ 新会话」找好友聊聊，或建个群。'}</div>`;
      scroll.querySelectorAll('.chat-item').forEach(el => {
        el.onclick = () => { location.hash = '#/im/' + el.dataset.id; };
        const h = e => { e.preventDefault(); chatItemMenu(el.dataset.id, el.dataset.kind, e); };
        el.oncontextmenu = h;
        bindLongPress(el, h);
      });
      return;
    }
    // 联系人：好友分组 + 我加入的群
    title.textContent = '联系人';
    scroll.innerHTML = '<div class="chat-empty">加载中…</div>';
    let d;
    try { d = await api('/api/chat/contacts'); }
    catch (e) { scroll.innerHTML = `<div class="chat-empty">${esc(e.message)}</div>`; return; }
    state.chatContacts = d;
    const friends = (d.friends || []).filter(f => !kw || String(f.nickname || '').toLowerCase().includes(kw));
    const groups = (d.groups || []).filter(g => !kw || String(g.title || '').toLowerCase().includes(kw));
    scroll.innerHTML = `
      ${groups.length ? `<div class="chat-sec">我的群聊 · ${groups.length}</div>${groups.map(groupItem).join('')}` : ''}
      ${friends.length ? `<div class="chat-sec">好友 · ${friends.length}</div>${friends.map(friendItem).join('')}`
        : `<div class="chat-empty">${(d.friends || []).length ? '没有匹配的好友' : '还没有好友，点上面「加好友」按 UID 找找。'}</div>`}`;
    scroll.querySelectorAll('[data-conv]').forEach(el => {
      if (!el.dataset.conv) return;
      el.onclick = () => { location.hash = '#/im/' + el.dataset.conv; };
      el.oncontextmenu = e => { e.preventDefault(); chatItemMenu(el.dataset.conv, 'group', e); };
    });
    scroll.querySelectorAll('[data-peer]').forEach(el => {
      el.onclick = async () => {
        if (el.dataset.conv) { location.hash = '#/im/' + el.dataset.conv; return; }
        await doDM(el.dataset.peer);
      };
      el.oncontextmenu = e => {
        e.preventDefault();
        const id = el.dataset.conv;
        const name = el.querySelector('b')?.textContent || '好友';
        openCtxMenu(e.clientX, e.clientY, [
          { head: name },
          { label: '打开聊天', onClick: () => (id ? (location.hash = '#/im/' + id) : doDM(el.dataset.peer)) },
          { label: '看主页', onClick: () => { location.hash = '#/u/' + el.dataset.peer; } },
          '-',
          { label: '复制 UID', hint: el.dataset.peer?.slice(0, 8), onClick: () => copyText(el.dataset.peer) },
        ]);
      };
      bindLongPress(el, e => el.oncontextmenu(e));
    });
  };
  state.chatRenderList = renderList;
  await renderList();

  $app.querySelector('#chat-search').oninput = e => { kw = e.target.value.trim().toLowerCase(); renderList(); };
  $app.querySelector('#tool-friend').onclick = openFriendDialog;
  $app.querySelector('#tool-group').onclick = openGroupDialog;
  const railChat = $app.querySelector('#rail-chat');
  const railCont = $app.querySelector('#rail-contacts');
  railChat.onclick = () => { mode = 'chat'; railChat.classList.add('on'); railCont.classList.remove('on'); renderList(); };
  railCont.onclick = () => { mode = 'contacts'; railCont.classList.add('on'); railChat.classList.remove('on'); renderList(); };
  $app.querySelector('#rail-new').onclick = openFriendDialog;

  if (cid) await openChatPane(cid);
}

/* ---------- 右键菜单 ---------- */

function chatItemMenu(id, kind, pos) {
  const row = (state.chatConvs || []).find(c => c.id === id) || (state.chatContacts?.groups || []).find(c => c.id === id) || {};
  const isGroup = kind === 'group' || row.kind === 'group';
  const items = [
    { head: row.title || (isGroup ? '群聊' : '会话') },
    {
      label: row.pinned ? '取消置顶' : '置顶',
      onClick: async () => {
        await api(`/api/chat/conversations/${id}`, { method: 'PATCH', body: { pinned: !row.pinned } });
        if (state.chatRenderList) await state.chatRenderList();
      },
    },
    {
      label: row.muted ? '取消免打扰' : '消息免打扰',
      onClick: async () => {
        await api(`/api/chat/conversations/${id}`, { method: 'PATCH', body: { muted: !row.muted } });
        if (state.chatRenderList) await state.chatRenderList();
      },
    },
    {
      label: row.muted ? '允许新消息提醒' : '静音新消息提醒',
      onClick: async () => {
        await api(`/api/chat/conversations/${id}`, { method: 'PATCH', body: { muted: !row.muted } });
        if (state.chatRenderList) await state.chatRenderList();
      },
    },
    '-',
    { label: '打开聊天', onClick: () => { location.hash = '#/im/' + id; } },
  ];
  if (isGroup) {
    items.push({ label: '群成员', onClick: () => groupMembers(id, row) });
    items.push({ label: '群设置', onClick: () => groupSettings(id, row) });
    // 导出：所有成员都能导出自己的记录；解散后的保留期内也能导
    items.push({ label: '导出聊天记录', onClick: () => { window.location.href = `/api/chat/conversations/${id}/export`; } });
  } else if (row.peer?.id) {
    items.push({ label: '看对方主页', onClick: () => { location.hash = '#/u/' + row.peer.id; } });
  }
  items.push('-');
  items.push({
    label: '标为已读',
    onClick: async () => {
      await api(`/api/chat/conversations/${id}/read`, { method: 'POST' });
      await viewIM(state.chatCur);
    },
  });

  if (pos) openCtxMenu(pos.x, pos.y, items);
  else {
    // 没有鼠标位置（程序化调用）就在屏幕中间开
    openCtxMenu(Math.round(window.innerWidth / 2 - 100), Math.round(window.innerHeight / 2 - 120), items);
  }
}

/* ---------- 聊天窗 ---------- */

async function openChatPane(cid) {
  chatStop();
  const pane = $app.querySelector('#chat-pane');
  if (!pane) return;
  const wrap = $app.querySelector('.chat-wrap');
  if (wrap) wrap.classList.add('has-open');

  let d;
  try { d = await api(`/api/chat/conversations/${cid}/messages?limit=60`); }
  catch (e) { pane.innerHTML = `<div class="chat-empty">${esc(e.message)}</div>`; return; }

  const conv = d.conversation || {};
  const msgs = d.messages || [];
  const memberMap = new Map();
  if (conv.kind === 'group') for (const m of conv.members || []) memberMap.set(m.id, m);
  else if (conv.peer) memberMap.set(conv.peer.id, conv.peer);
  let lastTs = msgs.length ? msgs[msgs.length - 1].created_at : Date.now();
  const replyRef = { id: '', name: '', body: '' };

  const title = conv.kind === 'group' ? (conv.title || '群聊') : (conv.title || '对话');
  const sub = conv.kind === 'group'
    ? [
      `${conv.member_count || 0} 人`,
      conv.notice ? '有群公告' : '',
      conv.mute_all ? '全员禁言' : '',
      conv.bot_enabled ? `有${conv.bot_nick || '机器人'}` : '',
      conv.grace_until ? `已解散 · ${graceText(conv.grace_until)}` : '',
    ].filter(Boolean).join(' · ')
    : [conv.peer?.city, conv.peer?.active === false ? '账号不可用' : '', conv.peer?.friend === false ? '非好友' : ''].filter(Boolean).join(' · ') || '好友';

  // 能不能说话：私信看好友关系；群聊看禁言/全员禁言/解散
  const perms = conv.perms || {};
  const readOnly = !!d.readonly || !!conv.grace_until;
  const canSend = !readOnly && (conv.kind === 'group' ? perms.can_send !== false : conv.peer?.friend !== false);
  const lockText = conv.grace_until
    ? `这个群已解散，记录保留到 ${graceText(conv.grace_until)}。` + (conv.role === 'owner' ? '' : '')
    : conv.mute_all ? '全员禁言中，只有群主和管理员能发言。'
    : perms.muted_until ? `你被禁言了，${muteLeftText(perms.muted_until)}。`
    : '你们还不是好友，发消息要先加好友。';
  pane.innerHTML = `
    <header class="chat-head">
      <button class="chat-back" id="chat-back" type="button" aria-label="返回会话列表">←</button>
      ${conv.kind === 'dm' && conv.peer?.avatar
        ? `<img class="av" src="${esc(conv.peer.avatar)}" alt="">`
        : `<span class="av ph sq">${conv.kind === 'group' ? '群' : esc((title || '?').slice(0, 1))}</span>`}
      <div class="chat-head-info">
        <b>${esc(title)}</b>
        <span class="sub">${esc(sub)}</span>
      </div>
      <div class="chat-head-acts">
        ${conv.kind === 'dm' && conv.peer?.id ? `<a class="chat-head-act" href="#/u/${esc(conv.peer.id)}">主页</a>` : ''}
        ${conv.kind === 'group' ? '<button class="chat-head-act" id="chat-members">成员</button><button class="chat-head-act" id="chat-settings">设置</button>' : ''}
        ${conv.kind === 'group' && (conv.grace_until || perms.is_admin) ? '<button class="chat-head-act" id="chat-export">导出</button>' : ''}
        <button class="chat-head-act" id="chat-refresh">刷新</button>
      </div>
    </header>
    <div class="chat-msgs" id="chat-msgs">
      ${conv.kind === 'group' && conv.notice ? `<div class="chat-notice"><b>群公告</b><br>${esc(conv.notice)}</div>` : ''}
      ${conv.grace_until ? `<div class="chat-notice grace"><b>这个群已解散</b><br>消息和文件保留到 ${graceText(conv.grace_until)}，到期自动清空。想留个备份就点右上角「导出」。</div>` : ''}
      ${conv.kind === 'group' && conv.bot_enabled && !conv.grace_until ? `<div class="chat-bot-tip">🤖 ${esc(conv.bot_nick || '群岛助手')} 在群里：发 <code>/help</code> 看它能做什么。</div>` : ''}
      ${msgs.length ? chatMsgsHtml(msgs, conv, memberMap) : '<div class="chat-empty">还没聊过，说句话吧。</div>'}
    </div>
    ${canSend ? `
    <footer class="chat-composer">
      <div class="chat-bar">
        <button class="ib" id="ib-img" type="button" title="发图片">图片</button>
        <button class="ib" id="ib-file" type="button" title="发文件">文件</button>
        <button class="ib" id="ib-voice" type="button" title="按住说话（最长 60 秒）">语音</button>
        <button class="ib" id="ib-emoji" type="button" title="表情">表情</button>
        <button class="ib" id="ib-sticker" type="button" title="表情包">表情包</button>
        ${conv.kind === 'group' ? '<button class="ib" id="ib-at" type="button" title="@某人">@</button>' : ''}
        <span class="sep"></span>
        <span class="hint">Enter 发送 · Shift+Enter 换行</span>
      </div>
      <div class="chat-emoji" id="chat-emoji">${EMOJI.map(e => `<button type="button" data-emoji="${e}">${e}</button>`).join('')}</div>
      <div class="chat-sticker-box" id="chat-sticker-box"></div>
      <div id="chat-reply-slot"></div>
      <textarea id="chat-text" maxlength="4000" placeholder="${conv.kind === 'group' && conv.bot_enabled ? '发消息，或 /help 看机器人' : '发消息…'}"></textarea>
      <div class="chat-send-row">
        <span class="mini" id="chat-msg-status"></span>
        <button class="btn" id="chat-send" type="button">发送</button>
      </div>
      <div class="chat-mention" id="chat-mention"></div>
    </footer>` : `
    <footer class="chat-composer">
      <div class="chat-locked">${esc(lockText)}
        ${conv.kind === 'dm' && !readOnly ? '<button class="btn small" id="chat-addfriend" type="button">加好友</button>' : ''}</div>
    </footer>`}`;

  const box = pane.querySelector('#chat-msgs');
  const scrollBottom = () => { box.scrollTop = box.scrollHeight; };
  scrollBottom();
  markChatRead(cid);

  if (conv.kind === 'group') {
    const mb = pane.querySelector('#chat-members');
    if (mb) mb.onclick = () => groupMembers(cid, conv);
    const st = pane.querySelector('#chat-settings');
    if (st) st.onclick = () => groupSettings(cid, conv);
  }
  pane.querySelector('#chat-refresh').onclick = () => openChatPane(cid);
  // 手机端：从会话返回列表（桌面端这个按钮是隐藏的）
  const backBtn = pane.querySelector('#chat-back');
  if (backBtn) backBtn.onclick = () => { location.hash = '#/im'; };
  const exBtn = pane.querySelector('#chat-export');
  if (exBtn) exBtn.onclick = () => { window.location.href = `/api/chat/conversations/${cid}/export`; };
  const addF = pane.querySelector('#chat-addfriend');
  if (addF) { addF.onclick = () => askFriendRequest(conv.peer.id, conv.peer.nickname, () => openChatPane(cid)); return; }

  const ta = pane.querySelector('#chat-text');
  const statusEl = pane.querySelector('#chat-msg-status');

  const setReply = (id, name, body) => {
    replyRef.id = id; replyRef.name = name; replyRef.body = body;
    const slot = pane.querySelector('#chat-reply-slot');
    slot.innerHTML = id
      ? `<div class="chat-reply-bar"><span><b>${esc(name)}：</b>${esc(String(body).slice(0, 50))}</span><button type="button" id="reply-x">✕</button></div>`
      : '';
    const x = slot.querySelector('#reply-x');
    if (x) x.onclick = () => setReply('', '', '');
    if (id) ta.focus();
  };

  const appendMsgs = list => {
    if (!list.length) return;
    const wasEmpty = !box.querySelector('.cm');
    if (wasEmpty) box.innerHTML = '';
    const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    const before = new Set(box.querySelectorAll('.cm'));
    box.insertAdjacentHTML('beforeend', chatMsgsHtml(list, conv, memberMap));
    lastTs = list[list.length - 1].created_at;
    if (stick) scrollBottom();
    // 只绑新增的气泡，别把已有的重复挂一遍（右键会冒出两个菜单）
    const fresh = [...box.querySelectorAll('.cm')].filter(el => !before.has(el));
    bindMsgMenus(fresh.length ? { querySelectorAll: sel => fresh.flatMap(el => [...el.querySelectorAll(sel)]) } : box);
  };
  state.chatAppend = appendMsgs;

  const send = async () => {
    const text = ta.value.trim();
    if (!text && !replyRef.id) return;
    if (!text) return;
    const body = text;
    ta.value = ''; ta.style.height = '';
    statusEl.textContent = '';
    const rt = renderChatText(body, state.me.id);
    try {
      const r = await api(`/api/chat/conversations/${cid}/messages`, {
        method: 'POST',
        body: { body, reply_to: replyRef.id || '', mentions: rt.ids },
      });
      setReply('', '', '');
      appendMsgs([{ ...r.message, reply: replyRef.id ? { id: replyRef.id, from_id: '', body: replyRef.body } : null }]);
    } catch (e) { siteAlert(e.message); ta.value = body; }
  };
  pane.querySelector('#chat-send').onclick = send;
  ta.addEventListener('keydown', e => {
    if (mention.open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mentionMove(e.key === 'ArrowDown' ? 1 : -1); return; }
      if (e.key === 'Enter' && mentionIdx >= 0) { e.preventDefault(); mentionPick(mentionIdx); return; }
      if (e.key === 'Escape') { mentionClose(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  ta.addEventListener('input', () => {
    ta.style.height = 'auto'; ta.style.height = Math.min(180, ta.scrollHeight) + 'px';
    if (conv.kind === 'group') mentionCheck();
  });

  /* 表情 */
  const emojiBox = pane.querySelector('#chat-emoji');
  pane.querySelector('#ib-emoji').onclick = () => { stickerBox.classList.remove('open'); emojiBox.classList.toggle('open'); };
  emojiBox.querySelectorAll('[data-emoji]').forEach(b => b.onclick = () => {
    const v = b.dataset.emoji;
    const s = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, s) + v + ta.value.slice(ta.selectionEnd ?? s);
    ta.selectionStart = ta.selectionEnd = s + v.length;
    ta.focus();
  });

  /* 表情包（自己收藏的图片） */
  const stickerBox = pane.querySelector('#chat-sticker-box');
  const sendSticker = async attId => {
    try {
      const msg = await api(`/api/chat/conversations/${cid}/messages`, { method: 'POST', body: { kind: 'image', att_id: attId } });
      stickerBox.classList.remove('open');
      appendMsgs([msg.message]);
    } catch (e) { siteAlert(e.message); }
  };
  const renderStickers = async () => {
    try {
      const r = await api('/api/chat/stickers');
      const list = r.stickers || [];
      stickerBox.innerHTML = list.length
        ? list.map(s => `<button type="button" class="stk" data-stk="${esc(s.id)}" title="删掉这张">
            <img src="${esc(s.url)}" alt="${esc(s.name || '')}" loading="lazy">
            <span class="stk-x" data-del="${esc(s.id)}">✕</span></button>`).join('')
          + '<p class="mini stk-tip">点图片发送 · 点 ✕ 删掉</p>'
        : '<p class="mini stk-tip">还没有表情。聊天里别人发的图片，悬停点「存表情」就能收进来。</p>';
      stickerBox.querySelectorAll('.stk').forEach(b => b.onclick = e => {
        if (e.target.dataset.del) return;
        sendSticker(b.dataset.stk);
      });
      stickerBox.querySelectorAll('[data-del]').forEach(x => x.onclick = async e => {
        e.stopPropagation();
        try { await api(`/api/chat/stickers/${x.dataset.del}`, { method: 'DELETE' }); renderStickers(); }
        catch (err) { siteAlert(err.message); }
      });
    } catch (e) { stickerBox.innerHTML = `<p class="mini stk-tip">${esc(e.message)}</p>`; }
  };
  const stkBtn = pane.querySelector('#ib-sticker');
  if (stkBtn) stkBtn.onclick = () => {
    emojiBox.classList.remove('open');
    stickerBox.classList.toggle('open');
    if (stickerBox.classList.contains('open')) renderStickers();
  };

  /* 图片 / 文件 */
  const upload = async (file, kind, extra = {}) => {
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('name', file.name);
    statusEl.textContent = '上传中…';
    try {
      const r = await api(`/api/chat/upload?conv_id=${encodeURIComponent(cid)}&kind=${kind}`, { method: 'POST', raw: fd });
      statusEl.textContent = '';
      const msg = await api(`/api/chat/conversations/${cid}/messages`, {
        method: 'POST', body: { kind, att_id: r.att_id, reply_to: replyRef.id || '', ...extra },
      });
      setReply('', '', '');
      appendMsgs([msg.message]);
    } catch (e) { statusEl.textContent = ''; siteAlert(e.message); }
  };
  pane.querySelector('#ib-img').onclick = () => pickFile('image/jpeg,image/png,image/webp,image/gif', files => upload(files[0], 'image'));
  pane.querySelector('#ib-file').onclick = () => pickFile('*/*', files => {
    const f = files[0];
    if (f.size > 20 * 1024 * 1024) return siteAlert('文件不能超过 20MB');
    upload(f, 'file');
  });

  /* 语音 */
  const vbtn = pane.querySelector('#ib-voice');
  let rec = null, recStart = 0, recChunks = [], recTimer = null;
  const stopRec = async cancelled => {
    if (!rec) return;
    const r0 = rec; rec = null; clearTimeout(recTimer);
    vbtn.classList.remove('rec');
    try { r0.stop(); } catch {}
    await new Promise(res => r0.addEventListener('stop', res, { once: true }));
    if (cancelled || !recChunks.length) return;
    const blob = new Blob(recChunks, { type: r0.mimeType || 'audio/webm' });
    if (blob.size > 4.5 * 1024 * 1024) return siteAlert('这段语音太长了，分几段发吧');
    const ext = /ogg/.test(blob.type) ? 'ogg' : /mp4/.test(blob.type) ? 'mp4' : 'webm';
    const file = new File([blob], `voice.${ext}`, { type: blob.type || 'audio/webm' });
    upload(file, 'voice', { dur_ms: Date.now() - recStart });
  };
  vbtn.addEventListener('pointerdown', async e => {
    e.preventDefault();
    if (rec) return;
    try {
      recChunks = [];
      rec = await navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        const mr = new MediaRecorder(stream);
        mr.ondataavailable = ev => { if (ev.data && ev.data.size) recChunks.push(ev.data); };
        mr.onstop = () => stream.getTracks().forEach(t => t.stop());
        mr.start();
        return mr;
      });
      recStart = Date.now();
      vbtn.classList.add('rec');
      recTimer = setTimeout(() => stopRec(false), 60000);
    } catch (err) { rec = null; siteAlert('打不开麦克风：' + (err.message || err)); }
  });
  const up = () => { if (rec) stopRec(false); };
  vbtn.addEventListener('pointerup', up);
  vbtn.addEventListener('pointerleave', up);
  vbtn.addEventListener('pointercancel', () => { if (rec) stopRec(true); });

  /* @ 提及 */
  const mention = pane.querySelector('#chat-mention');
  let mentionIdx = -1, mentionAt = -1;
  const mentionCands = () => (conv.members || []).filter(m => m.id !== state.me.id);
  const mentionClose = () => { mention.classList.remove('open'); mentionIdx = -1; mentionAt = -1; };
  const mentionRender = (list) => {
    mention.innerHTML = list.map((m, i) => `<button type="button" data-mi="${i}" class="${i === mentionIdx ? 'on' : ''}">
      ${m.avatar ? `<img class="av" src="${esc(m.avatar)}" alt="">` : `<span class="av ph">${esc((m.nickname || '?').slice(0, 1))}</span>`}
      <span>${esc(m.nick || m.nickname)}</span></button>`).join('');
    mention.querySelectorAll('[data-mi]').forEach(b => b.onmousedown = ev => { ev.preventDefault(); mentionPick(Number(b.dataset.mi)); });
  };
  const mentionPick = i => {
    const list = mentionCands();
    const m = list[i]; if (!m) return;
    const before = ta.value.slice(0, mentionAt);
    const after = ta.value.slice(ta.selectionStart ?? mentionAt);
    const token = mentionTokenOf(m.id, m.nick || m.nickname) + ' ';
    ta.value = before + token + after;
    const pos = (before + token).length;
    ta.selectionStart = ta.selectionEnd = pos;
    mentionClose(); ta.focus();
  };
  function mentionMove(dir) {
    const list = mentionCands(); if (!list.length) return;
    mentionIdx = (mentionIdx + dir + list.length) % list.length;
    mentionRender(list);
  }
  function mentionCheck() {
    const pos = ta.selectionStart ?? 0;
    const before = ta.value.slice(0, pos);
    const at = before.lastIndexOf('@');
    if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]))) return mentionClose();
    const q = before.slice(at + 1);
    if (q.length > 12 || /[\s\]]/.test(q)) return mentionClose();
    const list = mentionCands().filter(m => !q || String(m.nick || m.nickname).toLowerCase().includes(q.toLowerCase()));
    if (!list.length) return mentionClose();
    mentionAt = at; mentionIdx = 0; mentionRender(list); mention.classList.add('open');
  }
  const atBtn = pane.querySelector('#ib-at');
  if (atBtn) atBtn.onclick = () => {
    const pos = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, pos) + '@' + ta.value.slice(pos);
    ta.selectionStart = ta.selectionEnd = pos + 1;
    ta.focus(); mentionCheck();
  };

  // 引用 / 撤回 现在只在 .cm 的右键（手机长按）菜单里，没有常显按钮要绑
  bindMsgMenus(pane);

  function bindMsgMenus(root) {
    root.querySelectorAll('[data-goto]').forEach(q => q.onclick = () => {
      const el = box.querySelector(`[data-mid="${q.dataset.goto}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1200);
    });

    // 气泡右键：引用 / 复制 / 存表情 / 撤回
    root.querySelectorAll('.cm').forEach(el => {
      el.oncontextmenu = e => {
        const mid = el.dataset.mid;
        if (!mid) return;
        e.preventDefault();
        const m = (state.chatMsgs || []).find(x => x.id === mid) || {};
        const mineMsg = m.from_id === state.me.id;
        const isBotMsg = m.bot === true || m.from_id === BOT_ID;
        const perms2 = conv.perms || {};
        const canRecall2 = mineMsg ? Date.now() - (m.created_at || 0) < 120000
          : (conv.kind === 'group' && perms2.can_kick && !isBotMsg);
        const whoName = mineMsg ? '我' : (memberMap.get(m.from_id)?.nickname || (isBotMsg ? (conv.bot_nick || '群岛助手') : '对方'));
        const items = [
          { head: `${whoName} · ${stampOf(m.created_at || Date.now())}` },
        ];
        if (!isBotMsg) items.push({ label: '引用回复', onClick: () => setReply(mid, whoName, m.body || '[附件]') });
        if (m.body) items.push({ label: '复制文字', onClick: () => copyText(m.body) });
        if (m.kind === 'image' && m.att) {
          items.push({ label: '存进表情包', onClick: async () => {
            await api('/api/chat/stickers', { method: 'POST', body: { upload_id: m.att.id } });
            siteAlert('已经收进你的表情包了。');
          } });
          items.push({ label: '新窗口看大图', onClick: () => window.open(m.att.url, '_blank', 'noopener') });
        }
        if (m.kind === 'file' && m.att) {
          items.push({ label: '下载文件', onClick: () => { window.location.href = m.att.url; } });
        }
        if (canRecall2) {
          items.push('-');
          items.push({ label: '撤回这条', danger: true, onClick: async () => {
            await api(`/api/chat/messages/${mid}/recall`, { method: 'POST', body: { conv_id: cid } });
            const node = root.querySelector(`[data-mid="${mid}"]`);
            if (node) node.outerHTML = `<div class="cm${mineMsg ? ' mine' : ''}" data-mid="${mid}">
              <span class="av ph">${esc(whoName.slice(0, 1))}</span>
              <div class="cm-body"><div class="cm-recall">${esc(whoName)}撤回了一条消息</div></div></div>`;
          } });
        }
        openCtxMenu(e.clientX, e.clientY, items);
      };
      bindLongPress(el, e => el.oncontextmenu(e));
    });
  }

  state.chatMsgs = msgs;

  /* 轮询新消息 */
  chatTimer = setInterval(async () => {
    if (location.hash !== '#/im/' + cid) { chatStop(); return; }
    try {
      const r = await api(`/api/chat/conversations/${cid}/messages?after=${lastTs}`);
      if (r.messages && r.messages.length) {
        state.chatMsgs = state.chatMsgs.concat(r.messages);
        appendMsgs(r.messages);
        await markChatRead(cid, true);
      }
    } catch {}
  }, 2500);
}

async function markChatRead(cid, quiet) {
  try { await api(`/api/chat/conversations/${cid}/read`, { method: 'POST' }); } catch {}
  const item = $app.querySelector(`.chat-item[data-id="${cid}"]`);
  if (item) {
    item.classList.remove('has-unread');
    const b = item.querySelector('.badge'); if (b) b.remove();
  }
  if (!quiet) refreshUnreadBadge();
}

async function refreshUnreadBadge() {
  if (!state.me) return;
  let n = 0;
  try { n = (await api('/api/chat/unread')).unread || 0; } catch { return; }
  state.chatUnread = n;
  const nav = $nav.querySelector('a[href="#/im"]');
  if (!nav) return;
  const old = nav.querySelector('.badge'); if (old) old.remove();
  if (n) nav.insertAdjacentHTML('beforeend', `<span class="badge">${n > 99 ? '99+' : n}</span>`);
}

async function doDM(id) {
  if (!state.me) { location.hash = '#/login'; return; }
  try {
    const r = await api('/api/chat/conversations', { method: 'POST', body: { user_id: id } });
    location.hash = '#/im/' + r.conversation_id;
  } catch (e) { siteAlert(e.message); }
}

/* ---------- 群：成员与设置 ---------- */

function groupMembers(cid, conv) {
  const list = conv.members || [];
  const p = conv.perms || {};
  dialog(`<h3>群成员 · ${list.length} 人</h3>
    <div class="chat-mem-list">
      ${list.map(m => {
        const muted = (m.muted_until || 0) > Date.now();
        return `<div class="chat-member" data-uid="${esc(m.id)}">
        ${m.avatar ? `<img class="av" src="${esc(m.avatar)}" alt="">` : `<span class="av ph">${esc((m.nickname || '?').slice(0, 1))}</span>`}
        <div class="mi"><b>${esc(m.nickname)}</b><span class="mini">${esc(m.nick || '')}${muted ? ` · 禁言中（${muteLeftText(m.muted_until)}）` : ''}${m.active ? '' : ' · 账号不可用'}</span></div>
        ${m.role === 'owner' ? '<span class="role-tag">群主</span>' : m.role === 'admin' ? '<span class="role-tag">管理员</span>' : ''}
      </div>`;
      }).join('')}
    </div>
    <div class="actions">
      ${p.can_invite ? '<button class="btn" id="gm-add">邀请好友</button>' : ''}
      <button class="btn ghost" data-close>关掉</button>
    </div>`, d => {
    const add = d.querySelector('#gm-add');
    if (add) add.onclick = () => { $dlg.close(); inviteToGroup(cid, conv); };
  });
}

function inviteToGroup(cid, conv, preloaded) {
  const run = async () => {
    let fr = preloaded;
    if (!fr) { try { fr = (await api('/api/chat/contacts')).friends || []; } catch (e) { return siteAlert(e.message); } }
    const inGroup = new Set((conv.members || []).map(m => m.id));
    const pool = fr.filter(f => !inGroup.has(f.id));
    dialog(`<h3>邀请好友进群</h3>
      <p class="muted">点一下邀请；只能邀请你的好友。</p>
      <div class="chat-mem-list" id="inv-list">
        ${pool.length ? pool.map(f => `<div class="chat-member" data-uid="${esc(f.id)}">
          ${f.avatar ? `<img class="av" src="${esc(f.avatar)}" alt="">` : `<span class="av ph">${esc((f.nickname || '?').slice(0, 1))}</span>`}
          <div class="mi"><b>${esc(f.nickname)}</b></div>
          <button class="btn small" data-inv="${esc(f.id)}">邀请</button>
        </div>`).join('') : '<div class="chat-empty">好友都已经在群里了。</div>'}
      </div>
      <div class="actions"><button class="btn ghost" data-close>完成</button></div>`, d => {
      d.querySelectorAll('[data-inv]').forEach(b => b.onclick = async () => {
        b.disabled = true;
        try {
          await api(`/api/chat/conversations/${cid}/members`, { method: 'POST', body: { members: [b.dataset.inv] } });
          b.outerHTML = '<span class="mini">已邀请</span>';
        } catch (e) { b.disabled = false; siteAlert(e.message); }
      });
    });
  };
  run();
}

function groupSettings(cid, conv) {
  const load = async () => {
    let c = conv;
    if (!c || !c.members) { try { c = await api(`/api/chat/conversations/${cid}`); } catch (e) { return siteAlert(e.message); } }
    const p = c.perms || {};
    const isOwner = !!p.is_owner, isAdmin = !!p.is_admin;
    const muteOpts = [
      ['0', '解除禁言'],
      ['600', '10 分钟'],
      ['3600', '1 小时'],
      ['21600', '6 小时'],
      ['86400', '1 天'],
      ...(isOwner ? [['259200', '3 天'], ['2592000', '30 天']] : []),
    ];
    const roles = { owner: '群主', admin: '管理员', member: '成员' };

    dialog(`<h3>群设置</h3>
      <div class="field"><label>群名</label>
        <input id="gs-title" maxlength="40" value="${esc(c.title || '')}" ${p.can_edit_info ? '' : 'disabled'}></div>
      <div class="field"><label>群公告</label>
        <textarea id="gs-notice" rows="3" maxlength="500" ${p.can_edit_info ? '' : 'disabled'} placeholder="写点群规、活动安排……">${esc(c.notice || '')}</textarea></div>
      <p class="mini">群号 ${esc(c.id)} · ${c.member_count || (c.members || []).length} 人 · 你：${esc(roles[c.role] || '成员')}</p>
      <div style="display:flex;gap:8px;margin:6px 0 12px;flex-wrap:wrap">
        ${p.can_edit_info ? '<button class="btn small" id="gs-save">保存</button>' : ''}
        ${p.can_invite ? '<button class="btn ghost small" id="gs-invite">邀请好友</button>' : ''}
        ${c.grace_until || isAdmin ? '<button class="btn ghost small" id="gs-export">导出记录</button>' : ''}
      </div>

      ${isOwner ? `<details class="gs-perms" open>
        <summary>群权限</summary>
        <div class="gs-perm-row">
          <label>全员禁言</label>
          <select id="gp-mute-all">
            <option value="0"${c.mute_all ? '' : ' selected'}>关闭</option>
            <option value="1"${c.mute_all ? ' selected' : ''}>开启（只有群主和管理员能发言）</option>
          </select>
        </div>
        <div class="gs-perm-row">
          <label>谁能拉人进群</label>
          <select id="gp-invite">
            <option value="admin"${(c.invite_mode || 'admin') === 'admin' ? ' selected' : ''}>只有群主和管理员</option>
            <option value="all"${c.invite_mode === 'all' ? ' selected' : ''}>所有成员</option>
          </select>
        </div>
        <div class="gs-perm-row">
          <label>谁能改群名和公告</label>
          <select id="gp-edit">
            <option value="admin"${(c.edit_mode || 'admin') === 'admin' ? ' selected' : ''}>只有群主和管理员</option>
            <option value="all"${c.edit_mode === 'all' ? ' selected' : ''}>所有成员</option>
          </select>
        </div>
        <div class="gs-perm-row">
          <label>管理员上限</label>
          <input id="gp-maxadmins" type="number" min="1" max="20" value="${Number(c.max_admins) || 5}">
        </div>
        <div class="gs-perm-row">
          <label>群机器人</label>
          <select id="gp-bot">
            <option value="1"${c.bot_enabled ? ' selected' : ''}>开着（入群欢迎 + 斜杠命令）</option>
            <option value="0"${c.bot_enabled ? '' : ' selected'}>关掉</option>
          </select>
        </div>
        <div class="gs-perm-row">
          <label>机器人名字</label>
          <input id="gp-botnick" maxlength="12" value="${esc(c.bot_nick || '群岛助手')}">
        </div>
        <div class="err" id="gp-err"></div>
        <div style="margin:4px 0 14px"><button class="btn small" id="gp-save">保存权限</button></div>
      </details>` : ''}

      <div class="chat-mem-list">
        ${(c.members || []).map(m => {
          const muted = (m.muted_until || 0) > Date.now();
          const canMute = isAdmin && m.id !== state.me.id && m.role !== 'owner' && !(m.role === 'admin' && !isOwner);
          const canKick = isAdmin && m.id !== state.me.id && m.role !== 'owner' && !(m.role === 'admin' && !isOwner);
          const canRole = isOwner && m.id !== state.me.id && m.role !== 'owner';
          return `<div class="chat-member" data-uid="${esc(m.id)}">
            ${m.avatar ? `<img class="av" src="${esc(m.avatar)}" alt="">` : `<span class="av ph">${esc((m.nickname || '?').slice(0, 1))}</span>`}
            <div class="mi"><b>${esc(m.nickname)}</b><span class="mini">${roles[m.role] || '成员'}${muted ? ` · 禁言中（${muteLeftText(m.muted_until)}）` : ''}${m.active ? '' : ' · 账号不可用'}</span></div>
            ${canMute ? `<select class="mute-sel" data-mute="${esc(m.id)}" title="禁言">
              <option value="">禁言…</option>
              ${muteOpts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}
            </select>` : ''}
            ${canRole ? `<button class="btn ghost small" data-role="${esc(m.id)}" data-to="${m.role === 'admin' ? 'member' : 'admin'}">${m.role === 'admin' ? '撤管理' : '设管理'}</button>` : ''}
            ${canKick ? `<button class="btn ghost small" data-kick="${esc(m.id)}">移出</button>` : ''}
            ${isOwner && m.id !== state.me.id ? `<button class="btn ghost small" data-own="${esc(m.id)}">转让</button>` : ''}
          </div>`;
        }).join('')}
      </div>
      <div class="actions">
        ${isOwner ? '<button class="btn ghost" id="gs-dissolve">解散群聊</button>'
          : '<button class="btn ghost" id="gs-leave">退出群聊</button>'}
        <button class="btn ghost" data-close>关掉</button>
      </div>`, d => {
      const save = d.querySelector('#gs-save');
      if (save) save.onclick = async () => {
        try {
          await api(`/api/chat/conversations/${cid}`, { method: 'PATCH', body: { title: d.querySelector('#gs-title').value, notice: d.querySelector('#gs-notice').value } });
          $dlg.close(); openChatPane(cid);
        } catch (e) { siteAlert(e.message); }
      };
      const inv = d.querySelector('#gs-invite');
      if (inv) inv.onclick = () => { $dlg.close(); inviteToGroup(cid, c); };
      const exp = d.querySelector('#gs-export');
      if (exp) exp.onclick = () => { window.location.href = `/api/chat/conversations/${cid}/export`; };

      const gpSave = d.querySelector('#gp-save');
      if (gpSave) gpSave.onclick = async () => {
        const errEl = d.querySelector('#gp-err');
        errEl.textContent = '';
        try {
          await api(`/api/chat/conversations/${cid}/perms`, {
            method: 'POST',
            body: {
              mute_all: d.querySelector('#gp-mute-all').value === '1',
              invite_mode: d.querySelector('#gp-invite').value,
              edit_mode: d.querySelector('#gp-edit').value,
              max_admins: Number(d.querySelector('#gp-maxadmins').value) || 5,
              bot_enabled: d.querySelector('#gp-bot').value === '1',
              bot_nick: d.querySelector('#gp-botnick').value.trim() || '群岛助手',
            },
          });
          $dlg.close(); openChatPane(cid);
        } catch (e) { errEl.textContent = e.message; }
      };
      d.querySelectorAll('[data-mute]').forEach(sel => sel.onchange = async () => {
        const v = sel.value;
        if (v === '') return;
        const uid2 = sel.dataset.mute;
        const label = muteOpts.find(x => x[0] === v)?.[1] || v;
        sel.disabled = true;
        try {
          await api(`/api/chat/conversations/${cid}/mute`, { method: 'POST', body: { user_id: uid2, seconds: Number(v) } });
          sel.value = '';
          sel.outerHTML = `<span class="mini mute-ok">${v === '0' ? '已解除' : `已禁言 ${label}`}</span>`;
        } catch (e) { sel.disabled = false; sel.value = ''; siteAlert(e.message); }
      });
      d.querySelectorAll('[data-kick]').forEach(b => b.onclick = async () => {
        const ok = await siteConfirm('把这个人移出群聊？', { danger: true, okText: '移出' });
        if (!ok) return;
        try { await api(`/api/chat/conversations/${cid}/members`, { method: 'DELETE', body: { user_id: b.dataset.kick } }); $dlg.close(); groupSettings(cid, null); }
        catch (e) { siteAlert(e.message); }
      });
      d.querySelectorAll('[data-role]').forEach(b => b.onclick = async () => {
        try { await api(`/api/chat/conversations/${cid}/role`, { method: 'POST', body: { user_id: b.dataset.role, role: b.dataset.to } }); $dlg.close(); groupSettings(cid, null); }
        catch (e) { siteAlert(e.message); }
      });
      d.querySelectorAll('[data-own]').forEach(b => b.onclick = async () => {
        const ok = await siteConfirm('把群主转给这个人？转让后你变成普通成员。', { danger: true, okText: '转让' });
        if (!ok) return;
        try { await api(`/api/chat/conversations/${cid}/transfer`, { method: 'POST', body: { user_id: b.dataset.own } }); $dlg.close(); groupSettings(cid, null); }
        catch (e) { siteAlert(e.message); }
      });
      const dis = d.querySelector('#gs-dissolve');
      if (dis) dis.onclick = async () => {
        const ok = await siteConfirm('解散后这个群就不能再说话了。消息和文件会再保留 3 天，期间成员可以看记录、导出、下载附件，之后自动清空。', { danger: true, okText: '解散' });
        if (!ok) return;
        try { await api(`/api/chat/conversations/${cid}/dissolve`, { method: 'POST' }); $dlg.close(); openChatPane(cid); }
        catch (e) { siteAlert(e.message); }
      };
      const lv = d.querySelector('#gs-leave');
      if (lv) lv.onclick = async () => {
        const ok = await siteConfirm('退出这个群？', { danger: true, okText: '退出' });
        if (!ok) return;
        try { await api(`/api/chat/conversations/${cid}/leave`, { method: 'POST' }); $dlg.close(); location.hash = '#/im'; viewIM(); }
        catch (e) { siteAlert(e.message); }
      };
    });
  };
  load();
}

/* ---------- 新建：加好友 / 建群 ---------- */

function openGroupDialog() {
  const run = async () => {
    let fr = [], coins = 0;
    try { fr = (await api('/api/chat/contacts')).friends || []; } catch (e) { return siteAlert(e.message); }
    try { coins = (await api('/api/me/coins')).coins || 0; } catch {}
    const cost = Number(state.cfg?.groupCreateCost ?? 5);
    const poor = coins < cost;
    dialog(`<h3>建群</h3>
      <div class="field"><label>群名</label><input id="ng-title" maxlength="40" placeholder="例如：上海群岛聚会"></div>
      ${cost > 0 ? `<p class="muted">建一个群要花 <b>${cost} 🍥</b>，你现在有 ${coins} 个。</p>` : '<p class="muted">现在建群免费。</p>'}
      <p class="muted">勾选要拉进来的好友；一个都不勾就是空群，只有你自己，之后从群设置里拉人。</p>
      <div class="chat-mem-list">
        ${fr.length ? fr.map(f => `<label class="chat-member" style="cursor:pointer">
          <input type="checkbox" value="${esc(f.id)}">
          ${f.avatar ? `<img class="av" src="${esc(f.avatar)}" alt="">` : `<span class="av ph">${esc((f.nickname || '?').slice(0, 1))}</span>`}
          <div class="mi"><b>${esc(f.nickname)}</b></div>
        </label>`).join('') : '<div class="chat-empty">还没有好友。<br>直接建空群也行，之后在群设置里拉人。</div>'}
      </div>
      <div class="err" id="ng-err">${poor ? `鱼板币不够：建群要 ${cost} 🍥，你只有 ${coins} 个。每天签到 +1，攒够再来。` : ''}</div>
      <div class="actions"><button class="btn" id="ng-go"${poor ? ' disabled' : ''}>${cost > 0 ? `花 ${cost} 🍥 建群` : '建群'}</button><button class="btn ghost" data-close>取消</button></div>`, d => {
      d.querySelector('#ng-go').onclick = async () => {
        const members = [...d.querySelectorAll('input[type=checkbox]:checked')].map(x => x.value);
        const btn = d.querySelector('#ng-go');
        btn.disabled = true;
        try {
          const r = await api('/api/chat/groups', { method: 'POST', body: { title: d.querySelector('#ng-title').value.trim() || '新群聊', members } });
          $dlg.close();
          location.hash = '#/im/' + r.conversation_id;
        } catch (e) { btn.disabled = false; d.querySelector('#ng-err').textContent = e.message; }
      };
    });
  };
  run();
}

async function openFriendDialog() {
  dialog(`<h3>加好友</h3>
    <p class="muted">输入对方的 8 位 UID 发好友申请；对方同意后就能私信。UID 在每个人的主页和「我的资料」里。</p>
    <div class="uid-find"><input id="finduid" inputmode="numeric" maxlength="10" placeholder="对方 UID，例如 39859732" autocomplete="off"><button class="btn" id="findbtn">查找</button></div>
    <div class="err" id="finderr"></div>
    <div id="findres"></div>
    <div class="actions"><button class="btn ghost" data-close>关掉</button></div>`, d => {
    const errEl = d.querySelector('#finderr'), res = d.querySelector('#findres'), inp = d.querySelector('#finduid');
    const goDM = async id => {
      try {
        const r = await api('/api/chat/conversations', { method: 'POST', body: { user_id: id } });
        $dlg.close();
        location.hash = '#/im/' + r.conversation_id;
      } catch (e) { siteAlert(e.message); }
    };
    const sendReq = async (id, btn) => {
      try {
        await api('/api/friend-requests', { method: 'POST', body: { target_id: id } });
        if (btn) btn.outerHTML = '<span class="mini">已申请好友</span>';
      } catch (e) { errEl.textContent = e.message; }
    };
    const find = async () => {
      errEl.textContent = ''; res.innerHTML = '';
      const uid = inp.value.replace(/\s+/g, '');
      if (!/^\d{6,10}$/.test(uid)) { errEl.textContent = 'UID 是 6–10 位数字'; return; }
      let r;
      try { r = await api('/api/users/by-uid?uid=' + encodeURIComponent(uid)); }
      catch (e) { errEl.textContent = e.message; return; }
      const u = r.user;
      const act = r.self ? '<span class="mini">这是你自己</span>'
        : r.rel === 'friend' ? `<button class="btn small" data-fdm="${u.id}">私信</button>`
        : r.rel === 'outgoing' ? '<span class="mini">已申请，等对方同意</span>'
        : r.rel === 'incoming' ? '<button class="btn small" data-ffriends="1">去处理申请</button>'
        : `<button class="btn small" data-fq="${u.id}">加好友</button>`;
      res.innerHTML = `<div class="im-pick-row">
        ${u.avatar ? `<img class="av" src="${esc(u.avatar)}" alt="">` : `<span class="av ph">${esc((u.nickname || '?').slice(0, 1))}</span>`}
        <b>${esc(u.nickname)}</b><span class="mini">${esc(u.city || '')} · UID ${esc(u.uid)}</span>
        ${act}<button class="linkbtn" data-fgo="${u.id}">看主页</button></div>`;
      const fb = res.querySelector('[data-fdm]'); if (fb) fb.onclick = () => goDM(fb.dataset.fdm);
      const fq = res.querySelector('[data-fq]'); if (fq) fq.onclick = () => sendReq(u.id, fq);
      const fj = res.querySelector('[data-ffriends]'); if (fj) fj.onclick = () => { $dlg.close(); location.hash = '#/friends'; };
      const fg = res.querySelector('[data-fgo]'); if (fg) fg.onclick = () => { $dlg.close(); location.hash = '#/u/' + fg.dataset.fgo; };
    };
    d.querySelector('#findbtn').onclick = find;
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
  });
}

async function viewFeed() {
  if (!state.me) {
    $app.innerHTML = `<h1>广场</h1>
      <p class="notice calm">登录后可以看大家发的帖子，也能自己发。<a href="#/login">去登录</a></p>`;
    return;
  }
  const boards = feedBoards();
  const rawKey = boardOfHash(location.hash);
  const curBoard = boards.some(b => b.key === rawKey) ? rawKey : '';
  // 无效板块或旧链接，静默归一为「全部」
  if (rawKey && !curBoard) { try { history.replaceState(null, '', '#/feed'); } catch {} }
  const curInfo = boards.find(b => b.key === curBoard) || null;
  const isCrisis = curBoard === 'sos';
  let page = 1, hasMore = false, list = [], imgs = [], postBoard = curBoard, picks = [];
  const me = state.me;
  const boardCfgOf = k => boards.find(b => b.key === k) || {};
  const feedHint = k => {
    if (k === 'sos') return '这里不是急救通道，是站内求助：写下来会立刻提醒管理员；同时请先打下面任意一个电话。';
    const cfg = boardCfgOf(k);
    const extra = cfg.files ? '，可带附件（txt / md ≤ 4MB，epub ≤ 10MB，最多 3 个）' : '，可带 4 张图';
    return `按岛分开逛。像 X 一样发一条：最多 ${cfg.maxChars || 500} 字${extra}；带图发帖消耗 1 个 🍥，纯文字免费。直接发，后台会定期巡查，违规的会下架。`;
  };

  $app.innerHTML = `
    <div class="feed-head"><h1>广场${curInfo ? ` · ${esc(curInfo.name)}` : ''}</h1>
      <p class="mini">${feedHint(curBoard)}</p></div>
    ${isCrisis ? CRISIS_CARD : ''}
    <nav class="board-bar" id="board-bar" aria-label="广场的岛"></nav>
    <form class="composer" id="composer">
      <div class="composer-top">
        ${me.avatar_url ? `<img class="composer-av" src="${esc(me.avatar_url)}" alt="">`
          : `<span class="composer-av">${esc((me.nickname || '?').slice(0, 1))}</span>`}
        <textarea id="post-text" maxlength="${curInfo ? (curInfo.maxChars || 500) : 500}" placeholder="${isCrisis ? '写清楚你现在的情况、在哪、身边有没有人……' : '有什么想说的？'}"></textarea>
      </div>
      <div class="post-thumbs" id="post-preview"></div>
      <div class="post-files" id="post-picked" hidden></div>
      <div class="board-pick" id="board-pick">
        <span class="board-pick-label">发到</span>
        ${boards.map(b => `<button type="button" class="board-chip${b.alert ? ' sos' : ''}" data-board="${b.key}">${esc(b.name)}</button>`).join('')}
        <span class="board-pick-hint">选一个岛</span>
      </div>
      <p class="mini file-hint" id="post-file-hint" hidden>附件：txt / md ≤ 4MB，epub ≤ 10MB，最多 3 个（只限小说岛）</p>
      <p class="crisis-chip-note" hidden>这条求助只有你和管理员能看到，发出后管理员会收到提醒。如果你现在很危险，请先打电话。</p>
      <div class="composer-bar">
        <button type="button" class="btn ghost small" id="post-img">＋ 图片</button>
        <button type="button" class="btn ghost small" id="post-file-btn" hidden>＋ 附件</button>
        <span class="mini" id="post-cost">带图 1 🍥（当前 <b id="post-coins">${state.coins || 0}</b>）</span>
        <span class="mini" id="post-count">0/${curInfo ? (curInfo.maxChars || 500) : 500}</span>
        <span class="mini" id="post-msg"></span>
        <button type="submit" class="btn" id="post-send">发帖</button>
      </div>
    </form>
    <div class="feed" id="feed"></div>
    <p class="feed-more-wrap"><button class="btn ghost" id="feed-more" hidden>加载更多</button></p>`;

  const ta = $app.querySelector('#post-text');
  const pv = $app.querySelector('#post-preview');
  const cnt = $app.querySelector('#post-count');
  const msg = $app.querySelector('#post-msg');
  const send = $app.querySelector('#post-send');
  const feedEl = $app.querySelector('#feed');
  const more = $app.querySelector('#feed-more');
  const barEl = $app.querySelector('#board-bar');
  const pickEl = $app.querySelector('#board-pick');
  const chips = [...$app.querySelectorAll('.board-chip')];
  const crisisNote = $app.querySelector('.crisis-chip-note');
  const fileBtn = $app.querySelector('#post-file-btn');
  const pickedEl = $app.querySelector('#post-picked');
  const fileHint = $app.querySelector('#post-file-hint');

  const drawBoards = d => {
    const counts = {};
    let total = 0;
    if (d) {
      for (const b of d.boards || []) counts[b.key] = b.count || 0;
      total = d.total || 0;
    }
    barEl.innerHTML = `<a class="board-tab${curBoard ? '' : ' on'}" href="#/feed">全部<span class="n">${total}</span></a>` +
      boards.map(b => `<a class="board-tab${b.alert ? ' sos' : ''}${curBoard === b.key ? ' on' : ''}" href="#/feed/${b.key}">${esc(b.name)}<span class="n">${counts[b.key] || 0}</span></a>`).join('');
  };
  const drawPicks = () => {
    pickedEl.hidden = !picks.length;
    pickedEl.innerHTML = picks.map((f, i) => `<span class="file-chip pick">
      <span class="file-ext ${esc(f.ext)}">${esc(f.ext.toUpperCase())}</span>
      <span class="file-name">${esc(f.name)}</span>
      <span class="file-size">${fmtSize(f.size)}</span>
      <button type="button" data-x="${i}" title="移除">×</button></span>`).join('');
    pickedEl.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { picks.splice(Number(b.dataset.x), 1); drawPicks(); });
  };
  const paintChips = () => {
    chips.forEach(c => c.classList.toggle('on', c.dataset.board === postBoard));
    pickEl.classList.toggle('has-pick', !!postBoard);
    if (crisisNote) crisisNote.hidden = postBoard !== 'sos';
    // 岛 1000 字，其他板块 500
    const cfg = postBoard ? boardCfgOf(postBoard) : {};
    ta.maxLength = cfg.maxChars || 500;
    if (ta.value.length > ta.maxLength) ta.value = ta.value.slice(0, ta.maxLength);
    cnt.textContent = ta.value.length + '/' + ta.maxLength;
    const allowFiles = !!cfg.files;
    fileBtn.hidden = !allowFiles;
    fileHint.hidden = !allowFiles;
    if (!allowFiles && picks.length) { picks = []; drawPicks(); }
  };
  chips.forEach(c => c.onclick = () => { postBoard = postBoard === c.dataset.board ? '' : c.dataset.board; paintChips(); msg.textContent = ''; });

  const drawPreview = () => {
    pv.innerHTML = imgs.map((d, i) => `<div class="post-thumb"><img src="data:image/jpeg;base64,${d}" alt=""><button type="button" data-x="${i}" title="移除">×</button></div>`).join('');
    pv.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { imgs.splice(Number(b.dataset.x), 1); drawPreview(); });
  };
  const drawFeed = () => {
    feedEl.innerHTML = list.length ? list.map(postCard).join('')
      : `<div class="empty">${isCrisis
          ? '这里还没有你的求助。发在这里只有你和管理员能看到。'
          : curInfo ? esc(curInfo.name) + '还没有人发帖，做第一个吧。' : '广场还没有人发帖，做第一个吧。'}</div>`;
    feedEl.querySelectorAll('[data-del]').forEach(b => b.onclick = () => deletePostAsk(b.dataset.del, async () => { page = 1; await load(false); }));
    bindFileChips(feedEl);
    bindPostCtx(feedEl);
    more.hidden = !hasMore;
  };
  const load = async append => {
    const d = await api('/api/posts?page=' + page + (curBoard ? '&board=' + encodeURIComponent(curBoard) : ''));
    hasMore = d.hasMore;
    list = append ? list.concat(d.list) : d.list;
    drawBoards(d);
    drawFeed();
  };

  drawBoards(null);
  paintChips();

  ta.oninput = () => { cnt.textContent = ta.value.length + '/' + ta.maxLength; };
  $app.querySelector('#post-img').onclick = () => pickFile('image/*', async fs => {
    const room = 4 - imgs.length;
    if (room <= 0) { msg.textContent = '最多 4 张图'; return; }
    for (const f of fs.slice(0, room)) {
      try {
        const d = await compressUpload(f, 1280);
        imgs.push(d);
      } catch (e) { msg.textContent = e.message; }
    }
    drawPreview();
  }, true);
  // 附件先本地校验，发帖时才上传
  fileBtn.onclick = () => pickFile('.txt,.md,.epub,text/plain,text/markdown,application/epub+zip', fs => {
    for (const f of fs) {
      if (picks.length >= ATTACH_MAX) { msg.textContent = `最多 ${ATTACH_MAX} 个附件`; break; }
      const ext = (f.name.match(/\.([A-Za-z0-9]{1,10})$/) || [])[1]?.toLowerCase() || '';
      if (!ATTACH_RULES[ext]) { msg.textContent = '只支持 .txt / .md / .epub'; continue; }
      if (!f.size) { msg.textContent = '文件是空的'; continue; }
      if (f.size > ATTACH_RULES[ext]) { msg.textContent = `.${ext} 不能超过 ${Math.round(ATTACH_RULES[ext] / 1048576)}MB`; continue; }
      if (picks.some(x => x.name === f.name && x.size === f.size)) continue;
      picks.push({ file: f, name: f.name, ext, size: f.size });
    }
    drawPicks();
  }, true);
  more.onclick = async () => { page++; await load(true); };

  $app.querySelector('#composer').onsubmit = async e => {
    e.preventDefault();
    msg.textContent = '';
    const content = ta.value.trim();
    if (!content) { msg.textContent = '写点什么再发'; return; }
    if (!postBoard) { msg.textContent = '先选一个岛再发'; return; }
    const hadImages = imgs.length > 0;
    if (hadImages && !(state.coins > 0)) { msg.textContent = '鱼板币不够：带图发帖要 1 个 🍥，先去签到攒一点吧'; return; }
    send.disabled = true; msg.textContent = picks.length ? '上传附件…' : '发送中…';
    try {
      // 先传附件拿 id，再提交帖子
      const fileIds = [];
      for (let i = 0; i < picks.length; i++) {
        if (picks.length > 1) msg.textContent = `上传附件 ${i + 1}/${picks.length}…`;
        const up = await uploadPostFile(picks[i].file, picks[i].name);
        fileIds.push(up.id);
      }
      if (picks.length) msg.textContent = '发送中…';
      const r = await api('/api/posts', {
        method: 'POST',
        body: { content, board: postBoard, images: imgs.map(d => ({ type: 'image/jpeg', data: d })), files: fileIds },
      });
      const hadFiles = picks.length;
      ta.value = ''; imgs = []; picks = []; drawPreview(); drawPicks();
      cnt.textContent = '0/' + ta.maxLength;
      if (r.coins != null) {
        state.coins = r.coins;
        const nb = document.querySelector('nav a.coin-nav b');
        if (nb) nb.textContent = r.coins;
        const cb = $app.querySelector('#post-coins');
        if (cb) cb.textContent = r.coins;
      }
      // 换板块发的直接跳过去
      if (postBoard !== curBoard) { location.hash = '#/feed/' + postBoard; return; }
      page = 1; await load(false);
      msg.textContent = postBoard === 'sos'
        ? '已发出。管理员会尽快看到；如果你现在很危险，请马上打 12356 或 120 / 110。'
        : (hadFiles ? `已发布，带 ${hadFiles} 个附件` : (hadImages ? '已发布，消耗 1 🍥' : '已发布'));
    } catch (err) { msg.textContent = err.message; }
    finally { send.disabled = false; }
  };

  try { await load(false); } catch (e) { feedEl.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

/* GrapesJS 样式面板汉化：覆盖默认标签和取值文字 */
const GJS_ZH = {
  General: '通用', Dimension: '尺寸', Typography: '文字', Decorations: '装饰', Extra: '其他',
  Flex: '弹性布局', Grid: '网格布局',
  Display: '显示', Float: '浮动', Position: '定位', Top: '上', Right: '右', Bottom: '下', Left: '左',
  'Font family': '字体', Transform: '变换',
  Width: '宽度', Height: '高度', 'Max width': '最大宽度', 'Min width': '最小宽度',
  'Max height': '最大高度', 'Min height': '最小高度',
  Margin: '外边距', Padding: '内边距',
  Font: '字体', 'Font size': '字号', 'Font weight': '字重', 'Letter spacing': '字间距',
  Color: '颜色', 'Line height': '行高', 'Text align': '对齐', 'Text decoration': '文字装饰',
  'Text shadow': '文字阴影', 'Vertical align': '垂直对齐', Direction: '文字方向',
  'Background color': '背景色', 'Border radius': '圆角', Border: '边框', 'Box shadow': '阴影',
  Background: '背景', Opacity: '不透明度', Transition: '过渡',
  'Top Left': '左上角', 'Top Right': '右上角', 'Bottom Left': '左下角', 'Bottom Right': '右下角',
  Style: '样式', Property: '属性', Duration: '时长', 'Timing function': '缓动曲线', Delay: '延迟',
  X: 'X 偏移', Y: 'Y 偏移', Blur: '模糊', Spread: '扩散',
  Image: '图片', Repeat: '重复', Size: '大小', Attachment: '附着',
  'Flex direction': '主轴方向', 'Justify content': '主轴对齐', 'Align items': '交叉轴对齐',
  'Flex wrap': '换行', 'Align content': '多行对齐', Order: '排序',
  'Flex grow': '放大比例', 'Flex shrink': '收缩比例', 'Flex basis': '基准尺寸', 'Align self': '自身对齐',
  Layout: '布局', Type: '类型', Layer: '图层', Images: '图片', Classes: '类名', Selected: '已选',
  'Select an element before using Style Manager': '先选中一个组件，再调样式',
  '- State -': '- 状态 -', Hover: '悬停', Click: '点击', 'Even/Odd': '偶数/奇数',
  'Rotate X': '旋转 X', 'Rotate Y': '旋转 Y', 'Rotate Z': '旋转 Z',
  'Scale X': '缩放 X', 'Scale Y': '缩放 Y', 'Scale Z': '缩放 Z',
};

/* 属性取值的中文显示；写进 CSS 的仍是英文值 */
const GJS_PROP_ZH = {
  display: { block: '块级', inline: '行内', 'inline-block': '行内块', flex: '弹性', grid: '网格', none: '无', table: '表格', 'inline-flex': '行内弹性' },
  float: { none: '无', left: '左浮动', right: '右浮动' },
  position: { static: '静态', relative: '相对', absolute: '绝对', fixed: '固定', sticky: '粘性' },
  'text-align': { left: '居左', center: '居中', right: '居右', justify: '两端对齐', start: '起始', end: '末尾' },
  'flex-direction': { row: '横向', 'row-reverse': '反向横向', column: '纵向', 'column-reverse': '反向纵向' },
  'flex-wrap': { nowrap: '不换行', wrap: '换行', 'wrap-reverse': '反向换行' },
  'justify-content': {
    'flex-start': '起点对齐', 'flex-end': '终点对齐', center: '居中',
    'space-between': '两端分布', 'space-around': '环绕分布', 'space-evenly': '均匀分布', start: '起点', end: '终点',
  },
  'align-items': { 'flex-start': '起点对齐', 'flex-end': '终点对齐', center: '居中', baseline: '基线对齐', stretch: '拉伸', start: '起点', end: '终点' },
  'align-content': {
    'flex-start': '起点对齐', 'flex-end': '终点对齐', center: '居中',
    'space-between': '两端分布', 'space-around': '环绕分布', stretch: '拉伸',
  },
  'align-self': { auto: '自动', 'flex-start': '起点对齐', 'flex-end': '终点对齐', center: '居中', baseline: '基线对齐', stretch: '拉伸', start: '起点', end: '终点' },
  'border-style': { none: '无', solid: '实线', dotted: '点线', dashed: '虚线', double: '双线', groove: '凹槽', ridge: '凸起', inset: '内嵌', outset: '外嵌' },
  'font-weight': {
    Thin: '极细', 'Extra-Light': '特细', Light: '细体', Normal: '常规', Medium: '中等',
    'Semi-Bold': '半粗', Bold: '粗体', 'Extra-Bold': '特粗', 'Ultra-Bold': '极粗',
  },
};
const GJS_PH_ZH = { auto: '自动', none: '无', black: '黑色', normal: '常规', medium: '中等' };

/* 样式面板的可见文本直接替换：取值按所在属性行（gjs-sm-property__<属性名>）查表，避免 left 撞车 */
function zhStyleTree(root) {
  if (!root) return;
  const propOf = el => {
    const host = el && el.closest && el.closest('.gjs-sm-property');
    if (!host) return null;
    const m = /gjs-sm-property__([\w-]+)/.exec(host.className) || [];
    return m[1] || null;
  };
  const translate = () => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = n.nodeValue.trim();
      if (!t) continue;
      const p = n.parentElement;
      const map = GJS_PROP_ZH[propOf(p)];
      const inPicker = p && (p.closest('select') || p.closest('.gjs-radio-items'));
      if (inPicker && map && map[t]) { n.nodeValue = n.nodeValue.replace(t, map[t]); continue; }
      if (GJS_ZH[t]) n.nodeValue = n.nodeValue.replace(t, GJS_ZH[t]);
    }
    root.querySelectorAll('input[placeholder]').forEach(el => {
      const v = el.getAttribute('placeholder');
      if (GJS_PH_ZH[v]) el.setAttribute('placeholder', GJS_PH_ZH[v]);
    });
  };
  translate();
  try { new MutationObserver(translate).observe(root, { childList: true, subtree: true, characterData: true }); } catch {}
}

function applyGjsZh(ed) {
  try {
    const walk = p => {
      const lab = p.get && p.get('label');
      if (lab && GJS_ZH[lab]) p.set('label', GJS_ZH[lab]);
      const subs = p.get && p.get('properties');
      if (subs && subs.forEach) subs.forEach(walk);
    };
    ed.StyleManager.getSectors().forEach(sec => {
      const n = sec.get('name');
      if (GJS_ZH[n]) sec.set('name', GJS_ZH[n]);
      const props = sec.get('properties');
      if (props && props.forEach) props.forEach(walk);
    });
  } catch {}
}

async function viewMyHome() {
  if (!state.me) { location.hash = '#/login'; return; }
  if (window._gjsEditor) { try { window._gjsEditor.destroy(); } catch {} window._gjsEditor = null; }
  const d = await api('/api/me/home');
  const h = d.home;
  const label = { draft: '还没发布', pending: '已发布', approved: '已发布', rejected: '已被下架', hidden: '已被下架' }[h.status] || h.status;
  let mdText = h.md || '';

  document.body.classList.add('gjs-full-page');
  $app.innerHTML = `
    <div id="builder-pane" class="gjs-full">
      <header class="gjs-topbar">
        <a class="gjs-back" href="#/me" title="看我的主页">←</a>
        <span class="gjs-title">编辑我的主页</span>
        <span class="gjs-state">${label}${h.reason ? ' · ' + esc(h.reason) : ''}</span>
        <div class="gjs-tabs">
          <button type="button" id="tab-visual" class="on">可视化</button>
          <button type="button" id="tab-source">Markdown</button>
        </div>
        <div class="gjs-actions">
          <button type="button" class="gjs-btn" id="gj-blocks">组件</button>
          <button type="button" class="gjs-btn" id="gj-styles">样式</button>
          <span class="gjs-sep"></span>
          <button type="button" class="gjs-btn" id="gj-undo" title="撤销">↶</button>
          <button type="button" class="gjs-btn" id="gj-redo" title="重做">↷</button>
          <button type="button" class="gjs-btn" id="gj-img">上传图片</button>
          <button type="button" class="gjs-btn" id="gj-clear">清空</button>
          <button type="button" class="gjs-btn" id="gj-code">HTML/CSS</button>
          <button type="button" class="gjs-btn gjs-del" id="hdel">删除</button>
          <button type="button" class="gjs-save" id="gj-save">保存并发布</button>
        </div>
      </header>
      <div class="gjs-body">
        <aside id="drawer-blocks" class="gjs-drawer left">
          <div class="gjs-drawer-head"><b>组件</b><button type="button" data-close-drawer="blocks" title="收起">×</button></div>
          <p class="mini">点一下加到底部，也可以直接拖进画布。选中组件后，右边「样式」调字号 / 颜色 / 间距。</p>
          <div id="gjs-blocks"></div>
        </aside>
        <div class="gjs-canvas"><div id="gjs"></div></div>
        <aside id="drawer-styles" class="gjs-drawer right" hidden>
          <div class="gjs-drawer-head"><b>样式</b><button type="button" data-close-drawer="styles" title="收起">×</button></div>
          <div id="gjs-styles"></div>
        </aside>
      </div>
      <div id="source-pane" hidden>
        <div class="gjs-source-top">
          <span class="mini">Markdown 只在可视化页面为空时展示；两者都有时，公开页优先显示可视化页面。代码块写 html / js 仍会在沙盒里跑。</span>
        </div>
        <div class="home-editor">
          <div class="home-edit">
            <div class="hbtns">
              <button type="button" class="btn ghost small" id="ins-h2">标题</button>
              <button type="button" class="btn ghost small" id="ins-b">粗体</button>
              <button type="button" class="btn ghost small" id="ins-link">链接</button>
              <button type="button" class="btn ghost small" id="ins-img">图片链接</button>
              <button type="button" class="btn ghost small" id="hupl">上传图片</button>
              <button type="button" class="btn ghost small" id="ins-table">表格</button>
              <button type="button" class="btn ghost small" id="ins-html">HTML 块</button>
              <button type="button" class="btn ghost small" id="ins-js">JS 块</button>
              <input type="file" id="hfile" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
            </div>
            <textarea id="hmd" rows="22" spellcheck="false" placeholder="# 我的主页&#10;&#10;支持 **Markdown**、图片和 html/js 代码块。"></textarea>
          </div>
          <div>
            <div class="mini" style="margin-bottom:6px">实时预览（脚本在沙盒里跑；全页覆盖效果在发布后生效）</div>
            <div class="home-preview" id="hprev"></div>
          </div>
        </div>
      </div>
      <div class="gjs-msgbar"><span id="gj-msg"></span><span class="err" id="gj-err"></span></div>
    </div>`;

  const ta = $app.querySelector('#hmd');
  ta.value = mdText;
  const prev = $app.querySelector('#hprev');
  const msg = $app.querySelector('#gj-msg');
  const errEl = $app.querySelector('#gj-err');
  const paneV = $app.querySelector('#builder-pane');
  const paneS = $app.querySelector('#source-pane');
  const tabV = $app.querySelector('#tab-visual');
  const tabS = $app.querySelector('#tab-source');
  let tab = 'visual';

  let timer = 0;
  const drawPreview = () => {
    prev.innerHTML = ta.value.trim() ? renderMd(ta.value) : '<p class="muted">（空 = 没有 Markdown 内容）</p>';
    mountMd();
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(drawPreview, 150); };
  ta.oninput = later;

  const setTab = t => {
    tab = t;
    paneS.hidden = t !== 'source';
    tabV.classList.toggle('on', t === 'visual');
    tabV.classList.toggle('ghost', t !== 'visual');
    tabS.classList.toggle('on', t === 'source');
    tabS.classList.toggle('ghost', t !== 'source');
    if (t === 'visual' && window._gjsEditor) { try { window._gjsEditor.refresh(); } catch {} }
    if (t === 'source') { ta.value = mdText; drawPreview(); }
  };
  tabV.onclick = () => setTab('visual');
  tabS.onclick = () => setTab('source');

  const dBlocks = $app.querySelector('#drawer-blocks');
  const dStyles = $app.querySelector('#drawer-styles');
  const toggleDrawer = d => { d.hidden = !d.hidden; try { window._gjsEditor && window._gjsEditor.refresh(); } catch {} };
  $app.querySelector('#gj-blocks').onclick = () => toggleDrawer(dBlocks);
  $app.querySelector('#gj-styles').onclick = () => toggleDrawer(dStyles);
  $app.querySelectorAll('[data-close-drawer]').forEach(b => b.onclick = () => {
    (b.dataset.closeDrawer === 'blocks' ? dBlocks : dStyles).hidden = true;
    try { window._gjsEditor && window._gjsEditor.refresh(); } catch {}
  });

  const insert = text => {
    const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
    ta.value = ta.value.slice(0, a) + text + ta.value.slice(b);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = a + text.length;
    later();
  };
  $app.querySelector('#ins-h2').onclick = () => insert('\n## 小标题\n');
  $app.querySelector('#ins-b').onclick = () => insert('**粗体**');
  $app.querySelector('#ins-link').onclick = () => insert('[文字](https://)');
  $app.querySelector('#ins-img').onclick = () => insert('![说明](https://)');
  $app.querySelector('#ins-table').onclick = () => insert('\n| 列 A | 列 B |\n| --- | --- |\n| 1 | 2 |\n');
  $app.querySelector('#ins-html').onclick = () => insert('\n```html 260\n<button onclick="this.textContent=\'点了\'">点我</button>\n```\n');
  $app.querySelector('#ins-js').onclick = () => insert('\n```js\nconst app = document.getElementById("app");\napp.textContent = "脚本运行了";\n```\n');

  const file = $app.querySelector('#hfile');
  $app.querySelector('#hupl').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (!f) return;
    msg.textContent = '上传中…';
    try {
      const url = await uploadHomeImage(f);
      if (tab === 'source') insert(`\n![${f.name.replace(/\.[^.]+$/, '')}](${url})\n`);
      msg.textContent = '已上传：' + url;
    } catch (e) { msg.textContent = e.message; }
  };

  // 初始化编辑器
  try { await loadGjsAssets(); } catch (e) { errEl.textContent = e.message; return; }
  const ed = window.grapesjs.init({
    container: '#gjs',
    height: '100%',
    storageManager: false,
    panels: { defaults: [] },
    canvas: { styles: ['/gjs-base.css'] },
    assetManager: { assets: [], upload: false },
    i18n: {
      messages: {
        en: {
          assetManager: {
            addButton: '添加图片',
            inputPlh: '图片地址，例如 https://…/photo.jpg',
            modalTitle: '选择图片',
            uploadTitle: '把图片拖到这里，或点击选择文件',
          },
          traitManager: { empty: '先选中一个组件，再改它的设置', label: '组件设置' },
          selectorManager: { label: '样式类', selected: '已选', emptyState: '- 状态 -', states: { hover: '悬停', active: '点击', 'nth-of-type(2n)': '偶数/奇数' } },
          deviceManager: { device: '设备' },
          styleManager: { empty: '先选中一个组件，再调样式', layer: '图层', fileButton: '图片' },
          domComponents: { names: { '': '容器', wrapper: '页面', text: '文字', comment: '注释', image: '图片', video: '视频', label: '标签', link: '链接', map: '地图', table: '表格', row: '表格行', cell: '单元格' } },
        },
      },
    },
    deviceManager: { devices: [{ name: '桌面', width: '' }, { name: '手机', width: '390px', widthMedia: '480px' }] },
  });
  window._gjsEditor = ed;
  applyGjsZh(ed);
  ed.on('component:selected', () => {
    applyGjsZh(ed);
    if (!dStyles.hidden) return;
    if (window.innerWidth > 760) dStyles.hidden = false;
  });

  const bm = ed.BlockManager;
  const IMG_PH = "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='640' height='360'%3E%3Crect width='100%25' height='100%25' fill='%23f6eef7'/%3E%3Ccircle cx='320' cy='150' r='46' fill='%23e9cfe0'/%3E%3Ctext x='50%25' y='252' fill='%239b8fa6' font-size='20' text-anchor='middle'%3E图片%3C/text%3E%3C/svg%3E";
  bm.add('h1', { label: '大标题', category: '基础', content: '<h1 style="font-size:36px;line-height:1.3;margin:0 0 14px;font-family:\'Songti SC\',\'SimSun\',serif">在这里写标题</h1>' });
  bm.add('h2', { label: '小标题', category: '基础', content: '<h2 style="font-size:24px;line-height:1.35;margin:0 0 10px">小标题</h2>' });
  bm.add('text', { label: '正文', category: '基础', content: '<p style="font-size:16px;line-height:1.9;margin:0 0 14px">双击编辑这段文字，选中后右侧可以调字号、颜色、间距。</p>' });
  bm.add('quote', { label: '引用', category: '基础', content: '<blockquote class="ui-quote">写一句想说的话。</blockquote>' });
  bm.add('divider', { label: '分隔线', category: '基础', content: '<hr style="border:0;border-top:1px solid #eee;margin:28px 0">' });
  bm.add('spacer', { label: '留白', category: '基础', content: '<div style="height:36px"></div>' });
  bm.add('img', { label: '图片', category: '媒体', content: `<figure class="ui-fig"><img src="${IMG_PH}" alt="图片"><figcaption>图片说明</figcaption></figure>` });
  bm.add('gallery', { label: '三图相册', category: '媒体', content: `<div class="ui-gallery"><img src="${IMG_PH}" alt=""><img src="${IMG_PH}" alt=""><img src="${IMG_PH}" alt=""></div>` });
  bm.add('btn', { label: '按钮', category: '媒体', content: '<a class="ui-btn" href="#">按钮文字</a>' });
  bm.add('link', { label: '文字链接', category: '媒体', content: '<a class="ui-link" href="https://">链接文字 ↗</a>' });
  bm.add('cols', { label: '两栏', category: '布局', content: '<div class="ui-cols"><div class="ui-col"><h3 style="margin:0 0 6px">左栏</h3><p style="margin:0">左边的内容。</p></div><div class="ui-col"><h3 style="margin:0 0 6px">右栏</h3><p style="margin:0">右边的内容。</p></div></div>' });
  bm.add('card', { label: '卡片', category: '布局', content: '<div class="ui-card"><h3 style="margin:0 0 8px">卡片标题</h3><p style="margin:0">卡片里的文字，可以拖别的组件进来。</p></div>' });

  $app.querySelector('#gjs-blocks').appendChild(bm.render());
  $app.querySelector('#gjs-styles').appendChild(ed.StyleManager.render());
  zhStyleTree($app.querySelector('#gjs-styles'));
  // 点一下也能加：GrapesJS 默认只支持拖
  $app.querySelectorAll('#gjs-blocks .gjs-block').forEach(el => el.addEventListener('click', () => {
    const label = el.querySelector('.gjs-block-label')?.textContent.trim();
    const block = bm.getAll().find(b => String(b.get('label')).trim() === label);
    if (block) ed.addComponents(block.get('content'));
  }));

  let project = null;
  try { project = h.project ? JSON.parse(h.project) : null; } catch {}
  if (project && typeof project === 'object' && Array.isArray(project.pages)) ed.loadProjectData(project);
  else if (h.html) { ed.setComponents(h.html); ed.setStyle(h.css || ''); }
  else {
    ed.setComponents(`<div class="ui-page"><h1>你好，我是 ${esc(state.me.nickname || '')}</h1><p>这是我在 MTF群岛的个人主页。点左边的组件开始布置，也可以直接把组件拖进画布。</p><p><a class="ui-btn" href="#/">回群岛看看</a></p></div>`);
  }

  $app.querySelector('#gj-undo').onclick = () => ed.UndoManager.undo();
  $app.querySelector('#gj-redo').onclick = () => ed.UndoManager.redo();
  $app.querySelector('#gj-img').onclick = () => pickFile('image/*', async fs => {
    const f = fs[0]; if (!f) return;
    msg.textContent = '上传图片…';
    try {
      const url = await uploadHomeImage(f);
      ed.AssetManager.add({ src: url, name: f.name, type: 'image' });
      ed.addComponents(`<figure class="ui-fig"><img src="${url}" alt="${esc(f.name)}"><figcaption>${esc(f.name.replace(/\.[^.]+$/, ''))}</figcaption></figure>`);
      msg.textContent = '图片已加到画布底部，可拖到想放的位置';
    } catch (e) { msg.textContent = e.message; }
  });
  $app.querySelector('#gj-clear').onclick = async () => {
    if (!(await confirmBox('清空画布', '画布里的内容会全部清掉（还没保存），确定吗？', '清空'))) return;
    ed.DomComponents.clear();
    ed.Css.clear();
    msg.textContent = '画布已清空';
  };
  $app.querySelector('#gj-code').onclick = () => {
    const html = ed.getHtml(), css = ed.getCss();
    dialog(`<h3>导出的页面</h3><p class="mini">保存后公开页会按这份 HTML/CSS 渲染，脚本不会执行。</p>
      <label>HTML</label><textarea rows="7" readonly style="font-family:ui-monospace,Consolas,monospace;font-size:12px">${esc(html)}</textarea>
      <label>CSS</label><textarea rows="6" readonly style="font-family:ui-monospace,Consolas,monospace;font-size:12px">${esc(css)}</textarea>
      <div class="actions"><button class="btn" data-close>知道了</button></div>`);
  };

  $app.querySelector('#gj-save').onclick = async () => {
    msg.textContent = '保存中…';
    errEl.textContent = '';
    try {
      const html = ed.getHtml();
      const css = ed.getCss();
      const projectData = ed.getProjectData();
      const body = { md: ta.value };
      // 源码模式且原来没有可视化页：只存 Markdown，别带默认模板
      if (tab === 'visual' || h.html) body.builder = { html, css, project: projectData };
      await api('/api/me/home', { method: 'PUT', body });
      viewMyHome();
    } catch (e) { msg.textContent = ''; errEl.textContent = e.message; }
  };
  $app.querySelector('#hdel').onclick = async () => {
    if (!(await confirmBox('删除主页', '删除后主页内容和上传的图片都会消失，别人也看不到了。确定吗？', '删除'))) return;
    try {
      await api('/api/me/home', { method: 'DELETE' });
      if (window._gjsEditor) { try { window._gjsEditor.destroy(); } catch {} window._gjsEditor = null; }
      viewMyHome();
    } catch (e) { errEl.textContent = e.message; }
  };
  setTab('visual');
}

async function viewMe() {
  if (!state.me) { location.hash = '#/login'; return; }
  // 没过准入测试的新用户先回测试页；服务端记着「通过过」就不再拦
  if (!state.me.nickname && !state.gateToken && !state.me.gatePassed) { location.hash = '#/gate'; return; }
  if (!state.cities.length || !state.genders || !Object.keys(state.genders).length) {
    const d = await api('/api/profiles?page=1');
    state.cities = d.cities; state.intents = d.intents; state.genders = d.genders || {};
  }
  const m = state.me;
  const G = state.genders || {};
  const nowY = new Date().getFullYear();
  const status = !m.consented ? '资料还没提交' : m.reviewed ? '已通过审核，出现在群岛里' : '等待人工审核（一般一两天）';
  const LOGIN_LABEL = { email: '邮箱验证码', github: 'GitHub', google: 'Google', x: 'X (Twitter)', keycloak: '跨岛账号' };
  const loginList = (m.logins && m.logins.length) ? m.logins : ['email'];
  const loginText = loginList.map(k => LOGIN_LABEL[k] || k).join(' + ');
  const statePill = m.reviewed ? 'active' : (m.consented ? 'pending' : 'off');
  const seg = (name, cur) => `<div class="seg" data-seg="${name}">
    <button type="button" data-v="public" class="${cur !== 'hidden' ? 'on' : ''}">公开</button>
    <button type="button" data-v="hidden" class="${cur === 'hidden' ? 'on' : ''}">隐藏</button></div>`;
  const ySel = (id, cur, from = 1930) => {
    let h = '';
    for (let y = nowY; y >= from; y--) h += `<option value="${y}" ${String(cur) === String(y) ? 'selected' : ''}>${y}</option>`;
    return `<select id="${id}"><option value="">年</option>${h}</select>`;
  };
  const mSel = (id, cur) => `<select id="${id}"><option value="">月</option>${Array.from({ length: 12 }, (_, i) => {
    const v = String(i + 1).padStart(2, '0');
    return `<option value="${v}" ${cur === v ? 'selected' : ''}>${i + 1} 月</option>`;
  }).join('')}</select>`;
  const dSel = (id, cur) => `<select id="${id}"><option value="">日</option>${Array.from({ length: 31 }, (_, i) => {
    const v = String(i + 1).padStart(2, '0');
    return `<option value="${v}" ${cur === v ? 'selected' : ''}>${i + 1} 日</option>`;
  }).join('')}</select>`;
  const [bY, bM, bD] = (m.birthday || '').split('-');
  const [hY, hM] = (m.hrt_start || '').split('-');
  let album = m.album || [];

  // 加好友的硬门槛是「昵称 + 审核通过」（后端 friends.js sendRequest 只卡这两条），
  // 联系方式是软条件（没有它加上了也联系不到人），城市和「同意公开」不参与准入，已移除。
  const hasContact = (m.contacts && m.contacts.length) || !!m.contact_value;
  const frenReqs = [
    { ok: !!String(m.nickname || '').trim(), label: '昵称', hint: '别人看到的名字，最多 20 字' },
    { ok: hasContact, label: '至少一种联系方式', hint: '对方同意后才能互看' },
    { ok: !!m.reviewed, label: '资料审核通过', hint: '管理员人工审核，一般一两天' },
  ];
  const frenMissing = frenReqs.filter(r => !r.ok).map(r => r.label);

  $app.innerHTML = `
    <div class="pf-top"><div><h1>我的资料</h1><p class="mini">状态：<span class="pill ${statePill}">${status}</span></p>
      <p class="mini">我的 UID：<b class="uidnum">${esc(m.uid || '—')}</b> <button type="button" class="linkbtn" id="copyuid">复制</button> <span class="muted">加好友时把这个号给对方</span></p>
      <p class="mini">登录方式：${esc(loginText)}</p></div>
      <div class="pf-top-acts"><a class="btn ghost small" href="#/me/home">编辑我的主页</a> <a class="linkbtn" href="#/me">看我的主页</a></div></div>

    <section class="pf-card pf-gate" id="pf-friend-req">
      <div class="pf-head"><div class="pf-ico">✚</div><div class="pf-ttl"><b>加好友条件</b><span>下面这些资料是加好友的必填项，全部满足并过审后才能向别人发好友申请</span></div>
        <span class="pill ${frenMissing.length ? 'pending' : 'active'}">${frenMissing.length ? `还差 ${frenMissing.length} 项` : '已满足'}</span></div>
      <ul class="pf-reqs">${frenReqs.map(r => `<li class="${r.ok ? 'ok' : ''}"><i class="req-dot">${r.ok ? '✓' : ''}</i><span><b>${r.label}</b><small>${r.hint}</small></span></li>`).join('')}</ul>
      <p class="mini">${frenMissing.length ? `还差：${frenMissing.join('、')}。补齐后点「保存资料」，审核通过就能加好友。` : '条件都已经满足，去「好友」页按 UID 加好友吧。'}</p>
    </section>

    <form id="pf" class="pf-form" novalidate>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">🍥</div><div class="pf-ttl"><b>头像</b><span>点击上传，拖动缩放裁剪成方形</span></div></div>
        <div class="pf-avatar" id="avwrap" title="点击更换头像">${m.avatar_url ? `<img id="avimg" src="${esc(m.avatar_url)}" alt="头像">` : '<span class="pf-avatar-ph">＋</span>'}</div>
        <p class="mini">头像和资料一样发布前审核；换头像会重新送审。</p>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">🍥</div><div class="pf-ttl"><b>昵称</b><span>设置你希望其他人看到的名字，可以带数字、符号和表情</span></div></div>
        <input type="text" id="f-nickname" maxlength="20" value="${esc(m.nickname)}" placeholder="你的昵称（可以带 🍥🏳️‍⚧️ 这类表情）">
        <p class="mini">支持随时修改，最多 20 个字符；昵称不需要唯一，重复也没关系。</p>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">@</div><div class="pf-ttl"><b>用户名</b><span>${m.handle ? '已设定，不可更改' : '选填，设了就永久锁定'}</span></div>${m.handle ? '<span class="pill locked">🔒 已锁定</span>' : '<span class="mini">选填</span>'}</div>
        ${m.handle
          ? `<input type="text" id="f-handle" value="${esc(m.handle)}" readonly aria-readonly="true">
             <p class="mini">用户名一经设定就不能再改（昵称可以随时改）。主页地址：<code>/#/${esc(m.handle)}</code>，也可以直接用 <code>/Number/${esc(m.uid)}</code>。</p>`
          : `<details class="pf-handle-opt">
               <summary>想设一个再点开（不设也能保存，主页用 /Number/${esc(m.uid)}）</summary>
               <input type="text" id="f-handle" maxlength="20" placeholder="例如 yuki" autocomplete="off">
               <p class="mini">⚠️ 只能设置这一次，保存后永久锁定、不能更改，请想好再填。英文字母开头，3–20 位，只能用字母、数字、下划线；区分大小写；全站唯一。</p>
               <p class="mini">设置后主页地址是 <code>/#/用户名</code>；也可以直接用 <code>/Number/${esc(m.uid)}</code>。</p>
             </details>`}
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">♀</div><div class="pf-ttl"><b>性别</b><span>选择你希望展示的身份类型</span></div>${seg('gender', m.gender_vis)}</div>
        <select id="f-gender"><option value="">不填写</option>${Object.entries(G).map(([k, v]) => `<option value="${k}" ${m.gender === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">✎</div><div class="pf-ttl"><b>个人简介</b><span>简单介绍一下自己，让大家更好地认识你</span></div><span class="mini">选填</span></div>
        <textarea id="f-bio" maxlength="300" placeholder="例如：喜欢音乐、旅行和摄影，希望认识温柔有趣的朋友～">${esc(m.bio || '')}</textarea>
        <div class="pf-note-row"><span>分享你感兴趣的事，或希望认识什么样的朋友</span><span><span id="bio-n">${(m.bio || '').length}</span>/300</span></div>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">✳</div><div class="pf-ttl"><b>HRT 开始时间</b><span>记录开始激素替代治疗的时间</span></div>${seg('hrt', m.hrt_vis)}</div>
        <div class="row pf-date">${ySel('h-y', hY, 1975)}${mSel('h-m', hM)}</div>
        <p class="mini">默认公开。公开后其他用户能在你的资料页看到开始月份；可随时隐藏。</p>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">𝕏</div><div class="pf-ttl"><b>推特号</b><span>选填，可选择是否公开</span></div>${seg('twitter', m.twitter_vis)}</div>
        <input type="text" id="f-twitter" maxlength="16" value="${esc(m.twitter)}" placeholder="推特用户名（不含 @）">
        <p class="mini">隐藏时，其他用户不会在资料页看到你的推特号。</p>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">⌖</div><div class="pf-ttl"><b>位置</b><span>用于同城匹配</span></div></div>
        <select id="f-city"><option value="">选择省 / 直辖市</option>${state.cities.map(c => `<option value="${esc(c)}" ${c === m.city ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <div class="row"><input type="text" id="f-region" maxlength="20" value="${esc(m.region)}" placeholder="市，例如 杭州"><input type="text" id="f-district" maxlength="20" value="${esc(m.district)}" placeholder="区县（可选，不公开）"></div>
        <p class="mini">群岛和资料页只展示「省 · 市」；区县只用于匹配，不必公开。</p>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">▧</div><div class="pf-ttl"><b>相册</b><span>最多 9 张，可选择是否公开</span></div>${seg('album', m.album_vis)}</div>
        <div class="album" id="album"></div>
        <input type="file" id="alb-file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden>
        <div class="pf-note-row"><span id="alb-count">0 / 9 张</span><span>单张压缩后 ≤ 500KB，上传后重新审核</span></div>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">日</div><div class="pf-ttl"><b>出生日期</b><span>选择你的出生年月日</span></div>${seg('birthday', m.birthday_vis)}</div>
        <div class="row pf-date">${ySel('b-y', bY)}${mSel('b-m', bM)}${dSel('b-d', bD)}</div>
        <p class="mini">默认隐藏。公开后其他用户能在资料页看到；可随时切换。</p>
      </section>

      <section class="pf-card">
        <div class="pf-head"><div class="pf-ico">☎</div><div class="pf-ttl"><b>联系方式</b><span>只在双方同意后互看更安全</span></div></div>
        <div id="contact-rows"></div>
        <button type="button" class="btn ghost small" id="contact-add">＋ 再加一种联系方式</button>
        <select id="f-contact-vis">
          <option value="request" ${m.contact_visibility !== 'public' ? 'selected' : ''}>我同意后才显示（推荐）</option>
          <option value="public" ${m.contact_visibility === 'public' ? 'selected' : ''}>登录用户都能看</option>
        </select>
        <div class="pf-intents"><span class="mini">想找什么：</span>${Object.entries(state.intents).map(([k, v]) => `<label class="ck"><input type="checkbox" name="intent" value="${k}" ${(m.intent || []).includes(k) ? 'checked' : ''}>${v}</label>`).join('')}</div>
      </section>

      <div class="pf-save"><button class="btn" id="pfsave" type="submit">保存资料</button><span class="mini" id="pfmsg"></span></div>
      <div class="err" id="pfe"></div>
    </form>

    <h2>账号与隐私</h2>
    <div class="pf-card">
      <div class="pf-head"><div class="pf-ico">🔑</div><div class="pf-ttl"><b>登录方式</b><span>这个账号现在可以用这些方式登录</span></div></div>
      <div class="kv">${(() => {
        const LABEL = { email: '邮箱验证码', github: 'GitHub', google: 'Google', x: 'X (Twitter)', keycloak: '跨岛账号' };
        const list = (m.logins && m.logins.length) ? m.logins : ['email'];
        return list.map(k => `<b>${esc(LABEL[k] || k)}</b><span>${k === 'email' ? esc(m.email || '') : '已绑定'}</span>`).join('');
      })()}</div>
      <p class="mini">想再加一种登录方式？用要绑定的${SOCIAL_LABELS.filter(([k]) => !((state.cfg && state.cfg.socialHidden) || []).includes(k)).map(([, l]) => l).join(' / ')} 账号在首页登录一次即可（已验证的同邮箱自动算同一个账号）。</p>
    </div>
    <div class="pf-card">
      <div class="pf-head"><div class="pf-ico">⛨</div><div class="pf-ttl"><b>紧急下线联系方式</b><span>${m.panic ? '现在别人看不到你的联系方式' : '一键隐藏，立即生效'}</span></div></div>
      <p class="mini">邮箱：${esc(m.email || '')}</p>
      <button class="btn ${m.panic ? 'ghost' : 'danger'}" id="panic">${m.panic ? '恢复显示' : '立即隐藏联系方式'}</button>
      <p class="mini">点这个会同时把你的漂流瓶捞回来——不会出现「联系方式藏了、瓶子还在池子里」。</p>
    </div>

    <div class="pf-card">
      <div class="pf-head"><div class="pf-ico">◉</div><div class="pf-ttl"><b>谁看过我的联系方式</b><span>每周汇总，只你能看到</span></div></div>
      <p class="muted" id="cvstate">加载中…</p>
      <div id="cvlist"></div>
    </div>

    <div class="pf-card" id="twofa">
      <div class="pf-head"><div class="pf-ico">⌘</div><div class="pf-ttl"><b>二次验证</b><span>登录时多一道验证器验证</span></div></div>
      <p class="muted" id="tfstate">加载中…</p>
      <button class="btn ghost small" id="tfbtn" hidden></button>
    </div>

    <div class="pf-card">
      <div class="pf-head"><div class="pf-ico">⌫</div><div class="pf-ttl"><b>删除账号</b><span>资料、图片、申请记录和登录状态全部删掉，不能恢复</span></div></div>
      <button class="btn ghost" id="del">删除我的账号</button>
    </div>`;

  const msgEl = () => $app.querySelector('#pfmsg');

  const drawAlbum = () => {
    const box = $app.querySelector('#album');
    if (!box) return;
    box.innerHTML = album.map(a => `<div class="alb" data-id="${a.id}"><img src="${esc(a.url)}" alt="相册照片" loading="lazy"><button type="button" class="alb-x" data-del="${a.id}" title="删除">×</button></div>`).join('')
      + (album.length < 9 ? '<button type="button" class="alb-add" id="albadd"><i>＋</i><span>添加照片</span></button>' : '');
    const cnt = $app.querySelector('#alb-count');
    if (cnt) cnt.textContent = `${album.length} / 9 张`;
    const add = $app.querySelector('#albadd');
    if (add) add.onclick = () => $app.querySelector('#alb-file').click();
    box.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!(await confirmBox('删除照片', '从相册里删掉这张？', '删除'))) return;
      try {
        await api('/api/me/album/img/' + b.dataset.del, { method: 'DELETE' });
        album = album.filter(x => x.id !== b.dataset.del);
        drawAlbum();
      } catch (e) { msgEl().textContent = e.message; }
    });
  };
  drawAlbum();

  const af = $app.querySelector('#alb-file');
  af.onchange = async () => {
    const files = [...(af.files || [])];
    af.value = '';
    const room = 9 - album.length;
    if (files.length > room) msgEl().textContent = `相册还剩 ${room} 个位置，先传这些`;
    for (const f of files.slice(0, room)) {
      msgEl().textContent = '压缩并上传…';
      try {
        const data = await compressUpload(f, 1280);
        const r = await api('/api/me/album/img', { method: 'POST', body: { type: 'image/jpeg', data } });
        album.push({ id: r.id, url: r.url });
        drawAlbum();
        msgEl().textContent = '相册已更新，等审核通过后别人能看到';
      } catch (e) { msgEl().textContent = e.message; break; }
    }
  };

  const cu = $app.querySelector('#copyuid');
  if (cu) cu.onclick = () => copyText(m.uid, cu);

  $app.querySelector('#avwrap').onclick = () => pickFile('image/*', fs => {
    const f = fs[0];
    if (!f) return;
    openAvatarCropper(f, async data => {
      msgEl().textContent = '上传头像…';
      try {
        const r = await api('/api/me/avatar', { method: 'POST', body: { type: 'image/jpeg', data } });
        $app.querySelector('#avwrap').innerHTML = `<img id="avimg" src="${esc(r.url)}" alt="头像">`;
        msgEl().textContent = '头像已更新，等审核通过后别人才能看到新头像';
        loadMe();
      } catch (e) { msgEl().textContent = e.message; }
    });
  });

  // 最多 10 条；类型可选常见平台或自定义
  const cRows = $app.querySelector('#contact-rows');
  let contacts = (m.contacts && m.contacts.length) ? m.contacts.slice(0, 10)
    : [{ type: m.contact_type || 'qq', value: m.contact_value || '' }];
  const drawContacts = () => {
    cRows.innerHTML = contacts.map((c, i) => {
      const custom = !TYPE[c.type] && !!c.type;
      return `<div class="row contact-row">
      <select class="c-type" ${i === 0 ? 'id="f-contact-type"' : ''}>${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${(!custom && k === c.type) ? 'selected' : ''}>${v}</option>`).join('')}<option value="__custom" ${custom ? 'selected' : ''}>自定义…</option></select>
      <input type="text" class="c-name" maxlength="16" ${custom ? '' : 'hidden'} value="${custom ? esc(c.type) : ''}" placeholder="平台 / App 名">
      <input type="text" class="c-val" ${i === 0 ? 'id="f-contact"' : ''} maxlength="64" value="${esc(c.value || '')}" placeholder="账号 / 号码 / 用户名">
      ${contacts.length > 1 ? `<button type="button" class="c-del" data-i="${i}" title="删除">×</button>` : ''}
    </div>`;
    }).join('');
  };
  const collectContacts = () => [...cRows.querySelectorAll('.contact-row')].map(r => {
    const sel = r.querySelector('.c-type').value;
    const type = sel === '__custom' ? (r.querySelector('.c-name').value.trim() || 'other') : sel;
    return { type, value: r.querySelector('.c-val').value.trim() };
  });
  drawContacts();
  cRows.addEventListener('change', e => {
    const sel = e.target.closest('.c-type');
    if (!sel) return;
    const name = sel.closest('.contact-row').querySelector('.c-name');
    const custom = sel.value === '__custom';
    name.hidden = !custom;
    if (custom) name.focus();
  });
  $app.querySelector('#contact-add').onclick = () => {
    if (contacts.length >= 10) { msgEl().textContent = '最多添加 10 种联系方式'; return; }
    contacts = collectContacts();
    contacts.push({ type: 'wechat', value: '' });
    drawContacts();
  };
  cRows.addEventListener('click', e => {
    const b = e.target.closest('.c-del');
    if (!b) return;
    contacts = collectContacts();
    contacts.splice(Number(b.dataset.i), 1);
    drawContacts();
  });

  const bioEl = $app.querySelector('#f-bio');
  bioEl.oninput = () => { const n = $app.querySelector('#bio-n'); if (n) n.textContent = bioEl.value.length; };

  $app.querySelectorAll('.seg').forEach(sg => {
    sg.addEventListener('click', e => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      sg.querySelectorAll('button[data-v]').forEach(x => x.classList.toggle('on', x === b));
    });
  });

  const val = id => { const el = $app.querySelector('#' + id); return el ? el.value : ''; };
  const segv = name => $app.querySelector(`[data-seg="${name}"] .on`).dataset.v;

  // #pfe 在表单最底部，出错时如果用户停在上面几屏，等于什么都没发生。
  // 统一走这里：写文字 + 滚到可见 + 需要时聚焦/高亮出问题的那一块。
  const showPfErr = (text, focusSel) => {
    const el = $app.querySelector('#pfe');
    if (el) {
      el.textContent = text;
      try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { el.scrollIntoView(); }
    }
    msgEl().textContent = '';
    if (focusSel) {
      const f = $app.querySelector('#' + focusSel);
      if (f) {
        try { f.focus({ preventScroll: true }); } catch { f.focus(); }
        const card = f.closest('.pf-card');
        if (card) {
          card.classList.add('pf-bad');
          setTimeout(() => card.classList.remove('pf-bad'), 1600);
        }
      }
    }
  };

  $app.querySelector('#pf').onsubmit = async e => {
    e.preventDefault();
    const pfe = $app.querySelector('#pfe');
    pfe.textContent = '';
    const nickname = val('f-nickname').trim();
    if (!nickname) { showPfErr('起个昵称吧', 'f-nickname'); return; }
    // 用户名是选填：没填就留空，主页走 /Number/<uid>。设了才锁死、才校验格式。
    const handle = val('f-handle').trim();
    if (!m.handle && handle && !/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(handle)) {
      showPfErr('用户名要以英文字母开头，3–20 位，只能用字母、数字、下划线；不想设就留空', 'f-handle');
      return;
    }
    const bYv = val('b-y'), bMv = val('b-m'), bDv = val('b-d');
    if ((bYv || bMv || bDv) && !(bYv && bMv && bDv)) { showPfErr('出生日期要选完整的年、月、日', 'b-y'); return; }
    // 城市/同意条款不是保存的硬要求，只影响加好友（前端不再拦，交给顶部卡片提示）
    const hYv = val('h-y'), hMv = val('h-m');
    if ((hYv || hMv) && !(hYv && hMv)) { showPfErr('HRT 开始时间要选到年月', 'h-y'); return; }
    const body = {
      nickname, handle, city: val('f-city'), region: val('f-region').trim(), district: val('f-district').trim(),
      gender: val('f-gender'), gender_vis: segv('gender'),
      bio: val('f-bio'), hrt_start: hYv && hMv ? `${hYv}-${hMv}` : '', hrt_vis: segv('hrt'),
      twitter: val('f-twitter').trim().replace(/^@+/, ''), twitter_vis: segv('twitter'),
      birthday: bYv && bMv && bDv ? `${bYv}-${bMv}-${bDv}` : '', birthday_vis: segv('birthday'),
      album_vis: segv('album'),
      contacts: collectContacts().filter(c => c.value),
      contact_visibility: val('f-contact-vis'),
      intent: [...$app.querySelectorAll('[name=intent]:checked')].map(x => x.value),
    };
    // 首次保存带上准入令牌，后端还会再校验
    if (!m.nickname && state.gateToken) body.gate = state.gateToken;
    if (!m.consented) {
      const ok = await confirmBox('公开前确认一下',
        '你的昵称、城市和资料会展示给本站登录用户；性别、生日、HRT、推特、相册按你上面的「公开/隐藏」设置展示，联系方式按你选择的方式展示。这些都属于敏感个人信息，你可以随时隐藏或删除。同意吗？', '同意并保存');
      if (!ok) return;
      body.consent = true;
    }
    msgEl().textContent = '保存中…';
    try {
      const r = await api('/api/me/profile', { method: 'PUT', body });
      await loadMe();
      pfe.textContent = '';
      msgEl().textContent = r.reviewed ? '已保存' : '已保存，等审核通过后出现在群岛里';
    } catch (err) {
      // 令牌过期，清掉后回测试页重答
      if (err.status === 403) {
        state.gateToken = '';
        state.gateTheme = '';
        try { sessionStorage.removeItem('gateToken'); sessionStorage.removeItem('gateTheme'); } catch {}
        location.hash = '#/gate';
        return;
      }
      msgEl().textContent = '';
      showPfErr(err.message || '保存失败，稍后再试');
    }
  };

  $app.querySelector('#panic').onclick = async () => {
    await api('/api/me/panic', { method: 'POST', body: { on: !m.panic } });
    await loadMe(); viewMe();
  };

  // 谁看过我的联系方式：单向透明，只给被看的人看。
  (async () => {
    const st = $app.querySelector('#cvstate'), list = $app.querySelector('#cvlist');
    if (!st || !list) return;
    try {
      const v = await api('/api/me/contact-views');
      st.textContent = v.week
        ? `这一周有 ${v.week} 个人看过你的联系方式。`
        : '这一周还没有人看过你的联系方式。';
      if (!(v.list || []).length) return;
      list.innerHTML = v.list.slice(0, 20).map(x => `<div class="cv-row">
        ${x.avatar ? `<img class="cv-av" src="${esc(x.avatar)}" alt="">` : `<span class="cv-av">${esc((x.nickname || '?').slice(0, 1))}</span>`}
        <span class="cv-name">${esc(x.nickname || '——')}${x.city ? ` · ${esc(x.city)}` : ''}</span>
        <span class="mini">${timeAgo(x.at)}</span>
      </div>`).join('');
    } catch (e) {
      st.textContent = e.message;
    }
  })();
  const loadTwofa = async () => {
    const box = $app.querySelector('#twofa');
    if (!box) return;
    const st = box.querySelector('#tfstate'), btn = box.querySelector('#tfbtn');
    try {
      const s = await api('/api/me/2fa');
      if (s.enabled) {
        st.textContent = '已绑定。以后登录除了邮箱验证码，还要输验证器里的 6 位码。';
        btn.textContent = '关闭二次验证'; btn.hidden = false;
        btn.onclick = () => {
          dialog(`<h3>关闭二次验证</h3>
            <p class="muted">输入验证器里当前的 6 位码确认。</p>
            <label>验证器里的 6 位码</label><input id="dcode" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
            <div class="err" id="de"></div>
            <div class="actions"><button class="btn ghost" data-close>取消</button><button class="btn" id="dok">关闭</button></div>`, d => {
            d.querySelector('#dok').onclick = async () => {
              try { await api('/api/me/2fa/disable', { method: 'POST', body: { code: d.querySelector('#dcode').value.trim() } }); $dlg.close(); loadTwofa(); }
              catch (e) { d.querySelector('#de').textContent = e.message; }
            };
          });
        };
      } else {
        st.textContent = '没绑定。绑定后登录要多输一次验证器里的 6 位码，邮箱被盗也进不来。';
        btn.textContent = '绑定验证器'; btn.hidden = false;
        btn.onclick = async () => {
          try {
            const s2 = await api('/api/me/2fa/setup', { method: 'POST' });
            dialog(`<h3>绑定验证器</h3>
              <p class="muted">用验证器 App（Google Authenticator、Aegis、1Password 等）扫下面的二维码，扫完输入它显示的 6 位码。</p>
              <div class="qrbox" id="qrbox"></div>
              <details class="qr-alt"><summary>扫码不方便？手动输入密钥 / 打开链接</summary>
                <p><code class="secret">${esc(s2.secret)}</code></p>
                <p class="mini muted" style="word-break:break-all">${esc(s2.uri)}</p>
              </details>
              <label>验证器里的 6 位码</label><input id="ecode" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
              <div class="err" id="ee"></div>
              <div class="actions"><button class="btn ghost" data-close>取消</button><button class="btn" id="eok">确认绑定</button></div>`, d => {
              const qr = qrSvg(s2.uri);
              const box = d.querySelector('#qrbox');
              if (qr) box.innerHTML = qr;
              else { box.className = 'qrbox qr-fail'; box.textContent = '二维码生成失败（脚本没加载），请用下面的密钥手动添加。'; }
              d.querySelector('#ecode').focus();
              d.querySelector('#eok').onclick = async () => {
                try { await api('/api/me/2fa/enable', { method: 'POST', body: { code: d.querySelector('#ecode').value.trim() } }); $dlg.close(); loadTwofa(); }
                catch (e) { d.querySelector('#ee').textContent = e.message; }
              };
            });
          } catch (e) { st.textContent = e.message; }
        };
      }
    } catch (e) { st.textContent = e.message; }
  };
  loadTwofa();

  $app.querySelector('#del').onclick = async () => {
    if (!(await confirmBox('删除账号', '真的删掉吗？这一步不能撤销。', '删除'))) return;
    await api('/api/me', { method: 'DELETE' });
    state.me = null; location.hash = '#/'; route();
  };
}

/* ---------- 申请 ---------- */
async function viewRequests() {
  if (!state.me) { location.hash = '#/login'; return; }
  const d = await api('/api/contact-requests');
  const st = { pending: '等待中', approved: '已同意', rejected: '已拒绝' };
  const inc = d.incoming.map(r => `
    <div class="req" data-id="${r.id}">
      <strong>${esc(r.nickname)}</strong><span class="muted">${esc(r.city)}</span>
      ${r.status === 'pending'
        ? `<span class="st"><button class="btn" data-ok="1">同意</button> <button class="btn ghost" data-ok="0">拒绝</button></span>`
        : `<span class="st">${st[r.status]}</span>`}
      ${r.message ? `<div class="msg">“${esc(r.message)}”</div>` : ''}
    </div>`).join('');
  const out = d.outgoing.map(r => `
    <div class="req"><strong>${esc(r.nickname)}</strong><span class="muted">${esc(r.city)}</span><span class="st">${st[r.status]}</span></div>`).join('');
  $app.innerHTML = `
    <h1>申请</h1>
    <h2>别人发给我的</h2>${inc || '<p class="muted">暂时没有。</p>'}
    <h2>我发出的</h2>${out || '<p class="muted">还没发过。</p>'}
    <p class="muted"><small>同意之后你们能在群岛里互相看到联系方式。拿不准的就拒绝，对方不会知道原因。</small></p>`;
  $app.querySelectorAll('[data-ok]').forEach(b => b.onclick = async () => {
    const id = b.closest('.req').dataset.id;
    await api(`/api/contact-requests/${id}/decide`, { method: 'POST', body: { approve: b.dataset.ok === '1' } });
    viewRequests();
  });
}

/* ---------- 工单 ---------- */
const TICKET_CAT = { feedback: '反馈', bug: '故障上报', appeal: '申诉', suggest: '建议', other: '其他' };
const TICKET_ST = { open: '待处理', working: '处理中', resolved: '已解决', closed: '已关闭' };
const tkPill = st => `<span class="pill ${st === 'resolved' ? 'active' : st === 'open' ? 'pending' : ''}">${TICKET_ST[st] || st}</span>`;

// 工单配图：最多 3 张，返回 { list, render }
function tkPickImages(imgsBox, pickBtn) {
  const list = [];
  const render = () => {
    imgsBox.hidden = !list.length;
    imgsBox.innerHTML = list.map((im, i) => `<span class="tn-img">
      <img src="data:${im.type};base64,${im.data}" alt="配图 ${i + 1}">
      <button type="button" class="tn-img-del" data-del="${i}" aria-label="删掉这张图">×</button></span>`).join('');
    imgsBox.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { list.splice(Number(b.dataset.del), 1); render(); });
  };
  pickBtn.onclick = () => pickFile('image/*', async fs => {
    for (const f of fs) {
      if (list.length >= 3) { siteAlert('一张工单最多 3 张配图'); break; }
      try { list.push({ type: 'image/jpeg', data: await compressUpload(f, 1100) }); }
      catch (e) { siteAlert(e.message); }
    }
    render();
  }, true);
  return { list, render };
}

const tkMsgImages = m => (m.images || []).map(im =>
  `<a class="tk-shot" href="${esc(im.url)}" target="_blank" rel="noopener"><img src="${esc(im.url)}" alt="工单配图" loading="lazy"></a>`).join('');

async function viewTickets() {
  if (!state.me) { location.hash = '#/login'; return; }
  let d;
  try { d = await api('/api/tickets'); } catch (e) { $app.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const cats = Object.entries(d.categories || TICKET_CAT);
  const rows = (d.items || []).map(t => `
    <a class="ticket-row" href="#/tickets/${t.id}">
      <span class="tr-top">${tkPill(t.status)}<b>${esc(t.title)}</b>${t.unread ? `<span class="badge">${t.unread}</span>` : ''}</span>
      <span class="mini">${esc(TICKET_CAT[t.category] || t.category)} · 更新于 ${timeAgo(t.updated_at)}</span>
    </a>`).join('');
  const blk = d.blocked && d.blocked.active ? d.blocked : null;
  const formHtml = blk
    ? `<div class="callout bad"><b>你的工单功能已被管理员关闭${blk.permanent ? '（永久）' : `，还有 ${blk.daysLeft} 天`}。</b>这段时间不能提交新工单或回复；已经开过的工单还可以查看。</div>`
    : `<div class="ticket-new">
      <div class="tn-head"><b>开新工单</b><span class="mini">标题 60 字内、内容 2000 字内、配图最多 3 张</span></div>
      <div class="tn-row">
        <select id="tk-cat" aria-label="工单类别">${cats.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
        <input id="tk-title" type="text" maxlength="60" placeholder="标题：一句话说清（60 字内）">
      </div>
      <textarea id="tk-body" maxlength="2000" placeholder="详细说说发生了什么、想要什么结果（2000 字内）"></textarea>
      <div class="tn-imgs" id="tk-imgs" hidden></div>
      <div class="tn-foot">
        <span class="mini" id="tk-count">0/2000</span>
        <span class="tn-btns"><button type="button" class="btn ghost small" id="tk-pick">＋ 配图</button><button class="btn" id="tk-send">提交工单</button></span>
      </div>
      <div class="err" id="tk-err"></div>
    </div>`;
  $app.innerHTML = `
    <h1>工单</h1>
    <p class="muted">遇到问题、想申诉、有建议，开一张工单，管理员看到会在这里回复；回复的未读数会出现在导航「工单」的角标上。截图可以配在工单里，最多 3 张。</p>
    ${formHtml}
    <h2>我的工单${d.open ? `（进行中 ${d.open}）` : ''}</h2>
    ${rows || '<div class="empty">还没有工单。遇到问题、想申诉、有建议，就在上面开一张。</div>'}`;
  if (blk) return;
  const picker = tkPickImages($app.querySelector('#tk-imgs'), $app.querySelector('#tk-pick'));
  const ta = $app.querySelector('#tk-body');
  ta.oninput = () => { $app.querySelector('#tk-count').textContent = `${ta.value.length}/2000`; };
  $app.querySelector('#tk-send').onclick = async () => {
    const ge = $app.querySelector('#tk-err');
    ge.textContent = '';
    const title = $app.querySelector('#tk-title').value.trim();
    const body = ta.value.trim();
    if (!title) { ge.textContent = '标题不能空'; return; }
    if (!body) { ge.textContent = '把情况写清楚再提交'; return; }
    const btn = $app.querySelector('#tk-send');
    btn.disabled = true;
    try {
      const r = await api('/api/tickets', {
        method: 'POST',
        body: { category: $app.querySelector('#tk-cat').value, title, body, images: picker.list.map(im => ({ type: im.type, data: im.data })) },
      });
      location.hash = '#/tickets/' + r.id;
    } catch (e) { ge.textContent = e.message; btn.disabled = false; }
  };
}

async function viewTicketDetail(id) {
  if (!state.me) { location.hash = '#/login'; return; }
  let d;
  try { d = await api('/api/tickets/' + encodeURIComponent(id)); }
  catch (e) { $app.innerHTML = msgPage(e.message, '这个工单不存在，或者不是你的。'); return; }
  // 打开就同步未读角标，不等下一次路由
  try {
    const un = await api('/api/tickets/unread');
    const a = $nav.querySelector('a[href="#/tickets"]');
    if (a) { a.querySelector('.badge')?.remove(); if (un.n) a.insertAdjacentHTML('beforeend', `<span class="badge">${un.n}</span>`); }
  } catch {}
  const t = d.ticket;
  const closed = t.status === 'closed';
  const msgs = (d.messages || []).map(m => `
    <div class="tmsg ${m.author_type}">
      <div class="tm-head">${m.author_type === 'admin' ? '管理员' : '我'} · ${timeAgo(m.created_at)}</div>
      <div class="tm-body">${esc(m.body)}</div>
      ${m.images && m.images.length ? `<div class="tm-imgs">${tkMsgImages(m)}</div>` : ''}
    </div>`).join('');
  $app.innerHTML = `
    <p><a class="linkbtn" href="#/tickets">← 返回工单</a></p>
    <h1>${esc(t.title)}</h1>
    <p class="mini">${tkPill(t.status)} ${esc(TICKET_CAT[t.category] || t.category)} · 提交于 ${timeAgo(t.created_at)}${t.handled_at ? ` · 管理员处理于 ${timeAgo(t.handled_at)}` : ''}</p>
    <div class="ticket-thread">${msgs || '<p class="muted">没有消息。</p>'}</div>
    ${closed ? '<div class="callout">这张工单已经关闭。还有问题的话，回上一页新开一张。</div>' : `
    <div class="ticket-new">
      <textarea id="tk-reply" maxlength="2000" placeholder="继续补充（2000 字内）"></textarea>
      <div class="tn-imgs" id="tk-rimgs" hidden></div>
      <div class="tn-foot">
        <span class="mini" id="tk-rcount">0/2000</span>
        <span class="tn-btns"><button type="button" class="btn ghost small" id="tk-rpick">＋ 配图</button><button class="btn" id="tk-send">回复</button></span>
      </div>
      <div class="err" id="tk-err"></div>
    </div>
    <p class="mini"><button class="linkbtn" id="tk-close">问题解决了，关闭这张工单</button></p>`}`;
  if (!closed) {
    const picker = tkPickImages($app.querySelector('#tk-rimgs'), $app.querySelector('#tk-rpick'));
    const ta = $app.querySelector('#tk-reply');
    ta.oninput = () => { $app.querySelector('#tk-rcount').textContent = `${ta.value.length}/2000`; };
    $app.querySelector('#tk-send').onclick = async () => {
      const ge = $app.querySelector('#tk-err');
      const body = ta.value.trim();
      if (!body) { ge.textContent = '写点内容再回复'; return; }
      try {
        await api('/api/tickets/' + encodeURIComponent(id) + '/messages', {
          method: 'POST',
          body: { body, images: picker.list.map(im => ({ type: im.type, data: im.data })) },
        });
        viewTicketDetail(id);
      } catch (e) { ge.textContent = e.message; }
    };
    $app.querySelector('#tk-close').onclick = async () => {
      if (!(await confirmBox('关闭工单', '关闭后不能再回复；还有问题就新开一张。', '关闭'))) return;
      try { await api('/api/tickets/' + encodeURIComponent(id) + '/close', { method: 'POST', body: {} }); viewTickets(); }
      catch (e) { siteAlert(e.message); }
    };
  }
}

/* ---------- 好友 ---------- */
async function viewFriends() {
  if (!state.me) { location.hash = '#/login'; return; }
  let d;
  try { d = await api('/api/friends'); } catch (e) { $app.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const av = u => u.avatar ? `<img class="av" src="${esc(u.avatar)}" alt="">` : `<span class="av ph">${esc((u.nickname || '?').slice(0, 1))}</span>`;
  const inc = d.incoming.map(r => `
    <div class="friend-req" data-req="${r.req_id}">
      ${av(r)}
      <div class="fr-main"><b>${esc(r.nickname)}</b><span class="mini">${esc(r.city || '')}</span>
        ${r.message ? `<div class="msg">“${esc(r.message)}”</div>` : ''}</div>
      <span class="fr-acts"><button class="btn small" data-fok="1">同意</button><button class="btn ghost small" data-fok="0">拒绝</button></span>
    </div>`).join('');
  const out = d.outgoing.map(r => `
    <div class="friend-req">
      ${av(r)}
      <div class="fr-main"><b>${esc(r.nickname)}</b><span class="mini">${esc(r.city || '')}</span></div>
      <span class="st muted">${r.status === 'pending' ? '等待对方同意' : '对方没有同意'}</span>
    </div>`).join('');
  const friends = d.friends.map(f => `
    <div class="friend-card" data-id="${f.id}">
      ${av(f)}
      <div class="fc-main"><b>${esc(f.nickname)}</b><span class="mini">${esc(f.city || '')}${f.offline ? ' · 暂时隐藏了联系方式' : ''}</span></div>
      <div class="fc-acts"><button class="btn small" data-dm="${f.id}">私信</button>
        <a class="linkbtn" href="#/u/${f.id}">主页</a>
        <button class="linkbtn" data-rm="${f.id}">移除</button></div>
    </div>`).join('');
  const hasAny = d.incoming.length || d.outgoing.length || d.friends.length;
  $app.innerHTML = `
    <div class="friends-head"><div><h1>好友</h1><p class="mini muted">好友之间才能私信；移除好友后旧对话还能看，但不能再发消息。</p></div>
      <button class="btn ghost small" id="friend-add">＋ 按 UID 加好友</button></div>
    ${hasAny ? '' : '<div class="empty">还没有好友。点右上角「按 UID 加好友」，或去群岛里找人。</div>'}
    ${d.incoming.length ? `<h2>收到的申请 <span class="badge">${d.incoming.length}</span></h2>${inc}` : ''}
    ${out ? `<h2>我发出的</h2>${out}` : ''}
    ${friends ? `<h2>我的好友（${d.friends.length}）</h2><div class="friends-grid">${friends}</div>` : ''}`;
  $app.querySelector('#friend-add').onclick = openFriendDialog;
  $app.querySelectorAll('[data-fok]').forEach(b => b.onclick = async () => {
    const req = b.closest('.friend-req').dataset.req;
    try {
      await api(`/api/friend-requests/${req}/decide`, { method: 'POST', body: { approve: b.dataset.fok === '1' } });
      route(); // 重新走路由，顺便把导航上的好友角标刷新掉
    } catch (e) { siteAlert(e.message); }
  });
  $app.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
    const id = b.dataset.rm;
    if (!(await confirmBox('移除好友', '移除后你们就不能再私信了，对方也会从你的好友列表消失。', '移除'))) return;
    try { await api('/api/friends/' + id, { method: 'DELETE' }); viewFriends(); } catch (e) { siteAlert(e.message); }
  });
  $app.querySelectorAll('[data-dm]').forEach(b => b.onclick = () => doDM(b.dataset.dm));
}

/* ---------- 鱼板币 ---------- */
async function viewCoins() {
  if (!state.me) { location.hash = '#/login'; return; }
  const d = await api('/api/me/coins');
  state.coins = d.coins;
  $app.innerHTML = `
    <div class="pf-top"><div><h1>鱼板币 ${d.icon}</h1>
      <p class="mini">站内积分 · 新用户初始 ${d.start} 个 · 每天签到 +${d.gain}</p></div></div>
    <div class="coin-card">
      <div class="coin-bal"><span class="coin-ico">${d.icon}</span><b id="coinnum">${d.coins}</b><span class="coin-unit">${esc(d.name)}</span></div>
      <div class="coin-acts"><button class="btn" id="coincheck"${d.checked ? ' disabled' : ''}>${d.checked ? '今天已签到' : `今日签到 +${d.gain}`}</button></div>
    </div>
    <h2>流水</h2>
    ${d.txns.length ? `<div class="coin-list">${d.txns.map(t => `
      <div class="coin-row">
        <span class="coin-why">${esc(t.label)}</span>
        <span class="coin-when">${esc(timeAgo(t.at))}</span>
        <span class="coin-delta ${t.delta > 0 ? 'up' : 'down'}">${t.delta > 0 ? '+' : ''}${t.delta}</span>
        <span class="coin-b2">余额 ${t.balance}</span>
      </div>`).join('')}</div>`
      : '<p class="muted">还没有流水。</p>'}`;
  const btn = $app.querySelector('#coincheck');
  if (btn && !d.checked) btn.onclick = async () => {
    btn.disabled = true;
    try {
      const r = await api('/api/me/coins/checkin', { method: 'POST' });
      state.coins = r.coins;
      route();
    } catch (e) { btn.disabled = false; siteAlert(e.message); }
  };
}

/* ---------- 路由 ---------- */
// 路由出错时的提示页：实底卡片，别让字飘在彩色背景上
function msgPage(text, sub = '') {
  return `<div class="page-msg">
    <p class="err">${esc(text)}</p>
    ${sub ? `<p class="pm-sub">${esc(sub)}</p>` : ''}
    <p class="pm-act"><a class="btn ghost" href="#/">回群岛</a></p>
  </div>`;
}

async function route() {
  imStop();
  document.body.classList.remove('gjs-full-page');
  const h = location.hash || '#/';
  // 站点公告：后台设置里改，每页顶部显示
  const banner = document.getElementById('banner');
  if (banner) {
    const n = state.cfg && state.cfg.notice;
    banner.hidden = !n;
    if (n) banner.innerHTML = `<p class="notice">${esc(n)}</p>`;
  }
  let pending = 0, unread = 0, fpend = 0, tunread = 0;
  if (state.me) {
    try { pending = (await api('/api/contact-requests')).incoming.filter(r => r.status === 'pending').length; } catch {}
    try { unread = (await api('/api/im/unread')).unread || 0; } catch {}
    try { fpend = (await api('/api/friends')).incoming.length; } catch {}
    try { state.coins = (await api('/api/me/coins')).coins; } catch {}
    try { tunread = (await api('/api/tickets/unread')).n || 0; } catch {}
  }
  renderNav(pending, unread, fpend, state.coins, tunread);
  try {
    const [hpath, hquery] = h.split('?');
    if (hpath === '#/login') viewLogin(new URLSearchParams(hquery || ''));
    else if (hpath === '#/register') viewRegister(new URLSearchParams(hquery || ''));
    else if (h === '#/signup') await viewSignup();
    else if (h === '#/gate') await viewGate();
    else if (h === '#/coins') await viewCoins();
    else if (h === '#/feed' || h.startsWith('#/feed/')) await viewFeed();
    else if (h === '#/meet') viewMeet();
    else if (h === '#/im') await viewIM();
    else if (h === '#/friends') await viewFriends();
    else if (h === '#/requests') await viewRequests();
    else if (h === '#/tickets') await viewTickets();
    else if (h.startsWith('#/tickets/')) await viewTicketDetail(h.slice(10));
    else if (/^#\/im\/[a-f0-9]{32}$/.test(h)) await viewIM(h.slice(5));
    else if (h === '#/quiz') await viewQuiz();
    else if (h === '#/anime') viewAnime();
    else if (h === '#/me') {
      if (!state.me) { location.hash = '#/login'; return; }
      await viewUserHome(state.me.id);
    }
    else if (h === '#/me/edit') await viewMe();
    else if (h === '#/me/home') await viewMyHome();
    else if (h.startsWith('#/u/')) await viewUserHome(h.slice(4));
    else if (h === '#/Number/me') {
      if (!state.me) { location.hash = '#/login'; return; }
      try { history.replaceState(null, '', '#/me'); } catch {}
      await viewUserHome(state.me.id);
    }
    else if (h.startsWith('#/Number/')) {
      try {
        const r = await api('/api/lookup?uid=' + encodeURIComponent(h.slice(9)));
        await viewUserHome(r.id);
      } catch (e) {
        $app.innerHTML = msgPage(e.message);
      }
    }
    else if (/^#\/[A-Za-z][A-Za-z0-9_]{2,19}$/.test(h)) {
      // 用户名主页；放在所有固定路由之后
      try {
        const r = await api('/api/lookup?handle=' + encodeURIComponent(h.slice(2)));
        await viewUserHome(r.id);
      } catch {
        $app.innerHTML = msgPage('没有找到这个用户名', '检查一下地址，或者回群岛看看。');
      }
    }
    else if (/^#\/\d{1,12}$/.test(h)) {
      // 直接输数字当 UID
      location.hash = '#/Number/' + h.slice(2);
    }
    else await viewList();
  } catch (e) {
    $app.innerHTML = msgPage(e.message);
  } finally {
    // 重播入场动画：摘类、强制回流、再加回
    $app.classList.remove('view-in');
    void $app.offsetWidth;
    $app.classList.add('view-in');
  }
}

/* ---------- 入场动画：列表项按序编号，--i × 80ms，封顶 1.2s；样式见 style.css 动效层第 2 节 ---------- */
const STAGGER_BOX = '#app,.feed,.people,.anime-grid,.stats,.crisis-list,.friends-grid,.coin-list,.user-posts,.pf-form';
function stagger(el) {
  let i = 0;
  for (const k of el.children) {
    if (k.tagName === 'SCRIPT' || k.tagName === 'STYLE') continue;
    k.style.setProperty('--i', String(i++));
  }
}
new MutationObserver(list => {
  const seen = new Set();
  for (const m of list) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.matches && n.matches(STAGGER_BOX)) stagger(n);
    // 整块插入时，里面的容器也要编号
    if (n.querySelectorAll) for (const el of n.querySelectorAll(STAGGER_BOX)) stagger(el);
    const p = n.parentElement;
    if (p && p.matches && p.matches(STAGGER_BOX) && !seen.has(p)) { seen.add(p); stagger(p); }
  }
}).observe(document.body, { childList: true, subtree: true });

window.addEventListener('hashchange', route);
(async () => {
  try { state.cfg = await api('/api/config'); } catch {}
  await loadMe();
  // Keycloak / 第三方回调失败时会带 ?login_error=<code> 回来
  const q = new URLSearchParams(location.search);
  // 授权成功：带一次性 ticket 落到继续注册页
  if (q.get('social_signup')) {
    try { sessionStorage.setItem('socialSignupTicket', q.get('social_signup')); } catch {}
    history.replaceState(null, '', location.pathname + (location.hash || ''));
    location.hash = '#/signup';
  }
  if (q.get('login_error')) {
    state.loginError = q.get('login_error');
    history.replaceState(null, '', location.pathname + (location.hash || ''));
    location.hash = '#/login';
  }
  route();
  // 每 15 秒刷未读角标；私信页自己轮询
  setInterval(() => {
    if (state.me && !document.hidden && !(location.hash || '').startsWith('#/im')) refreshUnreadBadge();
  }, 15000);
})();


/* ---------- 漂流瓶 ----------
 * 按省 / 市扔瓶子、捞瓶子。数据与规则全部在 src/meet.js，这里只负责渲染和交互。
 *
 * 三个不能改坏的地方：
 * 1. 加入前必须让她真的读到线下安全提示（不是勾选免责，是慢一步）。
 * 2. 带位置的瓶子和普通瓶子分开显示、分开计数——位置瓶限本省（同市更窄）、同时最多 2 个，
 *    普通瓶跨省可见。别把两种混成一个「瓶子」概念，否则旅游时会困惑。
 * 3. 不显示任何浏览次数。给了这个数字骗子就能估算曝光。
 *
 * 地区两级：省必选，市可不选（不选 = 只看全省）。切省时市下拉要重算，
 * 否则会留下「浙江 · 石家庄」这种跨省组合（后端也会拒，但别让用户先看到错误再被拒）。
 * 想恢复地图版群岛：把 viewList 里的 #map + 城市筛选加回去，换回 drawMap 即可。 */
async function viewMeet() {
  if (!state.me) {
    $app.innerHTML = `<h1>漂流瓶</h1>
      <p class="notice calm">登录后可以来捞瓶子、扔瓶子。同省的人能看到你的位置瓶。<a href="#/login">去登录</a></p>`;
    return;
  }

  let d;
  try {
    d = await api('/api/meet');
  } catch (e) {
    $app.innerHTML = `<h1>漂流瓶</h1>
      <p class="notice warn">${esc(e.message)}</p>`;
    return;
  }

  const safetyHtml = () => (d.safety || []).map(s => `<li>${esc(s)}</li>`).join('');
  // 「北京 · 北京」不重复写；只有省就显示省
  const regionText = (p, c) => (!p ? (c || '') : (!c || c === p ? p : `${p} · ${c}`));

  /* ---- 未加入：先读安全提示，再点加入 ---- */
  if (!d.joined) {
    const guessProv = (state.me.city || d.province || '');
    $app.innerHTML = `
      <div class="meet-gate">
        <h1>漂流瓶</h1>
        <p class="mini">把想说的话塞进瓶子扔进海里，同省的人捞得到。进去之前，先花一分钟看完这几条。</p>
        <div class="safety-card">
          <h2>线下见面前，记住这些</h2>
          <ul class="safety-list">${safetyHtml()}</ul>
        </div>
        <div class="card meet-join">
          <h2>加入漂流瓶</h2>
          <p class="mini">加入后，你扔的瓶子同省已加入的人都看得到。你也可以只看、不扔。</p>
          <div class="row">
            <div class="field"><label>省 / 直辖市</label>
              <select id="join-prov">
                <option value="">选择省 / 直辖市</option>
                ${(d.province_names || []).map(p => `<option value="${esc(p)}"${p === guessProv ? ' selected' : ''}>${esc(p)}</option>`).join('')}
              </select>
            </div>
            <div class="field"><label>市（可不填，不填就看全省）</label>
              <select id="join-city">
                <option value="">整个省</option>
              </select>
            </div>
          </div>
          <p class="mini">想按区县匹配可以稍后在「我的」里开。哪条瓶子给谁看，扔的时候单独选。</p>
          <label class="check"><input type="checkbox" id="join-ack"> 我看完了上面的提示</label>
          <p class="mini" id="join-msg"></p>
          <button class="btn" id="join-go">加入</button>
        </div>
        <p class="mini meet-back"><a href="#/">回群岛</a></p>
      </div>`;

    const jmsg = $app.querySelector('#join-msg');
    const provSel = $app.querySelector('#join-prov');
    const citySel = $app.querySelector('#join-city');
    // 省市联动：没有省市数据是查不到的，所以这里靠一次 /api/meet?province=x 拿列表
    const fillCities = async (prov, keep) => {
      citySel.innerHTML = '<option value="">整个省</option>';
      if (!prov) return;
      try {
        const r = await api('/api/meet?province=' + encodeURIComponent(prov));
        (r.cities || []).forEach(c => {
          const o = document.createElement('option');
          o.value = c; o.textContent = c;
          if (c === keep) o.selected = true;
          citySel.appendChild(o);
        });
      } catch {}
    };
    provSel.onchange = () => fillCities(provSel.value, '');
    if (guessProv) fillCities(guessProv, d.city || '');

    $app.querySelector('#join-go').onclick = async () => {
      if (!$app.querySelector('#join-ack').checked) { jmsg.textContent = '先看完提示、勾上那一行，再点加入'; return; }
      if (!provSel.value) { jmsg.textContent = '先选一个省 / 直辖市'; return; }
      jmsg.textContent = '正在加入…';
      try {
        await api('/api/meet/join', {
          method: 'POST',
          body: { province: provSel.value, city: citySel.value, safety_ack: true },
        });
        await viewMeet();
      } catch (e) { jmsg.textContent = e.message; }
    };
    return;
  }

  /* ---- 已加入：扔瓶子 + 两个池子 ---- */
  const kindName = k => (k === 'general' ? '普通瓶子' : '位置瓶子');
  const myRegion = regionText(d.province, d.city);
  // 逛别人的城：只有同一省内允许（后端也只按省过滤，前端不假装能跨省捞位置瓶）
  const browsing = !!d.city && d.city !== (d.profile?.city || '');

  $app.innerHTML = `
    <div class="meet-head">
      <h1>漂流瓶${myRegion ? `<span class="meet-city"> · ${esc(myRegion)}</span>` : ''}</h1>
      <p class="mini">扔一个瓶子，等同省的人捞。带位置的瓶子只有同省（同市）看得到；普通瓶子不带位置，跨省也能看到。</p>
    </div>

    <form class="card meet-toss" id="toss">
      <textarea id="toss-text" maxlength="300" placeholder="想说什么？比如：周末想去公园走走，有人一起吗"></textarea>
      <div class="toss-opts">
        <div class="toss-row">
          <span class="toss-label">瓶子类型</span>
          <div class="seg" id="toss-kind">
            <button type="button" class="on" data-v="local">位置瓶子（带省 / 市）</button>
            <button type="button" data-v="general">普通瓶子（不带位置）</button>
          </div>
        </div>
        <div class="toss-row" id="toss-locrow">
          <span class="toss-label">扔在</span>
          <div class="row">
            <select id="toss-prov">
              ${(d.province_names || []).map(p => `<option value="${esc(p)}"${p === d.province ? ' selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
            <select id="toss-city">
              <option value="">整个省</option>
              ${(d.cities || []).map(c => `<option value="${esc(c)}"${c === d.city ? ' selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="toss-row">
          <span class="toss-label">谁能看见</span>
          <div class="seg" id="toss-vis">
            <button type="button" class="on" data-v="public">所有人</button>
            <button type="button" data-v="circle">只有我的社交圈</button>
          </div>
        </div>
      </div>
      <div class="toss-bar">
        <span class="mini" id="toss-local-hint">位置瓶子还能扔 ${d.local_left} 个</span>
        <span class="mini" id="toss-free-hint"></span>
        <span class="mini" id="toss-count">0/300</span>
        <button class="btn" type="submit" id="toss-go">扔出去</button>
      </div>
      <p class="mini" id="toss-msg"></p>
    </form>

    <div class="meet-tabs" id="meet-tabs">
      <button class="on" data-tab="all">全部</button>
      <button data-tab="local">位置瓶</button>
      <button data-tab="general">普通瓶</button>
      <button data-tab="mine">我扔的</button>
    </div>
    ${d.province ? `<p class="mini meet-scope">
      现在看的是 <b>${esc(myRegion)}</b>${browsing ? '（同省换了个市）' : ''} 这一格。
      想换省请去 <a href="#/me/edit">我的资料</a> 改；想顺手捞全省的瓶子，把「市」改成「整个省」。
    </p>` : `<p class="mini meet-scope">你还没填省 / 市，所以只看到普通瓶子。去 <a href="#/me/edit">我的资料</a> 填一下，就能看到本省的位置瓶。</p>`}
    <div class="feed" id="meet-list"></div>
    <p class="mini meet-foot">
      看完了？<a href="#" id="meet-leave">退出漂流瓶</a>（退出会把你还在海里的瓶子一起捞回来）
    </p>`;

  let kind = 'local';
  let vis = 'public';
  let tab = 'all';
  let mine = null;
  const listEl = $app.querySelector('#meet-list');
  const msgEl = $app.querySelector('#toss-msg');
  const ta = $app.querySelector('#toss-text');
  const cntEl = $app.querySelector('#toss-count');
  const freeEl = $app.querySelector('#toss-free-hint');
  const localHint = $app.querySelector('#toss-local-hint');
  const locRow = $app.querySelector('#toss-locrow');
  const provSel = $app.querySelector('#toss-prov');
  const citySel = $app.querySelector('#toss-city');

  const segPick = (sel, set) => {
    $app.querySelectorAll(`${sel} button`).forEach(b => b.onclick = () => {
      set(b.dataset.v);
      $app.querySelectorAll(`${sel} button`).forEach(x => x.classList.toggle('on', x === b));
    });
  };
  segPick('#toss-kind', v => {
    kind = v;
    locRow.hidden = v !== 'local';
    localHint.hidden = v !== 'local';
  });
  segPick('#toss-vis', v => { vis = v; });

  // 扔的时候切省 → 市下拉跟着换（不然会留下「浙江 · 石家庄」）
  provSel.onchange = async () => {
    citySel.innerHTML = '<option value="">整个省</option>';
    try {
      const r = await api('/api/meet?province=' + encodeURIComponent(provSel.value));
      (r.cities || []).forEach(c => {
        const o = document.createElement('option');
        o.value = c; o.textContent = c;
        citySel.appendChild(o);
      });
    } catch {}
  };

  ta.oninput = () => { cntEl.textContent = `${[...ta.value].length}/300`; };

  const refreshHints = () => {
    localHint.textContent = `位置瓶子还能扔 ${d.local_left} 个`;
    localHint.hidden = kind !== 'local';
    // 免费额度由服务端算，前端只显示它给的数字，不自己猜
    freeEl.textContent = d.free_left > 0
      ? `今天还能免费扔 ${d.free_left} 个`
      : `今天的免费额度用完了，再扔要 ${d.bottle_cost} 🍥（当前 ${state.coins || 0}）`;
  };
  refreshHints();

  $app.querySelector('#toss').onsubmit = async ev => {
    ev.preventDefault();
    const content = ta.value.trim();
    if (!content) { msgEl.textContent = '写点什么再扔'; return; }
    msgEl.textContent = '正在扔…';
    try {
      const body = { content, kind, vis };
      if (kind === 'local') { body.province = provSel.value; body.city = citySel.value; }
      await api('/api/meet/bottles', { method: 'POST', body });
      ta.value = ''; cntEl.textContent = '0/300';
      msgEl.textContent = vis === 'circle' ? '扔出去了，只有你的社交圈能看到。' : '扔进海里了。';
      if (kind === 'local') d.local_left = Math.max(0, d.local_left - 1);
      d.free_left = Math.max(0, (d.free_left || 0) - 1);
      if (d.free_left === 0) { try { await loadMe(); } catch {} }
      refreshHints();
      await reload();
    } catch (e) {
      msgEl.textContent = e.message;
      await reload().catch(() => {});
      refreshHints();
    }
  };

  $app.querySelectorAll('#meet-tabs button').forEach(b => b.onclick = () => {
    tab = b.dataset.tab;
    $app.querySelectorAll('#meet-tabs button').forEach(x => x.classList.toggle('on', x === b));
    render();
  });

  $app.querySelector('#meet-leave').onclick = async ev => {
    ev.preventDefault();
    if (!(await siteConfirm('退出漂流瓶？你还在海里的瓶子会一起捞回来。', { okText: '退出' }))) return;
    try { await api('/api/meet/leave', { method: 'POST' }); await viewMeet(); }
    catch (e) { msgEl.textContent = e.message; }
  };

  async function reload() {
    d = await api('/api/meet');
    // 自己的瓶子单独取，用来渲染「我扔的」和捞回按钮
    try { mine = await api('/api/meet/bottles'); } catch { mine = null; }
    if (mine) d.local_left = mine.local_left;
    refreshHints();
    render();
  }

  function render() {
    let items;
    if (tab === 'mine') {
      const list = (mine && mine.list) || [];
      if (!list.length) { listEl.innerHTML = '<p class="mini meet-empty">还没扔过瓶子。</p>'; return; }
      items = list;
    } else {
      items = (d.list || []).filter(x => tab === 'all' || x.kind === tab);
      if (!items.length) {
        listEl.innerHTML = '<p class="mini meet-empty">这一格海里还没有瓶子。你可以扔一个。</p>';
        return;
      }
    }
    listEl.innerHTML = items.map(x => {
      const isMine = tab === 'mine' || x.mine;
      const dead = tab === 'mine' && !x.live;
      const where = x.kind === 'local' ? regionText(x.province, x.city) : '';
      return `<div class="bottle${dead ? ' dead' : ''}">
        <div class="bottle-top">
          ${x.avatar ? `<img class="bottle-av" src="${esc(x.avatar)}" alt="">` : `<span class="bottle-av">${esc((x.uid_nickname || '?').slice(0, 1))}</span>`}
          <div class="bottle-who"><b>${esc(x.uid_nickname || '——')}</b>
            <span class="mini">${esc(kindName(x.kind))}${where ? ' · ' + esc(where) : ''} · ${timeAgo(x.created_at)}</span></div>
          ${x.mine ? '<span class="tag">我扔的</span>' : ''}
          ${dead ? '<span class="tag">已捞回</span>' : ''}
        </div>
        <p class="bottle-text">${esc(x.content)}</p>
        ${x.hidden_from_others ? '<p class="mini bottle-warn">这个瓶子别人现在看不到（你设置了仅社交圈、或你的资料正在复核）。</p>' : ''}
        <div class="bottle-bar">
          ${isMine ? `<button class="btn ghost small" data-del="${esc(x.id)}">捞回来</button>`
            : `<button class="btn ghost small" data-report="${esc(x.id)}">举报</button>`}
          ${!isMine && x.kind === 'local' ? `<span class="mini">同省 · 先私聊聊聊？</span>` : ''}
        </div>
      </div>`;
    }).join('');

    listEl.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!(await siteConfirm('把这个瓶子捞回来？', { okText: '捞回来' }))) return;
      try { await api('/api/meet/bottles/' + b.dataset.del, { method: 'DELETE' }); await reload(); }
      catch (e) { msgEl.textContent = e.message; }
    });
    listEl.querySelectorAll('[data-report]').forEach(b => b.onclick = async () => {
      if (!(await siteConfirm('举报这个瓶子？', { danger: true, okText: '举报' }))) return;
      try { await api(`/api/meet/bottles/${b.dataset.report}/report`, { method: 'POST', body: {} }); msgEl.textContent = '已举报，管理员会看。'; }
      catch (e) { msgEl.textContent = e.message; }
    });
  }

  await reload();
}
