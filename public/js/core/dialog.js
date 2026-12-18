/* ===============================================================
   js/core/dialog.js
   核心 · 应用内对话框与轻提示（替代原生 alert / confirm）
   - Dialog.confirm(message, opts) → Promise<boolean>
   - Dialog.alert(message, opts)   → Promise<void>
   - Dialog.toast(message, opts)  → 非阻塞，2~4 秒自动消失
   所有文案一律用 textContent 写入，不拼 HTML（服务端下发的错误串不可信）。
   =============================================================== */

const Dialog = (() => {
  let layer = null;
  let toastLayer = null;
  // 同一时刻只显示一个对话框，后来的排队等待，避免两个决定互相覆盖
  let chain = Promise.resolve();

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function ensureLayer() {
    if (layer) return layer;
    layer = el('div', 'dlg-layer');
    layer.hidden = true;
    document.body.appendChild(layer);
    return layer;
  }

  function ensureToastLayer() {
    if (toastLayer) return toastLayer;
    toastLayer = el('div', 'dlg-toasts');
    document.body.appendChild(toastLayer);
    return toastLayer;
  }

  function openNow(opts) {
    return new Promise((resolve) => {
      const host = ensureLayer();
      const prevFocus = document.activeElement;
      const box = el('div', 'dlg-box');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.tabIndex = -1;

      if (opts.title) {
        const title = el('h3', 'dlg-title', opts.title);
        title.id = 'dlgTitle';
        box.appendChild(title);
        box.setAttribute('aria-labelledby', 'dlgTitle');
      }
      const msg = el('p', 'dlg-msg', opts.message);
      msg.id = 'dlgMsg';
      box.appendChild(msg);
      box.setAttribute('aria-describedby', 'dlgMsg');

      const actions = el('div', 'dlg-actions');
      let cancelBtn = null;
      if (opts.showCancel) {
        cancelBtn = el('button', 'btn dlg-btn', opts.cancelText);
        cancelBtn.type = 'button';
        actions.appendChild(cancelBtn);
      }
      const okBtn = el('button', 'btn primary dlg-btn', opts.okText);
      okBtn.type = 'button';
      actions.appendChild(okBtn);
      box.appendChild(actions);

      host.textContent = '';
      host.appendChild(box);
      host.hidden = false;

      const focusables = [cancelBtn, okBtn].filter(Boolean);
      okBtn.focus();

      function close(result) {
        document.removeEventListener('keydown', onKey, true);
        host.hidden = true;
        host.textContent = '';
        if (prevFocus && typeof prevFocus.focus === 'function') {
          try { prevFocus.focus(); } catch { /* 触发元素已被移除时忽略 */ }
        }
        resolve(result);
      }

      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          close(opts.showCancel ? false : true);
          return;
        }
        if (e.key !== 'Tab') return;
        // 焦点锁在对话框内，防止 Tab 跑到背后的棋盘上
        const idx = focusables.indexOf(document.activeElement);
        const next = e.shiftKey
          ? focusables[(idx <= 0 ? focusables.length : idx) - 1]
          : focusables[(idx + 1) % focusables.length];
        e.preventDefault();
        next.focus();
      }

      document.addEventListener('keydown', onKey, true);
      okBtn.addEventListener('click', () => close(true));
      if (cancelBtn) cancelBtn.addEventListener('click', () => close(false));
      // 点遮罩等同取消 / 关闭：不会误触发「确认」这类不可逆操作
      host.addEventListener('mousedown', (e) => {
        if (e.target === host) close(opts.showCancel ? false : true);
      });
    });
  }

  function open(opts) {
    const run = () => openNow(opts);
    const p = chain.then(run, run);
    chain = p.then(() => {}, () => {});
    return p;
  }

  function normalize(message, opts) {
    const o = opts || {};
    return {
      message: String(message == null ? '' : message),
      title: o.title || '',
      okText: o.okText || '确定',
      cancelText: o.cancelText || '取消',
      showCancel: !!o.showCancel,
    };
  }

  return {
    confirm(message, opts) {
      return open(Object.assign(normalize(message, opts), { showCancel: true }));
    },
    alert(message, opts) {
      return open(Object.assign(normalize(message, opts), { showCancel: false }));
    },
    toast(message, opts) {
      const o = opts || {};
      const host = ensureToastLayer();
      const node = el('div', 'dlg-toast' + (o.type ? ' is-' + o.type : ''), String(message == null ? '' : message));
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      host.appendChild(node);
      const life = o.duration || 3200;
      setTimeout(() => {
        node.classList.add('is-out');
        setTimeout(() => node.remove(), 220);
      }, life);
    },
  };
})();
