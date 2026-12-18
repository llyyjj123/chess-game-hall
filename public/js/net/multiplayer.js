/* ===============================================================
   js/net/multiplayer.js
   联机 · 房间与 Socket.IO
   本版新增：走子序号、服务端校验回执、双端局面指纹、断线重连、对局计时。
   =============================================================== */

// ===================================================================
//  MULTIPLAYER MANAGER
// ===================================================================

let multiplayerMode = false;

// 玩家标识：用于断线后凭 roomId + playerId 恢复席位
function getPlayerId() {
  let id = prefGet('mp:playerId', '');
  if (!id) {
    id = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    prefSet('mp:playerId', id);
  }
  return id;
}

// 局面指纹：双方各自计算并上报，服务端比对，用于发现篡改/失步
function boardHash(board) {
  const s = JSON.stringify(board);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function fmtClock(ms) {
  if (!(ms > 0)) ms = 0;
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

// socket.io 客户端按需加载：本地对局完全不拉这 156KB（gzip 后约 37KB），
// 只有真正点「创建房间 / 加入房间」时才注入脚本。
let socketIOPromise = null;
function loadSocketIO() {
  if (typeof io === 'function') return Promise.resolve();
  if (socketIOPromise) return socketIOPromise;
  socketIOPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/socket.io/socket.io.js';
    s.onload = () => {
      if (typeof io === 'function') resolve();
      else { socketIOPromise = null; reject(new Error('socket.io 客户端未就绪')); }
    };
    s.onerror = () => {
      socketIOPromise = null;
      s.remove();
      reject(new Error('socket.io 客户端加载失败'));
    };
    document.head.appendChild(s);
  });
  return socketIOPromise;
}

class MultiplayerManager {
  constructor() {
    this.socket = null;
    this.roomId = null;
    this.mySide = null;
    this.oppSide = null;
    this.gameType = null;
    this.connected = false;
    this.seq = 0;
    this.clock = null;
    this.turn = null;
    this.turnStartedAt = 0;
    this.clockOffset = 0;
    this.clockPaused = false;
    this.offline = false;
    this.rejected = null;
    this._pendingAction = null;
    this._ticker = null;
  }

