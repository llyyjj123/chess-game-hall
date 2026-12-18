/* ===============================================================
   js/core/theme.js
   核心 · 界面主题（深 / 浅）与棋盘主题（木质 / 现代 / 夜间）切换
   两者互相独立：界面主题写 <html data-theme>，棋盘主题写 <html data-board>，
   都由 CSS 变量驱动；初始值在 <head> 的 theme-init.js 里提前读取（避免刷新闪白），
   这里只负责绑定按钮与写回 localStorage。
   =============================================================== */

const BOARD_THEMES = [
  { id: 'wood', label: '木质' },
  { id: 'modern', label: '现代' },
  { id: 'night', label: '夜间' },
];

(function () {
  const root = document.documentElement;
  const btn = document.getElementById('themeToggle');
  const label = document.getElementById('themeLabel');
  const boardBtn = document.getElementById('boardToggle');
  const boardLabel = document.getElementById('boardLabel');

  function current() {
    return root.dataset.theme === 'light' ? 'light' : 'dark';
  }

  function syncLabel() {
    if (label) label.textContent = current() === 'light' ? '浅色' : '深色';
  }

  // 棋盘配色来自 CSS 变量，缓存必须失效后重绘
  function redraw() {
    if (typeof invalidateThemeCache === 'function') invalidateThemeCache();
    if (typeof activeGame !== 'undefined' && activeGame && activeGame.render) activeGame.render();
  }

  function apply(theme) {
    root.dataset.theme = theme;
    syncLabel();
    try { localStorage.setItem('chess-theme', theme); } catch { /* 隐私模式忽略 */ }
    redraw();
  }

  function currentBoard() {
    const id = root.dataset.board;
    return BOARD_THEMES.some((t) => t.id === id) ? id : 'wood';
  }

  function syncBoardLabel() {
    const t = BOARD_THEMES.find((x) => x.id === currentBoard());
    if (boardLabel) boardLabel.textContent = t ? t.label : '木质';
  }

  function applyBoard(id) {
    root.dataset.board = id;
    syncBoardLabel();
    try { localStorage.setItem('chess-board', id); } catch { /* 隐私模式忽略 */ }
    redraw();
  }

  if (btn) {
    btn.addEventListener('click', () => apply(current() === 'light' ? 'dark' : 'light'));
  }
  if (boardBtn) {
    boardBtn.addEventListener('click', () => {
      const i = BOARD_THEMES.findIndex((t) => t.id === currentBoard());
      applyBoard(BOARD_THEMES[(i + 1) % BOARD_THEMES.length].id);
    });
  }
  syncLabel();
  syncBoardLabel();
})();
