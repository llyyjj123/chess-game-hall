/* ===============================================================
   js/core/platform.js
   核心 · 游戏注册表与面板渲染
   自 index.html 第 288-438 行原样搬移，逻辑未作任何改动。
   =============================================================== */

// ═══════════════════════════════════════════════════════
//  PLATFORM
// ═══════════════════════════════════════════════════════

let activeGame = null;
let activeGameId = null;
const gameInstances = {};

// 棋种脚本按需加载：index.html 不再预置四个棋种，切到哪个才拉哪个
// （四个棋种合计约 190KB，首屏只需要象棋）。
const GAME_SOURCES = {
  'chinese-chess': 'js/games/chinese-chess.js',
  'gomoku': 'js/games/gomoku.js',
  'chess': 'js/games/chess.js',
  'go': 'js/games/go.js',
};
const gameLoadings = {};
let switchSeq = 0;

function registerGame(id, GameClass) {
  gameInstances[id] = new GameClass(canvas, ctx);
}

// 注入棋种脚本；脚本末尾会自行调用 registerGame() 完成注册
function loadGameScript(id) {
  if (gameInstances[id]) return Promise.resolve();
  if (gameLoadings[id]) return gameLoadings[id];
  const src = GAME_SOURCES[id];
  if (!src) return Promise.reject(new Error('未知棋种: ' + id));
  gameLoadings[id] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = assetUrl(src);
    s.onload = () => {
      if (gameInstances[id]) { resolve(); return; }
      delete gameLoadings[id];
      reject(new Error(src + ' 已加载但未注册棋种'));
    };
    s.onerror = () => {
      delete gameLoadings[id];
      s.remove();
      reject(new Error('加载失败: ' + src));
    };
    document.head.appendChild(s);
  });
  return gameLoadings[id];
}

// 加载期间禁用标签页，避免连点触发多次切换
function setTabsLoading(loading, pendingId) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.disabled = loading;
    b.classList.toggle('is-loading', loading && b.dataset.game === pendingId);
  });
}

async function switchGame(gameId) {
  if (activeGameId === gameId) return;
  // 观战中切换棋种：自动退出观战（_enterSpectate 内部切棋种时走 _enteringSpectate 标记跳过）
  if (typeof mp !== 'undefined' && mp.spectating && !mp._enteringSpectate) mp.leaveSpectate();
  // 联机对局中切换棋种必须退出房间：否则你还留在房间里，但 activeGame 已经换成别的棋种，
  // 对手那边仍在下原来的棋 —— 双方棋盘错位，而且对手完全不知道你切走了。
  if (typeof mp !== 'undefined' && mp.roomId) {
    const ok = await Dialog.confirm('你正在联机对局中，切换棋种将退出房间并通知对手。确定吗？', {
      title: '切换棋种', okText: '退出并切换', cancelText: '继续对局',
    });
    if (!ok) return;
    mp.leaveRoom();
  }

  const seq = ++switchSeq;
  if (!gameInstances[gameId]) {
    setTabsLoading(true, gameId);
    const statusEl = document.getElementById('statusText');
    if (statusEl) statusEl.textContent = '加载中…';
    try {
      await loadGameScript(gameId);
    } catch (err) {
      console.error('[platform] 棋种加载失败:', err);
      if (seq === switchSeq) {
        setTabsLoading(false);
        Dialog.alert('棋种加载失败，请检查网络后重试。', { title: '加载失败' });
      }
      return;
    }
    if (seq !== switchSeq) return;   // 加载期间又切了别的棋种，放弃这一次
  }
  setTabsLoading(false);

  if (activeGame && activeGame.reviewing) activeGame.exitReview();   // 切换前退出复盘，避免留下历史局面
  if (activeGame && activeGame.cleanup) activeGame.cleanup();

  activeGameId = gameId;
  activeGame = gameInstances[gameId];
  activeGame.init();

  // Update tabs
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelector(`[data-game="${gameId}"]`)?.classList.add('active');

  // Reset animation state
  animations.length = 0;
  if (animFrameId) { cancelAnimationFrame(animFrameId); animFrameId = null; }
  currentRenderFn = () => activeGame.render();
  currentRenderFn();

  // Clear move log
  document.getElementById('moveLog').innerHTML = '';

  // Update panel
  updateSidePanel();
  updateUI();
  if (typeof Guide !== 'undefined') Guide.refresh();
  if (typeof BoardInput !== 'undefined') BoardInput.reset();
  if (typeof LocalClock !== 'undefined') LocalClock.reset(gameId);
}