  /* ── 连接与事件 ── */
  async connect() {
    if (this.socket) return;
    await loadSocketIO();
    if (this.socket) return;   // 并发调用时只建一个连接
    this.socket = io();

    this.socket.on('connect', () => {
      this.connected = true;
      NetStatus.hide();
      // 断线重连：若原本在房间里，尝试恢复席位
      if (this.roomId) {
        this.socket.emit('rejoin-room', { roomId: this.roomId, playerId: getPlayerId(), seq: this.seq }, (res) => {
          if (!res || res.error) {
            Dialog.alert('房间已失效：' + ((res && res.error) || '未知原因'), { title: '房间已失效' });
            this.roomId = null;
            if (activeGame) { activeGame.multiplayer = false; activeGame.mySide = null; }
          } else {
            this.mySide = res.side;
            this.oppSide = res.opponentSide;
            // 断线期间漏掉的对局着法必须补放，否则双方局面不同步，
            // 下一次 hash-check 必然判「局面不一致」终止对局
            if (activeGame && Array.isArray(res.moves) && res.moves.length) {
              if (activeGame.moveHistory && activeGame.moveHistory.length === 0) {
                // 页面刷新过：本地没有历史，无法按「对手着法」回放（会把己方着法也当对手的）
                Dialog.alert('断线期间对局状态已丢失，需要重新开局', { title: '无法恢复对局' });
                this.leaveRoom();
                return;
              }
              // 离线期间被服务端拒绝的己方着法先撤掉
              while (typeof res.seq === 'number' && this.seq > res.seq
                     && activeGame.moveHistory.length > 0 && activeGame.revertLastMove) {
                activeGame.revertLastMove();
                this.seq -= 1;
              }
              for (const m of res.moves) {
                if (m.kind === 'pass') {
                  if (activeGame.applyOpponentPass) activeGame.applyOpponentPass();
                } else if (activeGame.applyOpponentMove) {
                  activeGame.applyOpponentMove(m.moveData);
                }
              }
            }
            this.seq = res.seq || 0;
            this.applyClock(res);
            if (activeGame) {
              activeGame.multiplayer = true;
              activeGame.mySide = this.mySide;
              activeGame.opponentSide = this.oppSide;
              // 恢复席位后必须重算朝向（刷新页面后 multiplayer 曾为 false）
              if (activeGame._calcSizes) activeGame._calcSizes();
              activeGame.render();
            }
          }
          updateMPPanel();
          updateUI();
        });
      }
      updateMPPanel();
    });

    this.socket.on('disconnect', () => {
      this.connected = false;
      NetStatus.show('与服务器断开，正在重连（最多 30 秒）…', 'warn');
      updateMPPanel();
    });

    this.socket.on('game-start', (p) => {
      this.oppSide = p.opponentSide;
      this.applyClock(p);
      // 房主在等待期间可能已经跟本地 AI 走过几手，开局必须重置
      if (activeGame) activeGame.newGame();
      if (activeGame) {
        activeGame.multiplayer = true;
        activeGame.mySide = this.mySide;
        activeGame.opponentSide = p.opponentSide;
        if (activeGame._calcSizes) { activeGame._calcSizes(); activeGame.render(); }
      }
      updateMPPanel();
      updateUI();
    });

    this.socket.on('opponent-move', ({ moveData }) => {
      if (activeGame && activeGame.applyOpponentMove) activeGame.applyOpponentMove(moveData);
    });

    this.socket.on('opponent-pass', () => {
      if (activeGame && activeGame.applyOpponentPass) activeGame.applyOpponentPass();
    });

    // 服务端回执：同步时钟与回合
    this.socket.on('move-ack', (p) => {
      this.applyClock(p);
      this._lastRejected = null;
      this._pendingAction = null;   // 被接受，本地那一手不用回滚
      updateMPPanel();
    });

    // 走子被服务端拒绝。原先只往控制台打一行日志，玩家看不到任何反馈，
    // 表现为「点了没反应」—— 这里改成明确提示（同一原因只提示一次，避免刷屏）。
    this.socket.on('move-rejected', ({ reason, seq }) => {
      this.rejected = reason;
      // sendMove() 是先自增 seq 再发，被拒后服务端并没有前进 —— 必须回滚到服务端权威值，
      // 否则本地 seq 永久超前，之后每一步都会被判 bad-seq，只能退房。
      if (typeof seq === 'number') this.seq = seq;
      console.warn('[MP] move rejected:', reason, '→ seq =', this.seq);
      // 本地是「先落子再发」，被拒后必须把刚落的那一手撤掉 ——
      // 否则棋盘永久多一手，下一次 hash-check 必然判不一致终止对局。
      if (this._pendingAction === 'move' && activeGame && activeGame.revertLastMove) {
        activeGame.revertLastMove();
      }
      this._pendingAction = null;
      if (this._lastRejected !== reason) {
        this._lastRejected = reason;
        const msg = reason === 'not-your-turn' ? '还没轮到你走棋'
                  : reason === 'bad-seq'      ? '与对手局面不同步，建议退出房间重新开局'
                  : '走子被服务器拒绝';
        Dialog.toast('走子失败：' + msg, { type: 'error', duration: 5000 });
      }
      updateMPPanel();
    });

    // 双端局面比对
    this.socket.on('hash-check', ({ seq }) => {
      if (!activeGame || !activeGame.board) return;
      this.socket.emit('state-hash', { roomId: this.roomId, seq, hash: boardHash(activeGame.board) });
    });

    this.socket.on('state-mismatch', () => {
      if (!activeGame) return;
      activeGame.gameOver = true;
      activeGame.winnerSide = null;
      activeGame.gameResult = '检测到双方局面不一致，对局终止';
      Sound.lose();
      updateUI();
      activeGame.render();
    });

    // 超时判负
    this.socket.on('flag-fall', ({ side }) => {
      if (!activeGame) return;
      activeGame.gameOver = true;
      const mySide = this.mySide;
      activeGame.winnerSide = side === mySide ? this.oppSide : mySide;
      activeGame.gameResult = side === mySide ? '超时判负' : '对手超时，你获胜！';
      if (side === mySide) Sound.lose(); else Sound.win();
      updateUI();
      activeGame.render();
    });

    // 对手掉线 / 回来
    this.socket.on('opponent-offline', () => { this.offline = true; updateMPPanel(); });
    this.socket.on('opponent-reconnected', () => {
      this.offline = false;
      updateMPPanel();
    });

    // 断线宽限期内计时暂停 / 恢复
    this.socket.on('clock-pause', (p) => { this.clockPaused = true; this.applyClock(p); updateMPPanel(); });
    this.socket.on('clock-resume', (p) => { this.clockPaused = false; this.applyClock(p); updateMPPanel(); });

    this.socket.on('opponent-left', () => {
      this.roomId = null;
      this.mySide = null;
      this.oppSide = null;
      this.clock = null;
      this.offline = false;
      this.clockPaused = false;
      if (activeGame) {
        activeGame.multiplayer = false;
        activeGame.mySide = null;
        activeGame.opponentSide = null;
      }
      Dialog.alert('对手已离开房间', { title: '对局结束' });
      updateMPPanel();
      updateUI();
    });

    this.socket.on('rematch-request', () => {
      Dialog.confirm('对手请求再来一局，是否接受？', { title: '再来一局', okText: '接受', cancelText: '拒绝' })
        .then((ok) => {
          if (ok) this.socket.emit('rematch-accept', { roomId: this.roomId });
        });
    });

    this.socket.on('opponent-resigned', () => {
      if (!activeGame) return;
      activeGame.gameOver = true;
      activeGame.winnerSide = this.mySide;
      activeGame.gameResult = '对手认输，你获胜！';
      activeGame.statusDotClass = 'none';
      Sound.win();
      // 注意：这里**不能**清空 roomId —— 房间还在服务端留着，
      // 清空后「再来一局」按钮的显示条件 mp.roomId 不成立，就再也没法发起重赛了。
      updateMPPanel();
      activeGame.render();
      updateUI();
    });

    this.socket.on('draw-offer', () => {
      Dialog.confirm('对手提议和棋，是否同意？', { title: '和棋提议', okText: '同意', cancelText: '拒绝' })
        .then((ok) => {
          // 必须显式告知服务端结果（关掉对话框也算拒绝），否则 pendingDraw 一直挂着，
          // 对方以为你还在考虑
          this.socket.emit(ok ? 'draw-accept' : 'draw-decline', { roomId: this.roomId });
        });
    });

    this.socket.on('draw-declined', () => {
      Dialog.toast('对手拒绝了和棋提议', { duration: 4000 });
    });

    this.socket.on('draw-agreed', () => {
      if (activeGame) {
        activeGame.gameOver = true;
        activeGame.winnerSide = null;
        activeGame.gameResult = '和棋！双方协议和棋';
        Sound.draw();
        updateUI();
      }
    });

    this.socket.on('rematch-start', (p) => {
      this.seq = 0;
      this.offline = false;
      this.applyClock(p);
      if (activeGame) {
        activeGame.newGame();
        activeGame.multiplayer = true;
        activeGame.mySide = this.mySide;
        activeGame.opponentSide = this.mySide === p.hostSide ? p.joinerSide : p.hostSide;
        setGameTurn(activeGame, activeGameId, p.turn);
        // newGame() 是在 multiplayer=false 时算的 _calcSizes()，黑方视角不会翻转；
        // 必须在这里补算一次并重绘，否则黑方看到的是对方视角（game-start / joinRoom 都有补，这里漏了）
        if (activeGame._calcSizes) activeGame._calcSizes();
        if (activeGame.render) activeGame.render();
      }
      updateMPPanel();
      updateUI();
    });

    // 计时显示：本地每 250ms 刷新一次，不依赖服务端推送
    if (!this._ticker) {
      this._ticker = setInterval(() => { if (this.roomId && this.clock) renderClocks(); }, 250);
    }
  }

