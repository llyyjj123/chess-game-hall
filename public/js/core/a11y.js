/* ===============================================================
   js/core/a11y.js
   无障碍 · 高对比度模式开关
   值写在 <html data-contrast="high|normal">，由 CSS 变量覆盖实现；
   初始值在 <head> 的 theme-init.js 里提前读取（系统 prefers-contrast: more
   会自动开启，用户手动关掉后以用户选择为准）。
   =============================================================== */

const A11y = (() => {
  const root = document.documentElement;

  function on() {
    return root.dataset.contrast === 'high';
  }

  function syncButton() {
    const btn = document.getElementById('contrastToggle');
    const label = document.getElementById('contrastLabel');
    if (!btn) return;
    btn.setAttribute('aria-pressed', on() ? 'true' : 'false');
    if (label) label.textContent = on() ? '高对比 · 开' : '高对比';
  }

  function apply(v) {
    root.dataset.contrast = v ? 'high' : 'normal';
    try { localStorage.setItem('chess-contrast', v ? 'high' : 'normal'); } catch { /* 隐私模式忽略 */ }
    syncButton();
    // 棋盘配色也走 CSS 变量，若高对比块里覆盖了棋子/高亮色，需要让缓存失效并重绘
    if (typeof invalidateThemeCache === 'function') invalidateThemeCache();
    if (typeof activeGame !== 'undefined' && activeGame && activeGame.render) activeGame.render();
  }

  const btn = document.getElementById('contrastToggle');
  if (btn) btn.addEventListener('click', () => apply(!on()));

  // 系统偏好变化时跟随（用户手动设过则不再自动覆盖）
  if (window.matchMedia) {
    try {
      const mq = window.matchMedia('(prefers-contrast: more)');
      const onChange = () => {
        let saved = null;
        try { saved = localStorage.getItem('chess-contrast'); } catch { /* 忽略 */ }
        if (saved) return;
        root.dataset.contrast = mq.matches ? 'high' : '';
        syncButton();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
    } catch { /* 老浏览器没有 matchMedia 监听 */ }
  }

  syncButton();

  return { get on() { return on(); }, apply };
})();