function updateSidePanel() {
  if (!activeGame) return;
  const panelEl = document.getElementById('panelControls');
  // 联机模式下面板只留房间相关控件：难度（围棋还有棋盘大小）在联机时一律不可用，
  // 置灰留着只会让人以为还能点 —— 直接不渲染。
  panelEl.innerHTML = getMPPanelHTML() + (multiplayerMode ? '' : (activeGame.getPanelHTML ? activeGame.getPanelHTML() : ''));

  // Bind multiplayer toggle
  document.getElementById('mpToggle').addEventListener('click', async function(e) {
    const btn = e.target.closest('.mp-btn');
    if (!btn) return;
    const nextOnline = btn.dataset.mode === 'online';
    if (nextOnline === multiplayerMode) return;   // 点当前已选模式不应清空对局
    const g = activeGame;
    const hasMoves = !!(g && g.moveHistory && g.moveHistory.length > 0 && !g.gameOver);
    if (hasMoves || mp.roomId) {
      const ok = await Dialog.confirm(
        '切换模式会重新开始对局' + (mp.roomId ? '并退出当前房间' : '') + '，确定吗？',
        { title: '切换模式', okText: '切换', cancelText: '继续对局' }
      );
      if (!ok) return;
    }
    this.querySelectorAll('.mp-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    multiplayerMode = nextOnline;
    if (mp.roomId) mp.leaveRoom();
    if (activeGame) activeGame.newGame();
    // 面板结构随模式变化（联机时不渲染游戏专属控件），必须整块重绘
    updateSidePanel();
  });

  // Re-bind panel events —— 联机模式下难度组没有渲染，各棋种的 bindPanelEvents
  // 都会直接 document.getElementById('xxDiffGroup').addEventListener(...)，不跳过会抛空指针
  if (!multiplayerMode && activeGame.bindPanelEvents) activeGame.bindPanelEvents();

  // 联机面板是刚重绘出来的，display 还停在模板里的 none，这里补一次同步
  if (typeof updateMPPanel === 'function') updateMPPanel();

  // Update captured area
  const capArea = document.getElementById('capturedArea');
  if (activeGame.getCapturedHTML) {
    capArea.innerHTML = activeGame.getCapturedHTML();
    capArea.style.display = '';
  } else {
    capArea.style.display = 'none';
  }

  // 额外操作按钮统一由 updateUI() 渲染（这里不再重复写一遍 innerHTML）
  updateUI();
}

// 只在内容真的变化时才写 DOM：避免同一文案重复写入触发屏幕阅读器反复播报
function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

// 额外操作区（认输 / 和棋 / 再来一局 / 围棋停着…）按签名做「按需重绘」：
// 原实现每次 updateUI 都整体替换 innerHTML，按钮在点击瞬间被重建会导致点击丢失。
let _extraSig = null;

function updateExtraActions() {
  const extraEl = document.getElementById('extraActions');
  if (!extraEl) return;
  // 观战中只读：不渲染任何操作按钮（认输 / 停着 / 和棋 / 重赛）
  let extraHTML = (!activeGame.spectating && activeGame.getExtraActionsHTML) ? activeGame.getExtraActionsHTML() : '';
  if (!activeGame.spectating && !activeGame.gameOver && activeGame.resign) {
    extraHTML += `<button class="btn" id="btnResign" style="width:100%">认输</button>`;
  }
  if (!activeGame.spectating && activeGame.multiplayer && !activeGame.gameOver && mp.roomId) {
    extraHTML += `<button class="btn" id="btnDraw" style="width:100%">提议和棋</button>`;
  }
  if (activeGame.multiplayer && activeGame.gameOver && mp.roomId) {
    extraHTML += `<button class="btn primary" id="btnRematch" style="width:100%">再来一局</button>`;
  }
  if (extraHTML === _extraSig) return;
  _extraSig = extraHTML;
  extraEl.innerHTML = extraHTML;
  extraEl.style.display = extraHTML ? '' : 'none';
  const resignBtn = document.getElementById('btnResign');
  if (resignBtn) resignBtn.onclick = () => {
    Dialog.confirm('确定认输？', { title: '认输', okText: '认输', cancelText: '继续对局' })
      .then((ok) => { if (ok) activeGame.resign(); });
  };
  const drawBtn = document.getElementById('btnDraw');
  if (drawBtn) drawBtn.onclick = () => mp.offerDraw();
  const rematchBtn = document.getElementById('btnRematch');
  if (rematchBtn) rematchBtn.onclick = () => mp.requestRematch();
}

function updateUI() {
  if (!activeGame) return;
  let dotClass = activeGame.statusDotClass || 'red';
  if (activeGame.multiplayer) {
    // 四个棋种的行棋方表示不同：五子棋/围棋用 currentPlayer(1/2)，
    // 象棋/国象用 currentTurn(0/1) —— 原实现只认 currentPlayer，
    // 导致象棋/国象联机时状态点恒为白色。
    let isMyTurn;
    if (activeGame.currentPlayer !== undefined) {
      isMyTurn = activeGame.currentPlayer === (activeGame.mySide === 'black' ? 1 : 2);
    } else {
      const myIdx = (activeGame.mySide === 'red' || activeGame.mySide === 'white') ? 0 : 1;
      isMyTurn = activeGame.currentTurn === myIdx;
    }
    dotClass = isMyTurn ? 'red' : 'white';
  } else if (activeGame.currentPlayer !== undefined) {
    dotClass = activeGame.currentPlayer === 1 ? 'red' : 'white';
  } else if (activeGame.currentTurn !== undefined) {
    dotClass = activeGame.currentTurn === 0 ? 'red' : 'black';
  }
  document.getElementById('statusDot').className = 'status-dot ' + dotClass;
  const statusText = activeGame.getStatusText();
  setText(document.getElementById('statusText'), statusText);
  setText(document.getElementById('moveHint'), activeGame.getHintText ? activeGame.getHintText() : '');

  // 屏幕阅读器：给棋盘一个会随局面更新的可读描述
  if (typeof canvas !== 'undefined' && canvas && canvas.setAttribute) {
    const gname = (typeof GAME_LABELS !== 'undefined' && GAME_LABELS[activeGameId]) ? GAME_LABELS[activeGameId] : '棋';
    const aria = gname + '棋盘：' + statusText + '。方向键移动光标，回车或空格选中 / 落子。';
    if (canvas.getAttribute('aria-label') !== aria) canvas.setAttribute('aria-label', aria);
  }

  // 额外操作按钮（认输 / 和棋 / 再来一局…）
  updateExtraActions();

  // 联机对局中：重开 / 悔棋 / 难度 / 棋盘尺寸都会重置本地棋盘，而 mp.roomId 仍在服务端房间里 ——
  // newGame() 会把 multiplayer 置 false，于是本地 AI 开始替对手走子，socket 仍继续灌入对手着法，
  // 双方局面直接错乱。与「悔棋」一致，联机时一律禁用。
  const online = !!(activeGame.multiplayer && typeof mp !== 'undefined' && mp.roomId);
  const newBtn = document.getElementById('btnNewGame');
  const undoBtn = document.getElementById('btnUndo');
  if (newBtn) newBtn.disabled = online;
  if (undoBtn) undoBtn.disabled = online;
  document.querySelectorAll('.diff-btn, .size-btn').forEach(b => { b.disabled = online; });

  // 联机模式（新游戏 / 悔棋 / 难度在联机时全部不可用）下整行隐藏，置灰只会让人误以为能点
  const mainActions = document.getElementById('mainActions');
  if (mainActions) mainActions.style.display = multiplayerMode ? 'none' : '';

  // 复盘工具条状态（updateReviewUI 定义在 events.js，加载顺序在后，故做存在性判断）
  if (typeof updateReviewUI === 'function') updateReviewUI();
  // 单机计时显隐（进入 / 离开联机房间时同步）
  if (typeof LocalClock !== 'undefined') LocalClock.sync();
  // 棋谱导入导出按钮显隐（仅象棋 / 国际象棋单机对局显示）
  if (typeof ReplayIO !== 'undefined') ReplayIO.sync();
}

function updateMoveLog(moveText) {
  const log = document.getElementById('moveLog');
  const div = document.createElement('div');
  div.className = 'move-log-row';
  div.dataset.ply = String(log.children.length);   // 第几手（0 起），点击时用来跳转复盘

  const total = log.children.length / 2 + 1;
  if (log.children.length % 2 === 0) {
    // Red's move (or first player)
    const num = document.createElement('span');
    num.className = 'move-log-num';
    num.textContent = `${total}. `;
    div.appendChild(num);
    const span = document.createElement('span');
    span.className = 'move-log-red';
    span.textContent = moveText;
    div.appendChild(span);
  } else {
    const span = document.createElement('span');
    span.className = 'move-log-black';
    span.textContent = moveText;
    div.appendChild(span);
  }
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  // 单机计时：每手棋后结算刚走完一方的用时（先结算，快照里的用时才是最新）
  if (typeof LocalClock !== 'undefined') LocalClock.onMove();
  // 四个棋种每手棋都会走到这里，正好作为「写恢复快照」的统一挂载点
  if (typeof GameRecovery !== 'undefined') GameRecovery.save();
}

// 棋谱列表点击 → 直接跳到那一手之后的局面（复盘）
document.getElementById('moveLog').addEventListener('click', (e) => {
  const row = e.target.closest('[data-ply]');
  if (!row || !activeGame) return;
  if (typeof reviewJump === 'function') reviewJump(parseInt(row.dataset.ply, 10) + 1);
});

function clearMoveLog() {
  document.getElementById('moveLog').innerHTML = '';
  if (typeof GameRecovery !== 'undefined') GameRecovery.clear();
  // 新开局 / 新棋种：单机计时清零重新开始
  if (typeof LocalClock !== 'undefined') LocalClock.reset(activeGameId);
}

