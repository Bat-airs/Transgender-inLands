/* 配色 + 外观。颜色在 themes.css，质感在 skin.css，这里管选择、记住、应用。
   head 里的内联脚本先设好 data-color-theme / data-skin，不然刷新会闪一下。 */
(function () {
  var KEY = 'tr-theme';
  var KEY_SKIN = 'tr-skin';
  var THEMES = [
    { id: 'paper', name: '暖纸', en: 'Paper', mode: 'light', sw: ['#f6f2ea', '#a24b32', '#fffdf8'], def: true },
    { id: 'github-light', name: 'GitHub 浅色', en: 'GitHub Light', mode: 'light', sw: ['#ffffff', '#0969da', '#f6f8fa'] },
    { id: 'catppuccin-latte', name: 'Catppuccin 拿铁', en: 'Latte', mode: 'light', sw: ['#eff1f5', '#8839ef', '#ffffff'] },
    { id: 'solarized-light', name: 'Solarized 浅色', en: 'Solarized Light', mode: 'light', sw: ['#fdf6e3', '#cb4b16', '#fffaf0'] },
    { id: 'gruvbox-light', name: 'Gruvbox 浅色', en: 'Gruvbox Light', mode: 'light', sw: ['#fbf1c7', '#af3a03', '#fff9dd'] },
    { id: 'rose-dawn', name: 'Rosé Pine 黎明', en: 'Rosé Pine Dawn', mode: 'light', sw: ['#faf4ed', '#d7827e', '#fffaf3'] },
    { id: 'one-light', name: 'One Light', en: 'One Light', mode: 'light', sw: ['#fafafa', '#4078f2', '#ffffff'] },
    { id: 'mtf', name: '跨性别旗', en: 'MtF Flag', mode: 'light', sw: ['#f7fbfd', '#c2496a', '#eef7fb'] },
    { id: 'github-dark', name: 'GitHub 深色', en: 'GitHub Dark', mode: 'dark', sw: ['#0d1117', '#1f6feb', '#161b22'] },
    { id: 'dracula', name: 'Dracula', en: 'Dracula', mode: 'dark', sw: ['#21222c', '#bd93f9', '#282a36'] },
    { id: 'nord', name: 'Nord 极夜', en: 'Nord', mode: 'dark', sw: ['#2e3440', '#88c0d0', '#3b4252'] },
    { id: 'catppuccin-mocha', name: 'Catppuccin 摩卡', en: 'Mocha', mode: 'dark', sw: ['#181825', '#cba6f7', '#1e1e2e'] },
    { id: 'tokyo-night', name: '东京夜', en: 'Tokyo Night', mode: 'dark', sw: ['#16161e', '#7aa2f7', '#1a1b26'] },
    { id: 'gruvbox-dark', name: 'Gruvbox 深夜', en: 'Gruvbox Dark', mode: 'dark', sw: ['#1d2021', '#fe8019', '#282828'] },
    { id: 'rose-pine', name: 'Rosé Pine', en: 'Rosé Pine', mode: 'dark', sw: ['#191724', '#ebbcba', '#1f1d2e'] },
    { id: 'solarized-dark', name: 'Solarized 深色', en: 'Solarized Dark', mode: 'dark', sw: ['#002b36', '#cb4b16', '#073642'] },
    { id: 'one-dark', name: 'One Dark', en: 'One Dark', mode: 'dark', sw: ['#282c34', '#61afef', '#21252b'] },
    { id: 'mtf-night', name: '跨性别旗 · 夜', en: 'MtF Flag Night', mode: 'dark', sw: ['#0e1a23', '#f5a9b8', '#13222c'] },
    { id: 'zinc', name: '极简黑', en: 'Zinc', mode: 'dark', sw: ['#09090b', '#fafafa', '#18181b'] },
    { id: 'high-contrast', name: '高对比', en: 'High Contrast', mode: 'dark', sw: ['#000000', '#ffd700', '#0a0a0a'] }
  ];
  var SKINS = [
    { id: 'paper', name: '纸感', hint: '原来的样子，实色纸面' },
    { id: 'flat', name: '扁平', hint: '实色 + 发丝线，无阴影无模糊' },
    { id: 'glass', name: '毛玻璃', hint: '半透明 + 背景模糊 + 环境光' },
    { id: 'acrylic', name: '亚克力', hint: '磨砂更重、颗粒更明显，像亚克力板' },
    { id: 'liquid', name: '液态玻璃', hint: '高透光 + 高光边缘 + 大圆角' },
    { id: 'brutal', name: '新粗野', hint: '粗黑边 + 硬投影，反精致' },
    { id: 'neon', name: '霓虹', hint: '荧光描边 + 发光标题，配深色最好看' },
    { id: 'calm', name: '平静', hint: '低对比、留白多，久看不累' },
    { id: 'type', name: '大字', hint: '超大标题 + 紧排，靠字撑版面' }
  ];
  var byId = {};
  THEMES.forEach(function (t) { byId[t.id] = t; });
  var skinById = {};
  SKINS.forEach(function (s) { skinById[s.id] = s; });
  var AUTO = { id: 'auto', name: '跟随系统', en: 'System', mode: 'auto' };
  /* 成套预设：一次把配色和质感都换掉 */
  var FLAG_SWATCH = 'linear-gradient(90deg,#5BCEFA 0 20%,#F5A9B8 20% 40%,#FFFFFF 40% 60%,#F5A9B8 60% 80%,#5BCEFA 80% 100%)';
  var PRESETS = [
    { id: 'mtf-liquid', name: '跨性别旗 · 液态玻璃', theme: 'mtf', skin: 'liquid', hint: '浅色旗色 + 高透玻璃' },
    { id: 'mtf-night-liquid', name: '旗色夜 · 液态玻璃', theme: 'mtf-night', skin: 'liquid', hint: '深色旗色 + 高透玻璃，晚上更护眼' }
  ];
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : { matches: false, addEventListener: null };

  function sysId() { return mq.matches ? 'github-dark' : 'github-light'; }
  function resolve(id) { return id === 'auto' ? sysId() : (byId[id] ? id : 'paper'); }
  function readPref() { try { return localStorage.getItem(KEY) || 'paper'; } catch (e) { return 'paper'; } }
  function savePref(id) { try { localStorage.setItem(KEY, id); } catch (e) {} }
  function readSkin() { try { return localStorage.getItem(KEY_SKIN) || 'paper'; } catch (e) { return 'paper'; } }
  function saveSkin(id) { try { localStorage.setItem(KEY_SKIN, id); } catch (e) {} }

  /* 浮标位置。隐藏后靠 Alt+T 开面板 */
  var KEY_FAB = 'tr-fab-pos';
  var FAB_POS = ['left', 'right', 'hidden'];
  function readFabPos() { try { var p = localStorage.getItem(KEY_FAB); return FAB_POS.indexOf(p) >= 0 ? p : 'left'; } catch (e) { return 'left'; } }
  function applyFabPos(pos, save) {
    if (FAB_POS.indexOf(pos) < 0) pos = 'left';
    if (document.body) document.body.classList.toggle('fab-hidden', pos === 'hidden');
    if (fab) fab.dataset.pos = pos;
    if (pop) pop.dataset.pos = pos;
    var btns = document.querySelectorAll('#posSeg button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.pos === pos);
    if (pos === 'hidden' && pop) pop.classList.remove('on');
    if (save !== false) { try { localStorage.setItem(KEY_FAB, pos); } catch (e) {} }
  }

  /* 晕点速度，只在玻璃三套外观下生效 */
  var KEY_AURA = 'tr-aura';
  var AURA_LEVELS = [['off', '关'], ['slow', '慢'], ['mid', '中'], ['fast', '快']];
  function readAura() {
    try { var v = localStorage.getItem(KEY_AURA); return v && AURA_LEVELS.some(function (a) { return a[0] === v; }) ? v : 'mid'; } catch (e) { return 'mid'; }
  }
  function applyAura(id, save) {
    if (!AURA_LEVELS.some(function (a) { return a[0] === id; })) id = 'mid';
    document.documentElement.setAttribute('data-aura', id);
    var btns = document.querySelectorAll('#auraSeg button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.id === id);
    if (save !== false) { try { localStorage.setItem(KEY_AURA, id); } catch (e) {} }
  }

  /* 自定义背景：本地图片或链接，只存 localStorage，不上传 */
  var KEY_BG = 'tr-bg';
  var BG_DIM = [['0', '原图'], ['0.2', '微暗'], ['0.4', '中暗'], ['0.62', '深暗']];
  var BG_POS = [['top', '上'], ['center', '中'], ['bottom', '下']];
  var BG_TEXT = [['', '关'], ['bold', '加粗'], ['glow', '荧光']];
  var BG_TEXT_VALUES = ['', 'bold', 'glow'];
  var BG_HINT = '只存在这台电脑的浏览器里，不会上传';
  var bgState = { src: '', dim: 0.2, name: '', posy: 'center', text: '' };
  var bgUrlOpen = false;

  function readBg() {
    try {
      var raw = localStorage.getItem(KEY_BG);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || typeof o.src !== 'string' || !o.src) return null;
      return {
        src: o.src,
        dim: typeof o.dim === 'number' ? o.dim : 0.2,
        name: o.name || '',
        posy: o.posy === 'top' || o.posy === 'bottom' ? o.posy : 'center',
        text: o.text === 'bold' || o.text === 'glow' ? o.text : ''
      };
    } catch (e) { return null; }
  }
  function cssUrl(src) {
    return 'url("' + String(src).replace(/["\\]/g, function (c) { return '\\' + c; }).replace(/[\r\n]/g, '') + '")';
  }
  function setBgHint(t) {
    var n = pop && pop.querySelector('#bgHint');
    if (n) n.textContent = t || BG_HINT;
  }
  function applyBg(cfg, save) {
    var root = document.documentElement;
    bgState = {
      src: cfg && cfg.src ? String(cfg.src) : '',
      dim: cfg && typeof cfg.dim === 'number' ? cfg.dim : bgState.dim,
      name: cfg && cfg.name ? String(cfg.name) : '',
      posy: cfg && cfg.posy ? cfg.posy : bgState.posy,
      text: cfg && typeof cfg.text === 'string' ? cfg.text : bgState.text
    };
    if (BG_POS.every(function (p) { return p[0] !== bgState.posy; })) bgState.posy = 'center';
    if (BG_TEXT_VALUES.indexOf(bgState.text) < 0) bgState.text = '';
    if (bgState.src) {
      root.setAttribute('data-bg', 'on');
      root.style.setProperty('--tr-bg-img', cssUrl(bgState.src));
      root.style.setProperty('--tr-bg-dim', String(bgState.dim));
      root.style.setProperty('--tr-bg-posy', bgState.posy);
      if (bgState.text) root.setAttribute('data-bg-text', bgState.text);
      else root.removeAttribute('data-bg-text');
    } else {
      root.removeAttribute('data-bg');
      root.removeAttribute('data-bg-text');
      root.style.removeProperty('--tr-bg-img');
      root.style.removeProperty('--tr-bg-dim');
      root.style.removeProperty('--tr-bg-posy');
    }
    updateBgUI();
    if (save !== false) {
      if (bgState.src) {
        try {
          localStorage.setItem(KEY_BG, JSON.stringify({ v: 1, src: bgState.src, dim: bgState.dim, name: bgState.name, posy: bgState.posy, text: bgState.text }));
          setBgHint('');
        } catch (e) { setBgHint('这图太大，浏览器存不下：现在生效，刷新后会没'); }
      } else {
        try { localStorage.removeItem(KEY_BG); } catch (e) {}
        setBgHint('');
      }
    }
    try { window.dispatchEvent(new CustomEvent('tr-bg', { detail: { src: bgState.src, dim: bgState.dim, posy: bgState.posy, text: bgState.text } })); } catch (e) {}
    // 只在「本标签自己改了背景」（save !== false）时广播。
    // 这一条是硬约束，不是可优化项：接收方 onmessage 会拿 d.bg 再调 applyBg(..., false)，
    // 如果这里无条件发，两个标签就会 A 发→B 收→B 发→A 收 无限对撞。
    // 实测不加这一条，2 个标签稳定态 11832 条/秒；开到 5 个标签时浏览器消息泵饱和，
    // 整个标签条点不动（系统本身正常）。同理 apply() / applySkin() 也只在 save 时 announce。
    if (save !== false && channel) try { channel.postMessage({ bg: 1 }); } catch (e) {}
  }

  /* 压到最长边 2000px 再存，localStorage 那点配额经不起原图 */
  function useImageFile(f) {
    if (!f) return;
    if (!/^image\//.test(f.type)) { setBgHint('这不是图片文件'); return; }
    if (f.size > 12 * 1024 * 1024) { setBgHint('图太大（' + Math.round(f.size / 1048576) + 'MB），换 12MB 以内的'); return; }
    setBgHint('正在处理…');
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 2000, w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        var k = Math.min(1, max / Math.max(w, h));
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * k));
        cv.height = Math.max(1, Math.round(h * k));
        var ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        var out;
        try { out = cv.toDataURL('image/jpeg', 0.84); } catch (e) { out = fr.result; }
        applyBg({ src: out, dim: bgState.dim, name: f.name || '本地图片' });
        setBgHint((f.name || '本地图片') + ' · ' + cv.width + '×' + cv.height);
      };
      img.onerror = function () { setBgHint('这张图读不出来，换一张试试'); };
      img.src = fr.result;
    };
    fr.onerror = function () { setBgHint('读文件失败，换一张试试'); };
    fr.readAsDataURL(f);
  }

  function apply(id, save) {
    if (id !== 'auto' && !byId[id]) id = 'paper';
    var actual = resolve(id);
    var root = document.documentElement;
    root.setAttribute('data-color-theme', actual);
    root.setAttribute('data-color-theme-pref', id);
    if (save !== false) { savePref(id); announce(id); }
    updateUI(id);
    try { window.dispatchEvent(new CustomEvent('tr-theme', { detail: { pref: id, theme: actual } })); } catch (e) {}
  }

  function applySkin(id, save) {
    if (!skinById[id]) id = 'paper';
    var root = document.documentElement;
    root.setAttribute('data-skin', id);
    root.setAttribute('data-skin-pref', id);
    if (save !== false) { saveSkin(id); announceSkin(id); }
    updateSkinUI(id);
    try { window.dispatchEvent(new CustomEvent('tr-skin', { detail: { skin: id } })); } catch (e) {}
  }

  /* ---------- 浮动入口 + 面板 ---------- */
  var fab, pop, listEl, skinEl, styleInjected = false;

  function injectStyle() {
    if (styleInjected) return; styleInjected = true;
    var css = [
      '.theme-fab{position:fixed;left:16px;bottom:18px;z-index:70;display:flex;align-items:center;gap:7px;border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:7px 12px 7px 10px;font:inherit;font-size:13px;cursor:pointer;box-shadow:0 4px 18px var(--shadow);-webkit-backdrop-filter:blur(var(--surface-blur)) saturate(var(--surface-sat,1));backdrop-filter:blur(var(--surface-blur)) saturate(var(--surface-sat,1))}',
      '.theme-fab:hover{border-color:var(--accent);color:var(--accent)}',
      '.theme-fab .ico{font-size:15px;line-height:1}',
      '.theme-pop{position:fixed;left:16px;bottom:66px;z-index:71;width:min(360px,calc(100vw - 32px));max-height:min(calc(100vh - 76px),780px);display:none;flex-direction:column;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:14px;box-shadow:var(--surface-shadow, 0 12px 40px var(--shadow));-webkit-backdrop-filter:blur(var(--surface-blur)) saturate(var(--surface-sat,1));backdrop-filter:blur(var(--surface-blur)) saturate(var(--surface-sat,1));overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain}',
      '.theme-pop.on{display:flex}',
      '.theme-pop.from-top{left:auto;right:16px;bottom:auto;top:70px;max-height:min(calc(100vh - 92px),780px)}',
      '.theme-pop-head{display:flex;align-items:baseline;gap:8px;padding:12px 14px 8px;position:sticky;top:0;z-index:3;background:var(--surface)}',
      '.theme-pop-head b{font-size:14px}',
      '.theme-pop-head span{font-size:12px;color:var(--soft);margin-left:auto}',
      '.theme-skin{display:flex;align-items:center;gap:10px;padding:0 14px 10px}',
      '.theme-skin .lb{font-size:12px;color:var(--soft);flex:none}',
      '.skin-seg{display:grid;grid-template-columns:repeat(3,1fr);flex:1;background:var(--seg-bg);border:1px solid var(--seg-line);border-radius:10px;padding:2px;gap:2px}',
      '.skin-seg button{border:0;background:transparent;color:var(--seg-ink);font:inherit;font-size:11.5px;padding:3px 4px;border-radius:8px;cursor:pointer;white-space:nowrap}',
      '.skin-seg button.on{background:var(--accent);color:var(--accent-ink)}',
      '.skin-seg.four{grid-template-columns:repeat(4,1fr)}',
      '.theme-hint{padding:0 16px 10px 48px;font-size:11px;line-height:1.45;color:var(--soft)}',
      '.theme-bghint{padding:0 16px 10px 48px;font-size:11px;line-height:1.45;color:var(--soft)}',
      '.theme-bgurl{display:flex;gap:6px;padding:0 14px 8px 48px}',
      '.theme-bgurl input{flex:1;min-width:0;font:inherit;font-size:12px;padding:5px 8px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink)}',
      '.theme-bgurl button{flex:none;font:inherit;font-size:12px;padding:5px 10px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}',
      '.skin-seg button.off{opacity:.45;cursor:not-allowed}',
      '.theme-bgurl[hidden]{display:none}',
      '.theme-list{flex:0 0 auto;overflow:visible;padding:2px 10px 10px;display:grid;grid-template-columns:1fr 1fr;gap:6px}',
      '.theme-item{display:flex;align-items:center;gap:8px;border:1px solid transparent;background:transparent;color:var(--ink);border-radius:9px;padding:6px 8px;font:inherit;font-size:12.5px;cursor:pointer;text-align:left;min-width:0}',
      '.theme-item:hover{background:var(--surface-2)}',
      '.theme-item.on{border-color:var(--accent);background:var(--accent-weak)}',
      '.theme-item .sw{display:flex;flex:none;width:26px;height:18px;border-radius:5px;overflow:hidden;border:1px solid var(--line)}',
      '.theme-item .sw i{flex:1}',
      '.theme-item .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.theme-pop-foot{border-top:1px solid var(--line);padding:9px 14px;font-size:12.5px;display:flex;gap:12px;align-items:center}',
      '.theme-pop-foot a{color:var(--blue);text-decoration:none}',
      '.theme-pop-foot a:hover{text-decoration:underline}',
      '.theme-pop-foot .cur{margin-left:auto;color:var(--soft)}',
      '.theme-fab[data-pos="right"]{left:auto;right:16px}',
      '.theme-pop[data-pos="right"]{left:auto;right:16px}',
      'body.fab-hidden .theme-fab{display:none}',
      '.theme-topbtn{margin-left:auto;align-self:center;display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}',
      '.theme-topbtn:hover{border-color:var(--accent);color:var(--accent)}',
      '.theme-topbtn .ico{font-size:14px;line-height:1}',
      '.theme-presets{display:flex;gap:6px;padding:0 14px 10px;flex-wrap:wrap;align-items:center}',
      '.theme-presets .lb{font-size:12px;color:var(--soft);margin-right:2px}',
      '.preset{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:4px 9px 4px 7px;font:inherit;font-size:11.5px;cursor:pointer;display:flex;align-items:center;gap:6px;white-space:nowrap}',
      '.preset:hover{border-color:var(--accent)}',
      '.preset.on{border-color:var(--accent);background:var(--accent-weak)}',
      '.preset .sw{width:22px;height:12px;border-radius:3px;border:1px solid color-mix(in srgb, var(--ink) 18%, transparent);flex:none}'
    ].join('\n');
    var s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
  }

  function build() {
    if (fab) return;
    injectStyle();
    fab = document.createElement('button');
    fab.type = 'button'; fab.className = 'theme-fab'; fab.title = '配色与外观';
    fab.innerHTML = '<span class="ico">🎨</span><span>外观</span>';
    fab.addEventListener('click', function (e) { e.stopPropagation(); pop.classList.remove('from-top'); pop.classList.toggle('on'); });
    pop = document.createElement('div');
    pop.className = 'theme-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', '选择配色与外观');
    pop.innerHTML = '<div class="theme-pop-head"><b>配色与外观</b><span>当前页立即生效</span></div>' +
      '<div class="theme-presets"><span class="lb">成套</span></div>' +
      '<div class="theme-skin"><span class="lb">浮标</span><div class="skin-seg" id="posSeg"></div></div>' +
      '<div class="theme-skin"><span class="lb">外观</span><div class="skin-seg"></div></div>' +
      '<div class="theme-skin"><span class="lb">背景</span><div class="skin-seg" id="bgSeg"></div></div>' +
      '<div class="theme-bgurl" id="bgUrlRow" hidden><input id="bgUrl" type="text" inputmode="url" autocomplete="off" placeholder="粘贴图片链接 https://…"><button type="button" id="bgUrlOk">用这张</button></div>' +
      '<div class="theme-bghint" id="bgHint">' + BG_HINT + '</div>' +
      '<div id="bgExtra" hidden>' +
      '<div class="theme-skin"><span class="lb">暗度</span><div class="skin-seg four" id="dimSeg"></div></div>' +
      '<div class="theme-skin"><span class="lb">位置</span><div class="skin-seg" id="bgPosSeg"></div></div>' +
      '<div class="theme-skin"><span class="lb">文字</span><div class="skin-seg" id="txtSeg"></div></div>' +
      '</div>' +
      '<div class="theme-skin"><span class="lb">晕点</span><div class="skin-seg four" id="auraSeg"></div></div>' +
      '<div class="theme-hint">只在「毛玻璃 / 亚克力 / 液态玻璃」下显示 —— 其余外观没有这层</div>' +
      '<div class="theme-list"></div>' +
      '<div class="theme-pop-foot"><a href="/themes.html">全部配色预览 →</a><span class="cur"></span></div>';
    listEl = pop.querySelector('.theme-list');
    skinEl = pop.querySelector('.skin-seg:not(#posSeg)');
    var posEl = pop.querySelector('#posSeg');
    [['left', '左下'], ['right', '右下'], ['hidden', '隐藏']].forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.dataset.pos = p[0]; b.textContent = p[1];
      b.title = p[0] === 'hidden' ? '隐藏后按 Alt+T 打开这个面板' : '浮标停在' + p[1];
      b.addEventListener('click', function (e) { e.stopPropagation(); applyFabPos(p[0]); });
      posEl.appendChild(b);
    });
    var auraEl = pop.querySelector('#auraSeg');
    AURA_LEVELS.forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button'; b.dataset.id = a[0]; b.textContent = a[1];
      b.title = a[0] === 'off' ? '关掉背景晕点（纸感/扁平/霓虹本来就没有）' : '背景晕点漂移速度：' + a[1];
      b.addEventListener('click', function (e) { e.stopPropagation(); applyAura(a[0]); });
      auraEl.appendChild(b);
    });
    var bgFile = document.createElement('input');
    bgFile.type = 'file'; bgFile.accept = 'image/*'; bgFile.style.display = 'none';
    document.body.appendChild(bgFile);
    bgFile.addEventListener('change', function () { useImageFile(bgFile.files && bgFile.files[0]); bgFile.value = ''; });
    var bgSeg = pop.querySelector('#bgSeg');
    [['pick', '选图', '从本机挑一张图片当页面背景'],
     ['url', '链接', '用网上的图片地址'],
     ['clear', '清除', '回到原来的背景']].forEach(function (d) {
      var b = document.createElement('button');
      b.type = 'button'; b.dataset.bg = d[0]; b.textContent = d[1]; b.title = d[2];
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (d[0] === 'pick') bgFile.click();
        else if (d[0] === 'url') {
          bgUrlOpen = !bgUrlOpen; updateBgUI();
          var inp = pop.querySelector('#bgUrl');
          if (bgUrlOpen && inp) setTimeout(function () { inp.focus(); }, 30);
        } else { applyBg(null); bgUrlOpen = false; updateBgUI(); }
      });
      bgSeg.appendChild(b);
    });
    function useUrl() {
      var inp = pop.querySelector('#bgUrl');
      var v = inp ? inp.value.trim() : '';
      if (!v) return;
      if (!/^(https?:\/\/|data:image\/|\/)/i.test(v)) { setBgHint('要 http(s) 开头，或者站内以 / 开头的路径'); return; }
      applyBg({ src: v, dim: bgState.dim, name: /^data:/.test(v) ? '链接图片' : v });
      bgUrlOpen = false; if (inp) inp.value = '';
      updateBgUI();
    }
    pop.querySelector('#bgUrlOk').addEventListener('click', function (e) { e.stopPropagation(); useUrl(); });
    pop.querySelector('#bgUrl').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.stopPropagation(); useUrl(); } });
    var dimSeg = pop.querySelector('#dimSeg');
    BG_DIM.forEach(function (d) {
      var b = document.createElement('button');
      b.type = 'button'; b.dataset.dim = d[0]; b.textContent = d[1];
      b.title = d[0] === '0' ? '不打暗，原图直接铺' : '给背景压一层暗，字更清楚';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        applyBg({ src: bgState.src, dim: parseFloat(d[0]), name: bgState.name });
      });
      dimSeg.appendChild(b);
    });
    var bgPosSeg = pop.querySelector('#bgPosSeg');
    BG_POS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.dataset.posy = p[0]; b.textContent = p[1];
      b.title = '背景图贴' + p[1] + '边（宽图会按这个方向裁）';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        applyBg({ src: bgState.src, posy: p[0], name: bgState.name });
      });
      bgPosSeg.appendChild(b);
    });
    var txtSeg = pop.querySelector('#txtSeg');
    BG_TEXT.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button'; b.dataset.text = t[0]; b.textContent = t[1];
      b.title = t[0] === 'bold' ? '文字加粗一点，压着花图更容易看清' : (t[0] === 'glow' ? '给文字加一圈底色光晕（荧光）' : '正常文字');
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        applyBg({ src: bgState.src, text: t[0], name: bgState.name });
      });
      txtSeg.appendChild(b);
    });
    var presetEl = pop.querySelector('.theme-presets');
    PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'preset'; b.dataset.id = p.id; b.title = p.hint;
      b.innerHTML = '<span class="sw" style="background:' + FLAG_SWATCH + '"></span>' + p.name;
      b.addEventListener('click', function (e) { e.stopPropagation(); apply(p.theme); applySkin(p.skin); });
      presetEl.appendChild(b);
    });
    SKINS.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'skin-btn'; b.dataset.id = s.id; b.title = s.hint;
      b.textContent = s.name;
      b.addEventListener('click', function (e) { e.stopPropagation(); applySkin(s.id); });
      skinEl.appendChild(b);
    });
    [AUTO].concat(THEMES).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'theme-item'; b.dataset.id = t.id;
      var sw;
      if (t.id === 'auto') {
        sw = '<span class="sw" style="background:linear-gradient(90deg,#f6f2ea 0 50%,#0d1117 50% 100%)"><i></i><i></i><i></i></span>';
      } else if (t.id === 'mtf' || t.id === 'mtf-night') {
        sw = '<span class="sw" style="background:linear-gradient(90deg,#5BCEFA 0 20%,#F5A9B8 20% 40%,#FFFFFF 40% 60%,#F5A9B8 60% 80%,#5BCEFA 80% 100%)"><i></i><i></i><i></i></span>';
      } else {
        sw = '<span class="sw">' + t.sw.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('') + '</span>';
      }
      b.innerHTML = sw + '<span class="nm">' + t.name + '</span>';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        apply(t.id);
        if (window.innerWidth < 700) pop.classList.remove('on');
      });
      listEl.appendChild(b);
    });
    document.body.appendChild(fab); document.body.appendChild(pop);
    document.addEventListener('click', function (e) {
      if (pop && pop.classList.contains('on') && !pop.contains(e.target) && e.target !== fab) pop.classList.remove('on');
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && pop) pop.classList.remove('on'); });
    buildTopEntry();
  }

  /* 顶栏也放一个，浮标藏了还能找到 */
  function buildTopEntry() {
    if (document.querySelector('.theme-topbtn')) return;
    var bar = document.querySelector('header.top .wrap') || document.querySelector('.top-row') || document.querySelector('header.top');
    if (!bar) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-topbtn'; b.title = '配色与外观（快捷键 Alt+T）';
    b.setAttribute('aria-label', '配色与外观');
    b.innerHTML = '<span class="ico">🎨</span>外观';
    b.addEventListener('click', function (e) { e.stopPropagation(); pop.classList.add('from-top'); pop.classList.toggle('on'); });
    bar.appendChild(b);
  }

  function updateUI(pref) {
    if (listEl) {
      var items = listEl.querySelectorAll('.theme-item');
      for (var i = 0; i < items.length; i++) {
        items[i].classList.toggle('on', items[i].dataset.id === pref);
      }
      var cur = pop.querySelector('.theme-pop-foot .cur');
      if (cur) cur.textContent = (byId[pref] ? byId[pref].name : (pref === 'auto' ? '跟随系统' : '暖纸'));
    }
    markPresets();
    document.querySelectorAll('[data-theme-card]').forEach(function (el) {
      el.classList.toggle('on', el.getAttribute('data-theme-card') === pref);
      var tag = el.querySelector('.tc-cur');
      if (tag) tag.hidden = el.getAttribute('data-theme-card') !== pref;
    });
  }

  function updateSkinUI(skin) {
    if (skinEl) {
      var btns = skinEl.querySelectorAll('.skin-btn');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.id === skin);
    }
    document.querySelectorAll('[data-skin-card]').forEach(function (el) {
      el.classList.toggle('on', el.getAttribute('data-skin-card') === skin);
      var tag = el.querySelector('.sc-cur');
      if (tag) tag.hidden = el.getAttribute('data-skin-card') !== skin;
    });
    markPresets();
  }

  function updateBgUI() {
    if (!pop) return;
    var urlRow = pop.querySelector('#bgUrlRow');
    if (urlRow) urlRow.hidden = !bgUrlOpen;
    var extra = pop.querySelector('#bgExtra');
    if (extra) extra.hidden = !bgState.src;
    var clear = pop.querySelector('#bgSeg [data-bg="clear"]');
    if (clear) { clear.disabled = !bgState.src; clear.classList.toggle('off', !bgState.src); }
    var btns = pop.querySelectorAll('#dimSeg button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', Math.abs(parseFloat(btns[i].dataset.dim) - bgState.dim) < 0.001);
    var pb = pop.querySelectorAll('#bgPosSeg button');
    for (var j = 0; j < pb.length; j++) pb[j].classList.toggle('on', pb[j].dataset.posy === bgState.posy);
    var tb = pop.querySelectorAll('#txtSeg button');
    for (var k = 0; k < tb.length; k++) tb[k].classList.toggle('on', tb[k].dataset.text === bgState.text);
  }

  function markPresets() {
    var attr = document.documentElement;
    var t = attr.getAttribute('data-color-theme-pref') || 'paper';
    var s = attr.getAttribute('data-skin-pref') || 'paper';
    var btns = document.querySelectorAll('.preset');
    for (var i = 0; i < btns.length; i++) {
      var p = null;
      for (var j = 0; j < PRESETS.length; j++) if (PRESETS[j].id === btns[i].dataset.id) p = PRESETS[j];
      btns[i].classList.toggle('on', !!p && p.theme === t && p.skin === s);
    }
  }

  function onSysChange() {
    if (document.documentElement.getAttribute('data-color-theme-pref') === 'auto') apply('auto', false);
  }
  if (mq.addEventListener) mq.addEventListener('change', onSysChange);
  else if (mq.addListener) mq.addListener(onSysChange);

  // 跨标签页同步：storage + BroadcastChannel 双保险，focus / bfcache 回来再补一次
  var channel = null;
  try { if ('BroadcastChannel' in window) channel = new BroadcastChannel('tr-theme'); } catch (e) {}

  function currentPref() { return document.documentElement.getAttribute('data-color-theme-pref') || 'paper'; }
  function currentSkin() { return document.documentElement.getAttribute('data-skin-pref') || document.documentElement.getAttribute('data-skin') || 'paper'; }
  function syncFromStorage() {
    var p = readPref();
    if (p !== currentPref()) apply(p, false);
    else if (p === 'auto' && document.documentElement.getAttribute('data-color-theme') !== sysId()) apply('auto', false);
    var s = readSkin();
    if (s !== currentSkin()) applySkin(s, false);
  }
  function announce(pref) { if (channel) try { channel.postMessage({ pref: pref }); } catch (e) {} }
  function announceSkin(skin) { if (channel) try { channel.postMessage({ skin: skin }); } catch (e) {} }

  window.addEventListener('storage', function (e) {
    if (e.key === KEY && e.newValue) apply(e.newValue, false);
    if (e.key === KEY_SKIN && e.newValue) applySkin(e.newValue, false);
    if (e.key === KEY_FAB && e.newValue) applyFabPos(e.newValue, false);
    if (e.key === KEY_BG) applyBg(readBg() || { src: '', dim: 0.2 }, false);
  });
  if (channel) channel.onmessage = function (e) {
    var d = e.data || {};
    if (d.pref && d.pref !== currentPref()) apply(d.pref, false);
    if (d.skin && d.skin !== currentSkin()) applySkin(d.skin, false);
    if (d.bg) applyBg(readBg() || { src: '', dim: 0.2 }, false);
  };
  document.addEventListener('visibilitychange', function () { if (!document.hidden) syncFromStorage(); });
  window.addEventListener('focus', syncFromStorage);
  window.addEventListener('pageshow', function (e) { if (e.persisted) syncFromStorage(); });

  /* 晕点节点常驻，显示与否交给 CSS 的 [data-skin] */
  function ensureAmbient() {
    if (!document.body || document.querySelector('.ambient')) return;
    var el = document.createElement('div');
    el.className = 'ambient';
    el.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 4; i++) el.appendChild(document.createElement('i'));
    document.body.insertBefore(el, document.body.firstChild);
  }

  function boot() {
    var pref = document.documentElement.getAttribute('data-color-theme-pref') || readPref();
    document.documentElement.setAttribute('data-color-theme', resolve(pref));
    document.documentElement.setAttribute('data-color-theme-pref', pref);
    var skin = document.documentElement.getAttribute('data-skin-pref') || readSkin();
    if (!skinById[skin]) skin = 'paper';
    document.documentElement.setAttribute('data-skin', skin);
    document.documentElement.setAttribute('data-skin-pref', skin);
    ensureAmbient();
    applyBg(readBg() || { src: '', dim: 0.2 }, false);
    if (!document.documentElement.hasAttribute('data-theme-gallery')) build();
    applyFabPos(readFabPos(), false);
    document.addEventListener('keydown', function (e) {
      if (e.altKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        if (!pop) build();
        if (pop) pop.classList.toggle('on');
      }
    });
    updateUI(pref);
    updateSkinUI(skin);
    updateBgUI();
    applyAura(readAura(), false);
    window.TR_THEMES = THEMES;
    window.TR_AUTO = AUTO;
    window.TR_SKINS = SKINS;
    window.TR_PRESETS = PRESETS;
    window.TR_applyPreset = function (id) {
      for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) { apply(PRESETS[i].theme); applySkin(PRESETS[i].skin); return true; }
      return false;
    };
    window.TR_applyTheme = function (id) { apply(id); };
    window.TR_applySkin = function (id) { applySkin(id); };
    window.TR_themePref = function () { return document.documentElement.getAttribute('data-color-theme-pref') || 'paper'; };
    window.TR_fabPos = function () { return readFabPos(); };
    window.TR_setFabPos = function (p) { applyFabPos(p); };
    window.TR_skinPref = function () { return document.documentElement.getAttribute('data-skin-pref') || 'paper'; };
    window.TR_bg = function () { return { src: bgState.src, dim: bgState.dim, name: bgState.name }; };
    window.TR_setBg = function (o) { applyBg(o || null); };
    window.TR_clearBg = function () { applyBg(null); };
    if (typeof window.TR_buildGallery === 'function') window.TR_buildGallery();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
