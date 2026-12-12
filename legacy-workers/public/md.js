/* 轻量 Markdown 渲染器，主页正文和后台预览共用。
   正文一律先转义再套自己生成的标签，不支持裸 HTML。
   ```html / ```js 块进沙盒 iframe（allow-scripts，没有 allow-same-origin），碰不到页面。
   图片和链接只放行 http(s)、mailto、站内 / 路径和 # 锚点。 */
(function (global) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

  function safeUrl(u) {
    u = String(u || '').trim();
    if (/^(https?:\/\/|mailto:|\/|#)/i.test(u)) return u;
    return '';
  }

  /* ---------- 行内 ---------- */
  function inline(raw) {
    let s = esc(raw);
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, c) => {
      codes.push(c);
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
      const u = safeUrl(url);
      if (!u) return alt;
      return `<img class="md-img" src="${u}" alt="${alt}" loading="lazy" decoding="async">`;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, url) => {
      const u = safeUrl(url);
      if (!u) return text;
      return `<a href="${u}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    });
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
    return s;
  }

  /* ---------- 内嵌展示块 ---------- */
  let uid = 0;
  const BASE_CSS = `html{background:#fff}body{margin:0;padding:12px;font:14px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;color:#1f2328;background:#fff;overflow:hidden}
    *{box-sizing:border-box} h1,h2,h3{margin:.3em 0 .5em} p{margin:.4em 0} img{max-width:100%}
    table{border-collapse:collapse} td,th{border:1px solid #e3e6ea;padding:4px 8px} button{font:inherit}`;
  const OVERLAY_CSS = `html,body{margin:0;height:100%;overflow:hidden;background:transparent}
    body{font:14px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;color:#1f2328;background:transparent}
    *{box-sizing:border-box} button{font:inherit}`;

  function frame(lang, code, h, overlay) {
    const id = 'mdf' + (++uid);
    const height = Math.min(900, Math.max(80, Number(h) || (lang === 'js' ? 180 : 260)));
    const resize = overlay ? '' : `<script>(function(){function send(){try{parent.postMessage({__md:1,id:${JSON.stringify(id)},h:document.documentElement.scrollHeight},'*')}catch(e){}}`
      + `if(window.ResizeObserver)new ResizeObserver(send).observe(document.documentElement);window.addEventListener('load',send);send()})();<\/script>`;
    let body;
    if (lang === 'js') {
      const safe = code.replace(/<\/script/gi, '<\\/script');
      body = `<div id="app"></div><script>try{${safe}\n}catch(e){document.body.insertAdjacentHTML('beforeend',
        '<pre style="color:#b42318;white-space:pre-wrap">'+String(e && e.stack || e)+'</pre>')}<\/script>`;
    } else {
      body = code;
    }
    const css = overlay ? OVERLAY_CSS : BASE_CSS;
    const doc = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}${resize}</body></html>`;
    if (overlay) {
      return `<iframe class="md-frame md-frame-full" id="${id}" title="全页展示" loading="lazy" data-full="1"`
        + ` sandbox="allow-scripts allow-popups allow-forms"`
        + ` style="position:fixed;inset:0;margin:0;width:100%;height:100%;border:0;background:transparent;pointer-events:none;z-index:4"`
        + ` srcdoc="${esc(doc)}"></iframe>`;
    }
    return `<iframe class="md-frame" id="${id}" title="内嵌展示" loading="lazy" sandbox="allow-scripts allow-popups allow-forms" style="height:${height}px" srcdoc="${esc(doc)}"></iframe>`;
  }

  /* ---------- 画布组件（```board 块） ---------- */
  // 存的 JSON：{ theme, blocks:[{ t, w, ... }] }
  const THEMES = ['default', 'rose', 'mint', 'night'];

  function blockHtml(block, opts) {
    const preview = !!(opts && opts.preview);
    const allowOverlay = !!(opts && opts.allowOverlay);
    const b = block || {};
    const span = Number(b.w) === 2 ? 2 : 1;
    const cls = 'bcard b-' + String(b.t || 'unknown').replace(/[^a-z]/gi, '');
    const wrap = inner => `<div class="${cls}" style="grid-column:span ${span}">${inner}</div>`;
    const lines = s => String(s || '').split('\n').map(inline).join('<br>');
    switch (b.t) {
      case 'heading': return wrap(`<h2 class="b-heading">${inline(b.text || '')}</h2>`);
      case 'text': return wrap(`<div class="b-text">${lines(b.text)}</div>`);
      case 'quote': return wrap(`<blockquote class="b-quote">${lines(b.text)}</blockquote>`);
      case 'divider': return `<hr class="b-divider" style="grid-column:span ${span}">`;
      case 'image': {
        const u = safeUrl(b.url);
        if (!u) return wrap('<p class="mini">（图片地址无效）</p>');
        return wrap(`<figure class="b-fig"><img src="${u}" alt="${esc(b.cap || '')}" loading="lazy" decoding="async">`
          + (b.cap ? `<figcaption>${esc(b.cap)}</figcaption>` : '') + '</figure>');
      }
      case 'gallery': {
        const urls = (Array.isArray(b.urls) ? b.urls : []).map(safeUrl).filter(Boolean).slice(0, 12);
        if (!urls.length) return wrap('<p class="mini">（相册还没有图片）</p>');
        return wrap(`<div class="b-gal">${urls.map(u => `<img src="${u}" alt="" loading="lazy" decoding="async">`).join('')}</div>`);
      }
      case 'link': {
        const u = safeUrl(b.url);
        if (!u) return wrap('<p class="mini">（链接无效）</p>');
        return wrap(`<a class="b-link" href="${u}" target="_blank" rel="noopener noreferrer">`
          + `<b>${esc(b.label || u)}</b>${b.desc ? `<span>${esc(b.desc)}</span>` : ''}<i>↗</i></a>`);
      }
      case 'html': return wrap(frame('html', String(b.code || ''), b.h || 260, false));
      case 'js': return wrap(frame('js', String(b.code || ''), b.h || 220, false));
      case 'md': return wrap(`<div class="b-md">${render(String(b.text || ''), { overlay: !preview && !!b.full && allowOverlay })}</div>`);
      default: return '';
    }
  }

  function renderBoard(raw, allowOverlay) {
    let board;
    try { board = JSON.parse(raw); } catch {
      return `<pre class="md-pre"><code>${esc(raw)}</code></pre>`;
    }
    const blocks = Array.isArray(board.blocks) ? board.blocks.slice(0, 80) : [];
    const theme = THEMES.includes(board.theme) ? board.theme : 'default';
    if (!blocks.length) return `<div class="md-board theme-${theme}"><p class="mini">（这个画布还是空的）</p></div>`;
    return `<div class="md-board theme-${theme}">${blocks.map(b => blockHtml(b, { allowOverlay })).join('')}</div>`;
  }

  /* ---------- 块级 ---------- */
  function render(md, opts) {
    const allowOverlay = !!(opts && opts.overlay);
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    const out = [];
    const fence = l => /^ {0,3}```/.test(l);
    const hr = l => /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(l);
    const quote = l => /^ {0,3}>/.test(l);
    const listM = l => /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    const tableSep = l => /^ {0,3}\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

    function parseList(start, indent) {
      const first = listM(lines[start]);
      const ordered = /^\d/.test(first[2]);
      const items = [];
      let j = start;
      while (j < lines.length) {
        const m = listM(lines[j]);
        if (!m) break;
        const ind = m[1].length;
        if (ind < indent) break;
        if (ind > indent) {
          const [sub, nj] = parseList(j, ind);
          if (items.length) items[items.length - 1].sub += sub;
          j = nj;
          continue;
        }
        if (/^\d/.test(m[2]) !== ordered) break;
        let text = m[3];
        j++;
        while (j < lines.length) {
          if (!lines[j].trim()) break;
          if (listM(lines[j])) break;
          if (lines[j].match(/^\s*/)[0].length <= indent) break;
          text += ' ' + lines[j].trim();
          j++;
        }
        items.push({ text: inline(text), sub: '' });
      }
      const tag = ordered ? 'ol' : 'ul';
      const n = Number(first[2]);
      const attr = ordered && n !== 1 ? ` start="${n}"` : '';
      return [`<${tag}${attr}>${items.map(it => `<li>${it.text}${it.sub}</li>`).join('')}</${tag}>`, j];
    }

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      // 代码块 / 展示块
      if (fence(line)) {
        const info = line.replace(/^ {0,3}```/, '').trim();
        const buf = [];
        i++;
        while (i < lines.length && !/^ {0,3}```\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        if (i < lines.length) i++;
        const toks = info.split(/\s+/).filter(Boolean);
        const lang = (toks[0] || '').toLowerCase();
        const overlay = allowOverlay && toks.includes('full');
        const h = Number((toks.find(x => /^\d+$/.test(x)) || '').replace(/[^\d]/g, ''));
        const code = buf.join('\n');
        if (lang === 'html' || lang === 'js') out.push(frame(lang, code, h, overlay));
        else if (lang === 'board') out.push(renderBoard(code, allowOverlay));
        else out.push(`<pre class="md-pre"><code>${esc(code)}</code></pre>`);
        continue;
      }

      // 标题
      const hm = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (hm) { out.push(`<h${hm[1].length}>${inline(hm[2])}</h${hm[1].length}>`); i++; continue; }

      // 分隔线
      if (hr(line)) { out.push('<hr>'); i++; continue; }

      // 引用
      if (quote(line)) {
        const buf = [];
        while (i < lines.length && quote(lines[i])) {
          buf.push(lines[i].replace(/^ {0,3}>\s?/, ''));
          i++;
        }
        out.push(`<blockquote>${render(buf.join('\n'))}</blockquote>`);
        continue;
      }

      // 列表
      if (listM(line)) {
        const [html, ni] = parseList(i, listM(line)[1].length);
        out.push(html);
        i = ni;
        continue;
      }

      // 表格
      if (line.includes('|') && i + 1 < lines.length && tableSep(lines[i + 1])) {
        const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
        const head = cells(line);
        const aligns = cells(lines[i + 1]).map(c =>
          c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(cells(lines[i])); i++; }
        const th = head.map((c, k) => `<th${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${inline(c)}</th>`).join('');
        const tr = rows.map(r => `<tr>${head.map((_, k) =>
          `<td${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${inline(r[k] || '')}</td>`).join('')}</tr>`).join('');
        out.push(`<table class="md-table"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`);
        continue;
      }

      // 单独一行的图片：直接成块，避免套进 <p>
      const imgOnly = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line);
      if (imgOnly) {
        const u = safeUrl(imgOnly[2]);
        out.push(u
          ? `<figure class="md-fig"><img src="${u}" alt="${esc(imgOnly[1])}" loading="lazy" decoding="async">`
            + (imgOnly[1] ? `<figcaption>${esc(imgOnly[1])}</figcaption>` : '') + '</figure>'
          : `<p>${inline(line.trim())}</p>`);
        i++;
        continue;
      }

      // 段落
      const para = [];
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) break;
        if (para.length && (listM(l) || fence(l) || hr(l) || quote(l) ||
          (/^ {0,3}#{1,6}\s+/.test(l)) ||
          (l.includes('|') && i + 1 < lines.length && tableSep(lines[i + 1])))) break;
        para.push(l);
        i++;
      }
      if (para.length) {
        out.push(`<p>${para.map((l, k) => inline(l) + (k < para.length - 1 ? '<br>' : '')).join('')}</p>`);
      } else {
        i++;
      }
    }
    return out.join('\n');
  }

  /* iframe 高度回传：只认自己生成的 id */
  let listening = false;
  function mountMd() {
    if (listening || !global.addEventListener) return;
    listening = true;
    global.addEventListener('message', e => {
      const d = e.data;
      if (d && d.__home === 1 && d.id) {
        const hf = document.getElementById(d.id);
        if (hf && hf.tagName === 'IFRAME') hf.style.height = Math.min(4000, Math.max(240, Number(d.h) || 240)) + 'px';
        return;
      }
      if (!d || d.__md !== 1 || !d.id) return;
      const f = document.getElementById(d.id);
      if (f && f.tagName === 'IFRAME') f.style.height = Math.min(900, Math.max(80, Number(d.h) || 80)) + 'px';
    });
    // 覆盖层 pointer-events:none 收不到键盘，方向键靠外层转发
    global.addEventListener('keydown', e => {
      if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key)) return;
      const full = document.querySelectorAll('iframe[data-full]');
      if (!full.length) return;
      full.forEach(f => { try { f.contentWindow && f.contentWindow.postMessage({ __mdKey: e.key }, '*'); } catch (_) {} });
    });
  }

  global.renderMd = render;
  global.renderBoard = renderBoard;
  global.renderBoardBlock = (b, preview) => blockHtml(b, { preview: !!preview });
  global.mountMd = mountMd;
})(typeof window !== 'undefined' ? window : globalThis);
