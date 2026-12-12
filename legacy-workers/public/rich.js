/* 题库富文本。先转义再拼白名单标签，裸 HTML 不认。
   支持粗体、斜体、行内代码、代码块、列表、引用、链接、裸链接、上下标。 */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const stash = [];
  function inline(s) {
    stash.length = 0;
    let out = String(s).replace(/`([^`\n]+)`/g, (_, c) => `\u0000${stash.push(`<code>${c}</code>`) - 1}\u0000`);
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener nofollow">$1</a>');
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
    out = out.replace(/\^([^\s^]+)\^/g, '<sup>$1</sup>');
    out = out.replace(/~([^\s~]+)~/g, '<sub>$1</sub>');
    // 裸链接，前面得是行首或空白，免得把 href 里的也算进去
    out = out.replace(/(^|[\s(（])(https?:\/\/[^\s<>"]+)/g,
      '$1<a href="$2" target="_blank" rel="noopener nofollow">$2</a>');
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
  }

  function blocks(text) {
    const lines = text.split('\n');
    const out = [];
    let para = [], list = null, quote = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
    const flushList = () => {
      if (list) { out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; }
    };
    const flushQuote = () => { if (quote.length) { out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; } };
    const flushAll = () => { flushPara(); flushList(); flushQuote(); };

    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      if (!line.trim()) { flushAll(); continue; }
      const bq = line.match(/^\s*>\s?(.*)$/);
      if (bq) { flushPara(); flushList(); quote.push(bq[1]); continue; }
      const ul = line.match(/^\s*[-*+]\s+(.*)$/);
      const ol = line.match(/^\s*(\d{1,2})[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara(); flushQuote();
        const tag = ul ? 'ul' : 'ol';
        if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
        list.items.push(ul ? ul[1] : ol[2]);
        continue;
      }
      flushList(); flushQuote();
      para.push(line.trim());
    }
    flushAll();
    return out.join('');
  }

  function render(text) {
    const src = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const out = [];
    const parts = src.split(/(```[^\n]*\n[\s\S]*?```)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('```')) {
        const m = part.match(/^```([^\n]*)\n([\s\S]*?)\n?```$/);
        if (m) {
          const lang = m[1].trim();
          out.push(`<pre><code${lang ? ` class="lang-${esc(lang)}"` : ''}>${m[2].replace(/\n$/, '')}</code></pre>`);
          continue;
        }
      }
      out.push(blocks(part));
    }
    return out.join('');
  }

  window.renderRich = render;
  window.renderRichText = text => esc(text);   // 纯文本走这个转义
})();
