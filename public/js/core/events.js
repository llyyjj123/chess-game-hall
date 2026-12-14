/* ===============================================================
   js/core/events.js
   核心 · 全局事件绑定
   自 index.html 第 439-490 行原样搬移，逻辑未作任何改动。
   =============================================================== */

// ═══════════════════════════════════════════════════════
//  GLOBAL EVENT HANDLERS
// ═══════════════════════════════════════════════════════

canvas.addEventListener('click', (e) => {
  if (!activeGame) return;
  if (activeGame.reviewing) return;   // 复盘浏览中不接受落子

  const rect = canvas.getBoundingClientRect();
  // 用逻辑尺寸（CSS 像素）换算，不能用 canvas.width —— 后者已按 DPR 放大
  const scaleX = (activeGame.boardW || canvas.width) / rect.width;
  const scaleY = (activeGame.boardH || canvas.height) / rect.height;
  const mx = (e.clientX - rect.left) * scaleX;
  const my = (e.clientY - rect.top) * scaleY;

  if (activeGame.handleClick) activeGame.handleClick(mx, my);
});

document.getElementById('btnNewGame').addEventListener('click', () => {
  if (!activeGame) return;
  // 联机中重开会把 multiplayer 置 false 而 mp.roomId 仍在 → 局面错乱，直接拒绝
  if (activeGame.multiplayer && typeof mp !== 'undefined' && mp.roomId) return;
  clearMoveLog();
  if (activeGame.newGame) activeGame.newGame();
});

document.getElementById('btnUndo').addEventListener('click', () => {
  if (!activeGame || hasActiveAnimations() || activeGame.multiplayer) return;
  // undo() 返回实际撤销的步数（象棋/国象按回合可能是 1 或 2 步）。
  // 原实现固定按 undoLogCount 移除棋谱，会与实际撤销步数不一致。
  const undone = activeGame.undo ? (activeGame.undo() || 0) : 0;
  const log = document.getElementById('moveLog');
  for (let i = 0; i < undone; i++) {
    if (log.lastChild) log.removeChild(log.lastChild);
  }
});

// Tab switching
document.getElementById('gameTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab-btn');
  if (!btn) return;
  const gameId = btn.dataset.game;
  if (gameId) switchGame(gameId);
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  // 在输入框里打字时不能触发快捷键（房间号里输入 n/u 会误开新局 / 悔棋），
  // 也不能劫持带修饰键的浏览器快捷键（Ctrl+N / Ctrl+U 等）。
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // 升变对话框打开时不能触发快捷键：n 会同时命中对话框的按键映射，
  // 先开新局、再用旧局面捕获的 move/piece 落子，直接破坏棋盘。
  if (activeGame && activeGame.promotionPending) return;
  // 联机模式下「新游戏 / 悔棋」按钮整行隐藏（见 platform.js updateUI），
  // 快捷键必须跟着一起失效，否则按 N/U 仍会重置本地棋盘
  if (!multiplayerMode) {
    if (e.key === 'n' || e.key === 'N') document.getElementById('btnNewGame').click();
    if (e.key === 'u' || e.key === 'U') document.getElementById('btnUndo').click();
  }
  if (e.key === 'Escape' && activeGame && activeGame.clearSelection) activeGame.clearSelection();
});

console.log('🎮 棋类游戏大厅已就绪');
console.log('   Games: 象棋 | 五子棋 | 国际象棋 | 围棋');
console.log('   快捷键: N=新游戏 U=悔棋 Esc=取消');

// ── 复盘浏览 ──
// ◀ 进入复盘并后退一手；▶ 前进一步，走到末尾即回到实时。
function reviewStep(delta) {
  if (!activeGame || !activeGame.moveHistory) return;
  if (activeGame.aiThinking) return;            // AI 思考中不进入，避免局面被中途改写
  // 联机对局中禁止复盘：复盘会把 this.board 指向历史局面，此时
  // 1) 对手落子会被套用到错误局面（applyOpponentMove 读的就是 this.board）→ 双方失步；
  // 2) 服务端下发的 hash-check 会用历史局面算指纹 → 直接判「局面不一致」终止对局。
  if (activeGame.multiplayer) return;
  const n = activeGame.moveHistory.length;
  if (n === 0) return;
  if (!activeGame.reviewing) {
    if (delta > 0) return;
    activeGame.enterReview();
    activeGame.setReviewPly(n - 1);
  } else {
    const nxt = activeGame._reviewPly + delta;
    if (nxt >= n) activeGame.exitReview();
    else activeGame.setReviewPly(nxt);
  }
  updateReviewUI();
}

function updateReviewUI() {
  const pos = document.getElementById('reviewPos');
  const prev = document.getElementById('btnRevPrev');
  const next = document.getElementById('btnRevNext');
  if (!pos || !prev || !next || !activeGame) return;
  const n = activeGame.moveHistory ? activeGame.moveHistory.length : 0;
  if (activeGame.reviewing) {
    pos.textContent = '复盘 ' + activeGame._reviewPly + ' / ' + n;
    pos.classList.add('active');
    prev.disabled = activeGame._reviewPly <= 0;
    next.disabled = false;
  } else {
    pos.textContent = '实时';
    pos.classList.remove('active');
    // 联机对局中禁用复盘入口（见 reviewStep 的说明）
    const online = !!(activeGame.multiplayer && typeof mp !== 'undefined' && mp.roomId);
    prev.disabled = n === 0 || online;
    next.disabled = true;
  }
}

document.getElementById('btnRevPrev').addEventListener('click', () => reviewStep(-1));
document.getElementById('btnRevNext').addEventListener('click', () => reviewStep(1));

// 窗口尺寸变化时重算棋盘 —— 原实现只在初始化时算一次，
// 改窗口大小 / 手机横竖屏切换后棋盘不会跟着变。
let _resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(() => {
    if (!activeGame) return;
    if (activeGame._calcSizes) activeGame._calcSizes();
    if (activeGame.render) activeGame.render();
    if (typeof updateSidePanel === 'function') updateSidePanel();
  }, 120);
});

