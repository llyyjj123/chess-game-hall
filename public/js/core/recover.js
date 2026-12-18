/* ===============================================================
   js/core/recover.js
   异常恢复 · 单机对局快照 + 离开页面保护
   - 每手棋后把「着法列表」写进 localStorage，刷新 / 误关标签页 / 浏览器崩溃后可恢复
     （超过 24 小时的快照直接丢弃，避免下次打开还问「要不要恢复」）
   - 对局进行中挂 beforeunload 拦截，避免手滑刷新直接丢局
   快照只存着法（不存整盘克隆），恢复时用各棋种自己的落子方法重放，
   因此悔棋与复盘在恢复后依然可用。
   =============================================================== */

const GAME_LABELS = {
  'chinese-chess': '象棋',
  'gomoku': '五子棋',
  'chess': '国际象棋',
  'go': '围棋',
};

const GameRecovery = (() => {
  const KEY = 'chess:snapshot';
  const MAX_AGE_MS = 24 * 60 * 60 * 1000;   // 超过 24 小时的快照不再询问

  function store() {
    try { return window.localStorage; } catch { return null; }
  }

  function clear() {
    const s = store();
    if (!s) return;
    try { s.removeItem(KEY); } catch { /* 隐私模式忽略 */ }
  }

  // 从 moveHistory 抽出可序列化的着法（各棋种历史结构不同）
  function exportMoves(game) {
    return (game.moveHistory || []).map((e) => {
      if (e.pass) return { pass: true, player: e.player };
      if (e.move) {
        const m = e.move;
        const out = { fromRow: m.fromRow, fromCol: m.fromCol, toRow: m.toRow, toCol: m.toCol };
        if (m.promotion) out.promotion = m.promotion;
        return out;
      }
      return { row: e.row, col: e.col, player: e.player };
    });
  }

  // 挂载点：platform.js 的 updateMoveLog（四个棋种每手棋都会走那里）
  function save() {
    const s = store();
    const g = activeGame;
    if (!s || !g) return;
    if (g._restoring || g.multiplayer) return;   // 重放中 / 联机对局不写快照
    if (g.gameOver || !g.moveHistory || g.moveHistory.length === 0) { clear(); return; }
    try {
      s.setItem(KEY, JSON.stringify({
        gameId: activeGameId,
        difficulty: g.difficulty,
        boardSize: g.boardSize,
        moves: exportMoves(g),
        clock: (typeof LocalClock !== 'undefined' && LocalClock.exportState) ? LocalClock.exportState() : null,
        ts: Date.now(),
      }));
    } catch { /* 配额满 / 隐私模式：静默降级为「不提供恢复」 */ }
  }

  function replay(game, gameId, e) {
    if (gameId === 'chinese-chess' || gameId === 'chess') {
      game._executeMove(e);
      return;
    }
    if (gameId === 'gomoku') {
      game.currentPlayer = e.player;
      game._placeStone(e.row, e.col, e.player);
      game.currentPlayer = 3 - e.player;
      return;
    }
    if (gameId === 'go') {
      game.currentPlayer = e.player;
      if (e.pass) game._recordPass();
      else game._placeStone(e.row, e.col);
      game.currentPlayer = 3 - e.player;
    }
  }

  function restore(snap) {
    const g = activeGame;
    g.newGame();   // 清空棋盘 / 历史 / 棋谱，并取消在途搜索
    if (snap.gameId === 'go' && snap.boardSize && g.boardSize !== snap.boardSize) {
      g.boardSize = snap.boardSize;
      g._calcSizes();
    }
    if (typeof snap.difficulty === 'number') g.difficulty = snap.difficulty;
    g._restoring = true;   // 重放期间不触发 AI、不播音效
    try {
      for (const e of snap.moves) replay(g, snap.gameId, e);
    } finally {
      g._restoring = false;
    }
    // 恢复快照里的单机计时（与着法数对得上才恢复，否则从 00:00 重新计）
    if (snap.clock && typeof LocalClock !== 'undefined' && LocalClock.restoreState
        && Array.isArray(snap.clock.ledger) && snap.clock.ledger.length === snap.moves.length) {
      LocalClock.restoreState(snap.clock);
    }
    if (typeof updateSidePanel === 'function') updateSidePanel();
    g.render();
    updateUI();
    save();
  }

  // 启动后调用：有快照就问一句，没快照什么都不做
  async function offer() {
    const s = store();
    if (!s) return;
    let snap;
    try { snap = JSON.parse(s.getItem(KEY) || 'null'); } catch { clear(); return; }
    if (!snap || !snap.gameId || !Array.isArray(snap.moves) || snap.moves.length === 0) {
      clear();
      return;
    }
    if (typeof snap.ts === 'number' && Date.now() - snap.ts > MAX_AGE_MS) {
      clear();   // 太旧的残局不再打扰
      return;
    }
    if (typeof mp !== 'undefined' && mp.roomId) return;   // 联机对局由 rejoin 机制负责，不碰单机快照
    if (snap.gameId !== activeGameId) await switchGame(snap.gameId);
    const label = GAME_LABELS[snap.gameId] || snap.gameId;
    const ok = await Dialog.confirm(
      `检测到未完成的对局（${label}，共 ${snap.moves.length} 手），是否恢复？`,
      { title: '恢复对局', okText: '恢复', cancelText: '丢弃' }
    );
    if (!ok) { clear(); return; }
    restore(snap);
    Dialog.toast('已恢复上一局', { duration: 2500 });
  }

  // 正常单机对局进行中离开页面（刷新 / 关标签页）才拦一道：
  // 联机对局已支持刷新恢复、观战与本机复盘预览不属于本机对局，都不应弹离开确认
  window.addEventListener('beforeunload', (e) => {
    const g = activeGame;
    if (!g || g.gameOver || !g.moveHistory || g.moveHistory.length === 0) return;
    if (g.multiplayer || g.spectating || g.reviewing) return;
    e.preventDefault();
    e.returnValue = '';
  });

  return { save, clear, offer };
})();
