/* ===============================================================
   js/core/clock.js
   单机对局计时 · 双方累计用时（可选，默认开）
   挂在两个「所有棋种都会走到」的公共点上：
     · updateMoveLog()  —— 每手棋后结算「刚走棋的一方」的用时
     · clearMoveLog()   —— 新开局 / 切棋种时清零
   联机对局由 net/multiplayer.js 的 mpClocks 负责，这里自动隐藏。
   =============================================================== */

const LocalClock = (() => {
  // 各棋种先后手：[先手, 后手]
  const SIDES = {
    'chinese-chess': ['red', 'black'],
    'chess': ['white', 'black'],
    'gomoku': ['black', 'white'],
    'go': ['black', 'white'],
  };

  let times = { red: 0, white: 0 };   // 各方累计毫秒
  let ledger = [];                    // 每手棋的用时记录 { side, ms }，与 moveHistory 一一对应
  let since = 0;                      // 当前回合开始时间戳
  let running = false;                // 是否在计时
  let reviewPauseAt = 0;              // 进入复盘时的时间戳（复盘期间不计入用时）
  let timer = null;

  function enabled() {
    return prefGet('clock:local', '1') !== '0';
  }

  function online() {
    return !!(typeof mp !== 'undefined' && mp.roomId);
  }

  function pair() {
    return SIDES[activeGameId] || SIDES['chinese-chess'];
  }

  // 当前轮到哪一方（各棋种字段不同：象棋/国象用 currentTurn，五子/围用 currentPlayer）
  function turnSide(g) {
    if (!g) return pair()[0];
    if (g.currentPlayer !== undefined) return g.currentPlayer === 1 ? 'black' : 'white';
    if (activeGameId === 'chinese-chess') return g.currentTurn === 0 ? 'red' : 'black';
    return g.currentTurn === 0 ? 'white' : 'black';
  }

  function syncLabels() {
    const [a, b] = pair();
    const la = document.getElementById('localClockFirstLabel');
    const lb = document.getElementById('localClockSecondLabel');
    if (la) la.textContent = getMPSideLabel(a, activeGameId);
    if (lb) lb.textContent = getMPSideLabel(b, activeGameId);
  }

  function fmt(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  // 复盘期间暂停计时：进入复盘记住时刻，退出复盘把 since 顺延掉这段时长
  function syncReviewPause(g) {
    if (!g) return;
    const reviewing = !!g.reviewing;
    if (reviewing && !reviewPauseAt) {
      reviewPauseAt = Date.now();
    } else if (!reviewing && reviewPauseAt) {
      const paused = Math.max(0, Date.now() - reviewPauseAt);
      reviewPauseAt = 0;
      if (running && since) since += paused;
    }
  }

  function render() {
    const box = document.getElementById('localClocks');
    if (!box) return;
    const show = enabled() && !online();
    if (box.hidden === show) box.hidden = !show;
    if (!show) return;

    const g = activeGame;
    syncReviewPause(g);
    const [a, b] = pair();
    const cur = turnSide(g);
    const reviewing = !!(g && g.reviewing);
    const live = (running && g && !g.gameOver && !reviewing && since) ? Math.max(0, Date.now() - since) : 0;

    const firstMs = (times[a] || 0) + (cur === a ? live : 0);
    const secondMs = (times[b] || 0) + (cur === b ? live : 0);

    const elA = document.getElementById('localClockFirst');
    const elB = document.getElementById('localClockSecond');
    if (elA) {
      setText(elA.querySelector('.mp-clock-time'), fmt(firstMs));
      elA.classList.toggle('active', running && !reviewing && cur === a);
    }
    if (elB) {
      setText(elB.querySelector('.mp-clock-time'), fmt(secondMs));
      elB.classList.toggle('active', running && !reviewing && cur === b);
    }
  }

  // 每手棋后调用：把「刚走完的这一方」的这段用时记入累计
  function onMove() {
    const g = activeGame;
    if (!g || g._restoring || g.multiplayer) return;
    const now = Date.now();
    const [a, b] = pair();
    // 各棋种调用 updateMoveLog 的时机不统一（象棋 / 国象 / 五子 / 围棋在换手前，
    // 象棋 AI 等路径又在换手后），不能看 currentTurn 判断刚走完的一方；
    // 四棋种都严格交替、先手先走，按已走着法数的奇偶即可可靠推出
    const n = (g.moveHistory && g.moveHistory.length) || 0;
    const moved = n % 2 === 1 ? a : b;
    let delta = 0;
    if (running && since && now >= since) {
      delta = now - since;
      times[moved] = (times[moved] || 0) + delta;
    }
    since = now;
    // 保证 ledger 与 moveHistory 一一对应（导入 / 恢复重放会留下占位空段）
    while (ledger.length < n - 1) ledger.push({ side: null, ms: 0 });
    ledger.push({ side: moved, ms: delta });
    if (ledger.length > n) ledger.length = n;
    if (g.gameOver) running = false;
    render();
  }

  // 悔棋：回滚被撤销步数对应的用时段
  function undo(steps) {
    const n = Math.max(0, steps | 0);
    for (let i = 0; i < n; i++) {
      const e = ledger.pop();
      if (e && e.side && e.ms) times[e.side] = Math.max(0, (times[e.side] || 0) - e.ms);
    }
    reviewPauseAt = 0;
    since = Date.now();
    if (activeGame && activeGame.gameOver) running = false;
    render();
  }

  function exportState() {
    return { times: { red: times.red || 0, white: times.white || 0 }, ledger: ledger.map((e) => ({ side: e.side, ms: e.ms })) };
  }

  function restoreState(data) {
    if (!data || typeof data !== 'object') return;
    const t = data.times || {};
    times = { red: Math.max(0, Number(t.red) || 0), white: Math.max(0, Number(t.white) || 0) };
    ledger = Array.isArray(data.ledger)
      ? data.ledger.map((e) => ({ side: (e && e.side) || null, ms: Math.max(0, Number(e && e.ms) || 0) }))
      : [];
    since = Date.now();
    reviewPauseAt = 0;
    running = !(activeGame && activeGame.gameOver);
    render();
  }

  // 新开局 / 切棋种：清零并重新开始计时
  function reset(gameId) {
    times = { red: 0, white: 0 };
    ledger = [];
    reviewPauseAt = 0;
    since = Date.now();
    running = true;
    if (gameId) syncLabels();
    render();
    startTicker();
  }

  // 计时器按需启动（不在模块加载时启动：Node 测试环境里加载脚本不应留下常驻定时器）
  function startTicker() {
    if (timer) return;
    timer = setInterval(() => {
      if (activeGame) {
        syncReviewPause(activeGame);
        if (activeGame.gameOver) running = false;
      }
      if (running || enabled()) render();
    }, 500);
    // Node 测试沙箱里 setInterval 返回的是 Timeout 对象，unref 一下免得测试进程被它拖住
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  // 供 updateUI 调用：联机切换 / 开关变化时同步显隐
  function sync() {
    if (activeGame && activeGame.gameOver) running = false;
    render();
  }

  return { reset, onMove, render, sync, enabled, undo, exportState, restoreState };
})();
