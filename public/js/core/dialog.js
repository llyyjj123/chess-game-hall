/* ===============================================================
   js/core/dialog.js
   核心 · 应用内对话框与轻提示（替代原生 alert / confirm）
   - Dialog.confirm(message, opts) → Promise<boolean>
   - Dialog.alert(message, opts)   → Promise<void>
   - Dialog.form(opts)            → Promise<string|null> 多行文本框（导出 / 导入棋谱）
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

  function enqueue(run) {
    const p = chain.then(run, run);
    chain = p.then(() => {}, () => {});
    return p;
  }

  function open(opts) {
    return enqueue(() => openNow(opts));
  }

  // 多行文本框对话框（导出 / 导入棋谱共用）：
  //   readOnly + copyable → 只读展示，附「复制」按钮；
  //   否则 → 可编辑，确定时 resolve 文本框内容，取消 / Esc resolve null
  function openFormNow(opts) {
    return new Promise((resolve) => {
      const host = ensureLayer();
      const prevFocus = document.activeElement;
      const box = el('div', 'dlg-box');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.tabIndex = -1;

      if (opts.title) {
        const title = el('h3', 'dlg-title', opts.title);
        title.id = 'dlgFormTitle';
        box.appendChild(title);
        box.setAttribute('aria-labelledby', 'dlgFormTitle');
      }
      if (opts.hint) {
        const hint = el('p', 'dlg-msg', opts.hint);
        box.appendChild(hint);
      }
      const ta = document.createElement('textarea');
      ta.className = 'dlg-textarea';
      ta.value = opts.value;
      ta.rows = opts.rows;
      ta.spellcheck = false;
      if (opts.placeholder) ta.placeholder = opts.placeholder;
      if (opts.readOnly) ta.readOnly = true;
      ta.setAttribute('aria-label', opts.title || '棋谱文本');
      box.appendChild(ta);

      const actions = el('div', 'dlg-actions');
      let cancelBtn = null;
      if (opts.showCancel) {
        cancelBtn = el('button', 'btn dlg-btn', opts.cancelText);
        cancelBtn.type = 'button';
        actions.appendChild(cancelBtn);
      }
      let copyBtn = null;
      if (opts.copyable) {
        copyBtn = el('button', 'btn dlg-btn', '复制');
        copyBtn.type = 'button';
        actions.appendChild(copyBtn);
      }
      const okBtn = el('button', 'btn primary dlg-btn', opts.okText);
      okBtn.type = 'button';
      actions.appendChild(okBtn);
      box.appendChild(actions);

      host.textContent = '';
      host.appendChild(box);
      host.hidden = false;

      const focusables = [ta, cancelBtn, copyBtn, okBtn].filter(Boolean);
      ta.focus();
      if (!opts.readOnly) {
        try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch { /* 某些环境不支持 */ }
      }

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
          close(null);
          return;
        }
        if (e.key !== 'Tab') return;
        const idx = focusables.indexOf(document.activeElement);
        const next = e.shiftKey
          ? focusables[(idx <= 0 ? focusables.length : idx) - 1]
          : focusables[(idx + 1) % focusables.length];
        e.preventDefault();
        next.focus();
      }

      document.addEventListener('keydown', onKey, true);
      okBtn.addEventListener('click', () => close(ta.value));
      if (cancelBtn) cancelBtn.addEventListener('click', () => close(null));
      if (copyBtn) {
        copyBtn.addEventListener('click', () => {
          copyText(ta.value).then((ok) => {
            if (ok) { toast('已复制到剪贴板'); ta.focus(); }
            else {
              try { ta.focus(); ta.select(); } catch { /* 忽略 */ }
              toast('复制失败，请手动全选复制');
            }
          });
        });
      }
      host.addEventListener('mousedown', (e) => {
        if (e.target === host) close(null);
      });
    });
  }

  // 复制到剪贴板：优先 Clipboard API，失败回退 execCommand（http 局域网 / Electron 也可用）
  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand && document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch { return false; }
  }

  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
      }
    } catch { /* 忽略，走回退方案 */ }
    return Promise.resolve(fallbackCopy(text));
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
    form(opts) {
      const o = opts || {};
      const normalized = {
        title: o.title || '',
        hint: o.hint || '',
        value: String(o.value == null ? '' : o.value),
        placeholder: o.placeholder || '',
        readOnly: !!o.readOnly,
        copyable: !!o.copyable,
        okText: o.okText || '确定',
        cancelText: o.cancelText || '取消',
        showCancel: o.showCancel !== false,
        rows: o.rows || 8,
      };
      return enqueue(() => openFormNow(normalized));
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