  applyClock(p) {
    if (!p) return;
    if (p.clock) this.clock = p.clock;
    if (p.turn) this.turn = p.turn;
    if (p.turnStartedAt) this.turnStartedAt = p.turnStartedAt;
    if (typeof p.seq === 'number') this.seq = p.seq;
    // 服务端与本机时钟的偏差：turnStartedAt 是服务端时间戳，
    // 直接和本机 Date.now() 相减会随时钟偏差整体偏移
    if (typeof p.serverNow === 'number') this.clockOffset = p.serverNow - Date.now();
  }

  /* ── 房间操作 ── */
  async createRoom(gameType) {
    if (this.roomId) return;              // 防连点：已在房间里就不要再建一个，否则旧房间会被遗弃
    this.gameType = gameType;
    try {
      await this.connect();
    } catch (err) {
      Dialog.alert('无法连接服务器：' + ((err && err.message) || '未知错误'), { title: '连接失败' });
      return;
    }
    this.socket.emit('create-room', { gameType, playerId: getPlayerId() }, (res) => {
      if (!res || res.error) { Dialog.alert((res && res.error) || '创建失败', { title: '创建房间' }); return; }
      // 建房前必须清空本地棋盘：等待对手期间本地还能落子（会触发本地 AI），
      // 若带着残局开局，第一次 hash-check 就会判「局面不一致」终止对局
      if (activeGame) activeGame.newGame();
      this.roomId = res.roomId;
      this.mySide = res.side;
      this.oppSide = null;
      this.seq = 0;
      updateMPPanel();
    });
  }

