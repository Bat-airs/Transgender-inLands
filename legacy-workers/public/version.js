/* 版本号 + 跨旗条。前台页脚和后台都用这一份，不各写一遍。
 *
 * 用法：
 *   <span data-site-version></span>        -> 自动填成 v0.3.1
 *   <span data-trans-flag></span>          -> 自动填成五条纹小旗
 *   TR_VERSION.info()                      -> Promise<{version, runtime, env, flag, ...}>
 *
 * 色值从服务端 /api/version 拿（src/version.js 是唯一来源），拿不到时用内置兜底，
 * 所以断网或接口没上也不会画出半面旗。
 */
(function () {
  var FALLBACK = ['#5BCEFA', '#F5A9B8', '#FFFFFF', '#F5A9B8', '#5BCEFA'];
  var cached = null;

  function info() {
    if (!cached) {
      cached = fetch('/api/version', { headers: { accept: 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    return cached;
  }

  // 五条纹：一条 3px 的横带 + 上面压 1px 发丝线（浅色主题里白条才看得见）
  function flagHTML(colors) {
    var cs = (colors && colors.length === 5) ? colors : FALLBACK;
    return '<span class="tr-flag" role="img" aria-label="跨性别旗">' +
      cs.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('') +
      '</span>';
  }

  function fill() {
    info().then(function (d) {
      var v = (d && d.version) ? 'v' + d.version : '';
      var nodes = document.querySelectorAll('[data-site-version]');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var pre = n.getAttribute('data-site-version') || '';
        n.textContent = pre ? pre + ' ' + v : v;
      }
      var flags = document.querySelectorAll('[data-trans-flag]');
      for (var j = 0; j < flags.length; j++) flags[j].innerHTML = flagHTML(d && d.flag);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill);
  else fill();

  window.TR_VERSION = { info: info, flagHTML: flagHTML, refill: fill };
})();
