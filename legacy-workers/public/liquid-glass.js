/*
 * 液态玻璃的折射层，做法借自 github.com/xiaojiaenen/liquid-glass。
 * 给元素铺一张圆角矩形法线图，feDisplacementMap 让 backdrop 在边缘按法线位移，
 * 玻璃边缘就像透镜一样把背后的东西掰弯，再叠模糊和提饱和。
 * 只在 Chromium 开：Safari / Firefox 的 backdrop-filter 不认 url() 滤镜，
 * 会被解析成空，@supports 判断不出来，只能看 UA。
 * 贴图逐元素生成，面积越大越贵，只给卡片面板这类有边界的面用。
 */
(function () {
  'use strict';

  var HTML = document.documentElement;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var REFRACT_SELECTOR = [
    '.home-md', '.person', '.stat', '.qcard', '.qrow', '.pf-card', '.post', '.composer',
    '.coin-card', '.coin-list', '.anime-card', '.friend-card', '.theme-card', '.tcard',
    '.pv-card', '.login-card', '.mem-card', '.theme-pop', '.theme-fab', 'dialog',
    'button.btn', '.chip', '.opt', '.seg', '.im-side', '.im-pane', '.sim-card', '.postadm'
  ].join(',');
  var cache = new Map();     // 几何尺寸 → filter 记录
  var applied = new WeakMap(); // el → 当前贴上的 filterId
  var uid = 0;
  var defs = null;
  var timer = 0;

  function isChromium() {
    var ua = navigator.userAgent;
    if (/Firefox\/|FxiOS/.test(ua)) return false;
    // Edge / Chrome / HeadlessChrome 都算；iOS 上全是 WebKit，排掉
    return /(HeadlessChrome|Chrome|Chromium|Edg|OPR)\//.test(ua) && !/iPhone|iPad|iPod/.test(ua);
  }

  function enabled() {
    return HTML.getAttribute('data-skin') === 'liquid' &&
      HTML.getAttribute('data-glass') !== 'off' &&
      !matchMedia('(prefers-reduced-transparency: reduce)').matches &&
      isChromium();
  }

  /* ---------- 折射曲线：按 Snell 算玻璃边缘的横向位移 ---------- */
  var PROFILES = {
    convex: function (x) { return Math.pow(1 - Math.pow(1 - x, 4), 1 / 4); }
  };

  function displacementCurve(thickness, bezel, profile, ri, samples) {
    var e = 1 / ri, out = [], i, x, y, dx, d, m, nx, ny, dt, k, rf;
    for (i = 0; i < samples; i++) {
      x = i / samples;
      y = profile(x);
      dx = x < 1 ? 0.0001 : -0.0001;
      d = (profile(Math.max(0, Math.min(1, x + dx))) - y) / dx;
      m = Math.sqrt(d * d + 1);
      nx = -d / m;
      ny = -1 / m;
      dt = ny;
      k = 1 - e * e * (1 - dt * dt);
      if (k < 0) {
        out.push(0);
      } else {
        rf = -(e * dt + Math.sqrt(k)) * nx;
        out.push(rf * ((y * bezel + thickness) / (e - (e * dt + Math.sqrt(k)) * ny)));
      }
    }
    return out;
  }

  function buildMap(w, h, radius, bezel, thickness, ri) {
    var curve = displacementCurve(thickness, bezel, PROFILES.convex, ri, 128);
    var maxDisp = 0, i;
    for (i = 0; i < curve.length; i++) maxDisp = Math.max(maxDisp, Math.abs(curve[i]));
    if (!maxDisp) maxDisp = 1;

    var rad = Math.min(radius, Math.min(w, h) / 2);
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var data = img.data;
    for (i = 0; i < data.length; i += 4) {
      data[i] = 128;
      data[i + 1] = 128;
      data[i + 3] = 255;
    }
    var rSq = rad * rad;
    var rp1Sq = (rad + 1) * (rad + 1);
    var rmBwSq = Math.max(0, rad - bezel) * Math.max(0, rad - bezel);
    var wB = w - rad * 2;
    var hB = h - rad * 2;
    for (var y1 = 0; y1 < h; y1++) {
      for (var x1 = 0; x1 < w; x1++) {
        var x = x1 < rad ? x1 - rad : x1 >= w - rad ? x1 - rad - wB : 0;
        var y = y1 < rad ? y1 - rad : y1 >= h - rad ? y1 - rad - hB : 0;
        var dSq = x * x + y * y;
        if (dSq <= rp1Sq && dSq >= rmBwSq) {
          var dist = Math.sqrt(dSq);
          var op = dSq < rSq ? 1 : 1 - (dist - rad) / (Math.sqrt(rp1Sq) - rad);
          var bi = Math.floor(Math.max(0, Math.min(1, (rad - dist) / bezel)) * curve.length);
          var dv = curve[Math.max(0, Math.min(bi, curve.length - 1))] || 0;
          var dX = dist > 0 ? (-(x / dist) * dv) / maxDisp : 0;
          var dY = dist > 0 ? (-(y / dist) * dv) / maxDisp : 0;
          var idx = (y1 * w + x1) * 4;
          data[idx] = Math.max(0, Math.min(255, 128 + dX * 127 * op));
          data[idx + 1] = Math.max(0, Math.min(255, 128 + dY * 127 * op));
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return { url: canvas.toDataURL(), maxDisp: maxDisp };
  }

  function ensureDefs() {
    if (defs) return defs;
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    defs = document.createElementNS(SVG_NS, 'defs');
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  function makeFilter(key, map, w, h, scale, blur, sat) {
    var d = ensureDefs();
    var f = document.createElementNS(SVG_NS, 'filter');
    f.setAttribute('id', key);
    f.setAttribute('filterUnits', 'userSpaceOnUse');
    f.setAttribute('x', '0');
    f.setAttribute('y', '0');
    f.setAttribute('width', String(w));
    f.setAttribute('height', String(h));
    f.setAttribute('color-interpolation-filters', 'sRGB');

    var fb = document.createElementNS(SVG_NS, 'feGaussianBlur');
    fb.setAttribute('in', 'SourceGraphic');
    fb.setAttribute('stdDeviation', String(blur));
    fb.setAttribute('result', 'blurred');

    var fi = document.createElementNS(SVG_NS, 'feImage');
    fi.setAttribute('href', map.url);
    fi.setAttribute('x', '0');
    fi.setAttribute('y', '0');
    fi.setAttribute('width', String(w));
    fi.setAttribute('height', String(h));
    fi.setAttribute('preserveAspectRatio', 'none');
    fi.setAttribute('result', 'disp');

    var fd = document.createElementNS(SVG_NS, 'feDisplacementMap');
    fd.setAttribute('in', 'blurred');
    fd.setAttribute('in2', 'disp');
    fd.setAttribute('scale', String(scale));
    fd.setAttribute('xChannelSelector', 'R');
    fd.setAttribute('yChannelSelector', 'G');
    fd.setAttribute('result', 'displaced');

    var fc = document.createElementNS(SVG_NS, 'feColorMatrix');
    fc.setAttribute('in', 'displaced');
    fc.setAttribute('type', 'saturate');
    fc.setAttribute('values', String(sat));

    f.appendChild(fb);
    f.appendChild(fi);
    f.appendChild(fd);
    f.appendChild(fc);
    d.appendChild(f);
    return f;
  }

  function radiusOf(el) {
    var cs = getComputedStyle(el);
    var r = parseFloat(cs.borderTopLeftRadius);
    return isNaN(r) ? 0 : r;
  }

  function prepare(el) {
    var w = Math.round(el.offsetWidth);
    var h = Math.round(el.offsetHeight);
    if (!w || !h) return null;
    if (w * h > 900000) return null;   // 超过 ~900k px² 采样太贵，跳过
    var radius = radiusOf(el);
    var minSide = Math.min(w, h);
    var bezel = Math.max(6, Math.min(30, minSide * 0.32));
    var thickness = minSide <= 52 ? 40 : minSide <= 120 ? 70 : 110;
    var key = 'lgf-' + (++uid) + '-' + w + 'x' + h + '-' + Math.round(radius);
    var cached = cache.get('k:' + w + 'x' + h + '-' + Math.round(radius));
    if (cached) return cached;
    var map = buildMap(w, h, radius, bezel, thickness, 1.5);
    var scale = 2 * bezel * 0.618;
    // 模糊别开大，边缘的折射条纹才看得清
    makeFilter(key, map, w, h, scale, Math.max(1, Math.min(8, minSide * 0.03)), 1.7);
    var entry = { id: key, w: w, h: h };
    cache.set('k:' + w + 'x' + h + '-' + Math.round(radius), entry);
    return entry;
  }

  function apply() {
    if (!enabled()) { clearAll(); return; }
    var nodes = document.querySelectorAll(REFRACT_SELECTOR);
    var i, el, entry;
    for (i = 0; i < nodes.length; i++) {
      el = nodes[i];
      if (el.dataset.lgSkip === '1') continue;
      if (el.closest('.gjs-canvas')) continue;
      entry = prepare(el);
      if (!entry) continue;
      var val = 'url(#' + entry.id + ')';
      if (el.style.backdropFilter !== val) {
        el.style.backdropFilter = val;
        el.style.webkitBackdropFilter = val;
        el.dataset.lgRefract = entry.id;
      }
      applied.set(el, entry.id);
    }
  }

  function clearAll() {
    document.querySelectorAll('[data-lg-refract]').forEach(function (el) {
      el.style.backdropFilter = '';
      el.style.webkitBackdropFilter = '';
      delete el.dataset.lgRefract;
    });
    cache.clear();
    if (defs) defs.textContent = '';
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(apply, 180);
  }

  function boot() {
    if (!isChromium()) return;
    HTML.setAttribute('data-glass-refract', enabled() ? 'on' : 'off');
    new MutationObserver(function () {
      HTML.setAttribute('data-glass-refract', enabled() ? 'on' : 'off');
      // 切外观马上生效：关玻璃要立刻摘滤镜，残留的 url() 还会留在 backdrop-filter 上
      apply();
    }).observe(HTML, { attributes: true, attributeFilter: ['data-skin', 'data-glass'] });
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    schedule();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