  async joinRoom(roomId, gameType) {
    this.gameType = gameType;
    try {
      await this.connect();
    } catch (err) {
      Dialog.alert('无法连接服务器：' + ((err && err.message) || '未知错误'), { title: '连接失败' });
      return;
    }
    this.socket.emit('join-room', { roomId: roomId.toUpperCase(), gameType, playerId: getPlayerId() }, (res) => {
      if (!res || res.error) { Dialog.alert((res && res.error) || '加入失败', { title: '加入房间' }); return; }
      this.roomId = res.roomId;
      this.mySide = res.side;
      // 对手方由服务端下发，不再在客户端手写映射（原先对五子棋/围棋是错的）
      this.oppSide = res.opponentSide;
      this.applyClock(res);
      if (activeGame) activeGame.newGame();   // 加入房间同样要清空本地残局
      if (activeGame) {
        activeGame.multiplayer = true;
        activeGame.mySide = this.mySide;
        activeGame.opponentSide = this.oppSide;
        if (activeGame._calcSizes) { activeGame._calcSizes(); activeGame.render(); }
      }
      updateMPPanel();
      updateUI();
    });
  }

  /* ── 走子 ── */
  sendMove(moveData) {
    if (!this.roomId || !this.socket || !this.connected) return;
    this.seq += 1;
    this._pendingAction = 'move';   // 被拒时据此回滚本地已落的那一手
    this.socket.emit('move', { roomId: this.roomId, moveData, seq: this.seq });
  }

  sendPass() {
    if (!this.roomId || !this.socket || !this.connected) return;
    this.seq += 1;
    this._pendingAction = 'pass';
    this.socket.emit('pass', { roomId: this.roomId, seq: this.seq });
  }

  sendResign() {
    if (!this.socket || !this.roomId) return;
    this.socket.emit('resign', { roomId: this.roomId });
  }

  requestRematch() {
    if (!this.roomId || !this.socket) return;
    const winner = activeGame && activeGame.gameOver && activeGame.getWinnerSide ? activeGame.getWinnerSide() : null;
    this.socket.emit('rematch-request', { roomId: this.roomId, winner });
  }

  offerDraw() {
    if (!this.roomId || !this.socket) return;
    this.socket.emit('draw-offer', { roomId: this.roomId });
    Dialog.toast('和棋请求已发送，等待对手回复…', { duration: 4000 });
  }

  leaveRoom() {
    if (!this.roomId) return;
    this.socket.emit('leave-room', { roomId: this.roomId });
    this.roomId = null;
    this.mySide = null;
    this.oppSide = null;
    this.clock = null;
    this.seq = 0;
    this.offline = false;
    this.clockPaused = false;
    if (activeGame) {
      activeGame.multiplayer = false;
      activeGame.mySide = null;
      activeGame.opponentSide = null;
    }
    updateMPPanel();
    updateUI();
  }
}

// 按「先手方」把游戏对象的回合设对（四个游戏的行棋方表示各不相同）
function setGameTurn(game, gameType, side) {
  if (!side) return;
  if (gameType === 'chinese-chess') game.currentTurn = side === 'red' ? 0 : 1;
  else if (gameType === 'chess') game.currentTurn = side === 'white' ? 0 : 1;
  else game.currentPlayer = side === 'black' ? 1 : 2;
}

const mp = new MultiplayerManager();

function getMPPanelHTML() {
  // active 必须跟着 multiplayerMode 走：切换模式 / 切棋种 / resize 都会整块重绘面板，
  // 写死 active 会让高亮回到「本地」，而实际仍在联机模式
  return `<div class="section-title">联机模式</div>
    <div class="mp-toggle" id="mpToggle">
      <button class="mp-btn${multiplayerMode ? '' : ' active'}" data-mode="local">本地</button>
      <button class="mp-btn${multiplayerMode ? ' active' : ''}" data-mode="online">联机</button>
    </div>
    <div id="mpOnlinePanel" style="display:none;">
      <div class="mp-room-panel" id="mpRoomPanel"></div>
    </div>`;
}

