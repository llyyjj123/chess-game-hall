/* ===============================================================
   js/core/events.js
   核心 · 全局事件绑定
   自 index.html 第 439-490 行原样搬移，逻辑未作任何改动。
   =============================================================== */

// ═══════════════════════════════════════════════════════
//  GLOBAL EVENT HANDLERS
// ═══════════════════════════════════════════════════════

// 棋盘输入（点击 / 拖拽 / 触摸）已迁到 core/pointer.js，
// 这里不再监听 canvas 的 click —— 否则会与 pointer 事件重复触发两次落子。

document.getElementById('btnNewGame').addEventListener('click', async () => {
  if (!activeGame) return;
  // 联机中重开会把 multiplayer 置 false 而 mp.roomId 仍在 → 局面错乱，直接拒绝
  if (activeGame.multiplayer && typeof mp !== 'undefined' && mp.roomId) return;
  const g = activeGame;
  if (g.moveHistory && g.moveHistory.length > 0 && !g.gameOver) {
    const ok = await Dialog.confirm('开始新游戏会清空当前对局，确定吗？', {
      title: '新游戏', okText: '开始新游戏', cancelText: '继续对局',
    });
    if (!ok) return;
  }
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
  // 单机计时同步回滚被撤销步数对应的用时段
  if (undone && typeof LocalClock !== 'undefined' && LocalClock.undo) LocalClock.undo(undone);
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
  // ← / → 复盘翻页；对话框打开时不响应，避免在弹层后面偷偷翻局面
  if (document.querySelector('.dlg-layer:not([hidden])')) return;
  if (e.key === 'ArrowLeft') reviewStep(-1);
  if (e.key === 'ArrowRight') reviewStep(1);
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
  // 观战者不落子、不参与 hash-check，可以安全复盘（实时着法由 mp 挂起，回到实时后补放）。
  if (activeGame.multiplayer && !activeGame.spectating) return;
  const n = activeGame.moveHistory.length;
  if (n === 0) return;
  if (!activeGame.reviewing) {
    if (delta > 0) return;
    activeGame.enterReview();
    activeGame.setReviewPly(n - 1);
  } else {
    const nxt = activeGame._reviewPly + delta;
    if (nxt >= n) {
      activeGame.exitReview();
      if (typeof mp !== 'undefined' && mp.flushSpectateQueue) mp.flushSpectateQueue();
    } else activeGame.setReviewPly(nxt);
  }
  updateReviewUI();
}

// 直接跳到第 ply 手（棋谱列表点击 / 跳转用）。ply = 已走手数，0 表示初始局面。
function reviewJump(ply) {
  if (!activeGame || !activeGame.moveHistory) return;
  if (activeGame.aiThinking) return;
  if (activeGame.multiplayer && !activeGame.spectating) return;   // 联机玩家禁止复盘，见 reviewStep 的说明
  const n = activeGame.moveHistory.length;
  if (n === 0) return;
  const k = Math.max(0, Math.min(ply, n));
  if (!activeGame.reviewing) activeGame.enterReview();
  activeGame.setReviewPly(k);
  updateReviewUI();
}

function updateReviewUI() {
  const pos = document.getElementById('reviewPos');
  const prev = document.getElementById('btnRevPrev');
  const next = document.getElementById('btnRevNext');
  const live = document.getElementById('btnRevLive');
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
    // 联机对局中禁用复盘入口（观战者除外，见 reviewStep 的说明）
    const online = !!(activeGame.multiplayer && !activeGame.spectating && typeof mp !== 'undefined' && mp.roomId);
    prev.disabled = n === 0 || online;
    next.disabled = true;
  }
  if (live) live.disabled = !activeGame.reviewing;
}

document.getElementById('btnRevPrev').addEventListener('click', () => reviewStep(-1));
document.getElementById('btnRevNext').addEventListener('click', () => reviewStep(1));
document.getElementById('btnRevLive').addEventListener('click', () => {
  if (!activeGame || !activeGame.reviewing) return;
  activeGame.exitReview();
  if (typeof mp !== 'undefined' && mp.flushSpectateQueue) mp.flushSpectateQueue();
  updateReviewUI();
});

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

// 小屏（≤640px）底部抽屉：侧栏在窄屏上是屏幕下方的抽屉，
// 点「面板」展开 / 收起，点遮罩或按 Esc 关闭
(function () {
  const toggle = document.getElementById('drawerToggle');
  const panel = document.getElementById('sidePanel');
  const backdrop = document.getElementById('drawerBackdrop');
  if (!toggle || !panel) return;

  function isOpen() {
    return panel.classList.contains('is-open');
  }
  function setOpen(open) {
    if (open) panel.classList.add('is-open');
    else panel.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (backdrop) backdrop.hidden = !open;
  }

  toggle.addEventListener('click', () => setOpen(!isOpen()));
  if (backdrop) backdrop.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) setOpen(false);
  });
})();

