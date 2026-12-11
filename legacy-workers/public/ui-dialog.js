// 站内 alert / confirm / prompt，用主题化的 <dialog>，不弹浏览器原生框。
// Esc、点空白、点「取消」都算取消；按住标题能拖动。
// 用法（都返回 Promise）：
//   await siteAlert('保存失败：没有权限', { title: '出错了' });
//   if (!(await siteConfirm('封禁这个账号？', { danger: true, okText: '封禁' }))) return;
//   const reason = await sitePrompt('退回原因（会给用户看）', { value: '' });
(function () {
  let dlg = null;
  let settle = null;
  let drag = null;

  const cancelValue = () => dlg.dataset.kind === 'prompt' ? null : dlg.dataset.kind === 'confirm' ? false : undefined;

  function ensure() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'site-dlg';
    dlg.innerHTML = `
      <h3></h3>
      <p class="site-dlg-msg"></p>
      <div class="site-dlg-input" hidden><input type="text"></div>
      <div class="actions">
        <button type="button" class="btn ghost" data-cancel>取消</button>
        <button type="button" class="btn" data-ok>确定</button>
      </div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('cancel', e => {
      e.preventDefault();
      done(cancelValue());
    });
    dlg.addEventListener('close', () => {
      if (!settle) return;
      done(cancelValue());
    });
    // 只有点 ::backdrop 才算取消，盒子里面的留白不算
    dlg.addEventListener('click', e => {
      if (e.target !== dlg) return;
      const r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) done(cancelValue());
    });
    dlg.querySelector('h3').addEventListener('pointerdown', startDrag);
    dlg.querySelector('[data-cancel]').onclick = () => done(cancelValue());
    dlg.querySelector('[data-ok]').onclick = () => {
      if (dlg.dataset.kind === 'prompt') return done(dlg.querySelector('input').value);
      done(dlg.dataset.kind === 'confirm' ? true : undefined);
    };
    dlg.querySelector('input').addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); dlg.querySelector('[data-ok]').click(); }
    });
    return dlg;
  }

  function startDrag(e) {
    if (e.button !== 0) return;
    const r = dlg.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    dlg.style.margin = '0';
    dlg.style.position = 'fixed';
    dlg.style.left = r.left + 'px';
    dlg.style.top = r.top + 'px';
    e.preventDefault();
  }
  window.addEventListener('pointermove', e => {
    if (!drag || !dlg) return;
    const r = dlg.getBoundingClientRect();
    const x = Math.min(Math.max(8, e.clientX - drag.dx), Math.max(8, innerWidth - r.width - 8));
    const y = Math.min(Math.max(8, e.clientY - drag.dy), Math.max(8, innerHeight - r.height - 8));
    dlg.style.left = x + 'px';
    dlg.style.top = y + 'px';
  });
  window.addEventListener('pointerup', () => { drag = null; });
  window.addEventListener('pointercancel', () => { drag = null; });

  function done(value) {
    const fn = settle;
    settle = null;
    drag = null;
    if (dlg.open) dlg.close();
    if (fn) fn(value);
  }

  function open(kind, message, opts) {
    opts = opts || {};
    const d = ensure();
    return new Promise(res => {
      // 上一个还没关：先按取消收掉，别留悬着的 Promise
      if (settle) done(kind === 'prompt' ? null : kind === 'confirm' ? false : undefined);
      settle = res;
      // 上次可能被拖走过，每次打开放回中间
      d.style.left = ''; d.style.top = ''; d.style.margin = ''; d.style.position = '';
      d.dataset.kind = kind;
      const title = opts.title != null ? opts.title : (kind === 'alert' ? '提示' : kind === 'confirm' ? '确认' : '请输入');
      d.querySelector('h3').textContent = title;
      d.querySelector('h3').hidden = !title;
      const msg = d.querySelector('.site-dlg-msg');
      msg.textContent = message == null ? '' : String(message);
      msg.hidden = !message;
      const wrap = d.querySelector('.site-dlg-input');
      const inp = d.querySelector('input');
      wrap.hidden = kind !== 'prompt';
      if (kind === 'prompt') {
        inp.value = opts.value == null ? '' : String(opts.value);
        inp.placeholder = opts.placeholder || '';
        inp.maxLength = opts.maxlength || 500;
      }
      const ok = d.querySelector('[data-ok]');
      ok.textContent = opts.okText || (kind === 'alert' ? '知道了' : '确定');
      ok.className = 'btn' + (opts.danger ? ' danger' : '');
      const cancel = d.querySelector('[data-cancel]');
      cancel.textContent = opts.cancelText || '取消';
      cancel.hidden = kind === 'alert' && opts.cancelable !== true;
      d.showModal();
      if (kind === 'prompt') { inp.focus(); inp.select(); } else ok.focus();
    });
  }

  window.siteAlert = (message, opts) => open('alert', message, opts);
  window.siteConfirm = (message, opts) => open('confirm', message, opts);
  window.sitePrompt = (message, opts) => open('prompt', message, opts);
})();