function updateMPPanel() {
  const panel = document.getElementById('mpOnlinePanel');
  if (!panel) return;
  if (!multiplayerMode) { panel.style.display = 'none'; return; }
  panel.style.display = '';

  const rp = document.getElementById('mpRoomPanel');
  if (!mp.roomId) {
    rp.innerHTML = `
      <button class="btn primary" id="mpCreateBtn" style="width:100%">创建房间</button>
      <div class="mp-divider">── 或 ──</div>
      <input class="mp-input" id="mpJoinInput" placeholder="输入房间号" maxlength="6">
      <button class="btn" id="mpJoinBtn" style="width:100%">加入房间</button>`;
    document.getElementById('mpCreateBtn').onclick = () => mp.createRoom(activeGameId);
    document.getElementById('mpJoinBtn').onclick = () => {
      const val = document.getElementById('mpJoinInput').value.trim();
      if (val) mp.joinRoom(val, activeGameId);
    };
    return;
  }

  const isWaiting = mp.roomId && !(activeGame && activeGame.multiplayer);
  let statusText, statusCls;
  if (!mp.connected) { statusText = '连接已断开，正在重连…'; statusCls = 'waiting'; }
  else if (mp.offline) {
    statusText = mp.clockPaused ? '对手掉线，计时已暂停，等待重连…' : '对手掉线，等待重连…';
    statusCls = 'waiting';
  }
  else if (isWaiting) { statusText = '等待对手加入…'; statusCls = 'waiting'; }
  else { statusText = '已连接 · 你是' + getMPSideLabel(mp.mySide, activeGameId); statusCls = 'connected'; }

  rp.innerHTML = `
    <div class="mp-room-code">${mp.roomId}</div>
    <div class="mp-status ${statusCls}">${statusText}</div>
    <div class="mp-clocks" id="mpClocks" style="display:none;">
      <div class="mp-clock" id="mpClockMine"><span class="mp-clock-label">我方</span><span class="mp-clock-time">--:--</span></div>
      <div class="mp-clock" id="mpClockOpp"><span class="mp-clock-label">对手</span><span class="mp-clock-time">--:--</span></div>
    </div>
    <button class="btn" id="mpLeaveBtn" style="width:100%">离开房间</button>`;
  document.getElementById('mpLeaveBtn').onclick = () => {
    mp.leaveRoom();
    if (activeGame) activeGame.newGame();
  };
  renderClocks();
}

// 本地倒计时：只对「当前该走的一方」扣时间
function renderClocks() {
  const box = document.getElementById('mpClocks');
  if (!box) return;
  if (!mp.clock || !mp.roomId || !mp.turn) { box.style.display = 'none'; return; }
  box.style.display = '';

  const now = Date.now() + (mp.clockOffset || 0);
  // 断线宽限期内暂停计时：显示冻结在暂停那一刻的剩余时间
  const elapsed = mp.clockPaused ? 0 : now - (mp.turnStartedAt || now);
  const remaining = (side) => {
    const base = mp.clock[side];
    if (base === undefined) return null;
    return mp.turn === side ? Math.max(0, base - elapsed) : base;
  };
  const myMs = remaining(mp.mySide);
  const oppMs = remaining(mp.oppSide);

  const mine = document.getElementById('mpClockMine');
  const opp = document.getElementById('mpClockOpp');
  if (mine) {
    mine.querySelector('.mp-clock-time').textContent = myMs === null ? '--:--' : fmtClock(myMs);
    mine.classList.toggle('active', mp.turn === mp.mySide);
    mine.classList.toggle('low', myMs !== null && myMs < 30000);
  }
  if (opp) {
    opp.querySelector('.mp-clock-time').textContent = oppMs === null ? '--:--' : fmtClock(oppMs);
    opp.classList.toggle('active', mp.turn === mp.oppSide);
    opp.classList.toggle('low', oppMs !== null && oppMs < 30000);
  }
}

function getMPSideLabel(side, gameType) {
  if (gameType === 'chinese-chess') return side === 'red' ? '红方' : '黑方';
  if (gameType === 'chess') return side === 'white' ? '白方' : '黑方';
  return side === 'black' ? '黑方' : '白方';
}
