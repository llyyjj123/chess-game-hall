/* ===============================================================
   rules-engine.js
   服务端权威规则引擎（P2-2）
   把前端四个棋种的规则代码原样加载进一个无头 vm 沙箱里复用，
   服务端不再只校验「回合 + 序号」，而是真正校验每一手是否合法，
   并由服务端判定终局与胜方（防作弊，不再是「双端比对发现不一致」）。

   同时把这层规则引擎作为服务端维护的局面真相：
   - 观战者中途加入时由服务端回放着法列表还原局面（见 server.js）
   - 非法着法在落库前就被拒绝，不会污染 room.moves / seq
   =============================================================== */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const JS_DIR = path.join(__dirname, 'public', 'js');
const GAME_FILES = {
  'chinese-chess': 'games/chinese-chess.js',
  gomoku: 'games/gomoku.js',
  chess: 'games/chess.js',
  go: 'games/go.js',
};

const GO_SIZES = [9, 13, 19];

/* ── 无头 DOM / 画布桩：规则计算不需要真实渲染 ── */
function makeCtxStub() {
  return new Proxy({}, {
    get(t, p) {
      if (p === 'canvas') return { width: 600, height: 600 };
      if (p === 'measureText') return () => ({ width: 12 });
      if (p === 'createLinearGradient' || p === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      return () => {};
    },
    set() { return true; },
  });
}

function makeElementStub() {
  return {
    style: {},
    dataset: {},
    innerHTML: '',
    textContent: '',
    hidden: false,
    disabled: false,
    width: 600,
    height: 600,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    removeChild() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    closest() { return { clientWidth: 600 }; },
    getContext() { return makeCtxStub(); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 600 }; },
  };
}

let cached = null;

function loadSandbox() {
  if (cached) return cached;
  const noop = () => {};
  const sandbox = {
    console,
    Math, Date, JSON, Array, Object, Set, Map, Promise, Error, TypeError,
    Number, String, Boolean, Int32Array, Int8Array, Uint8Array,
    isNaN, parseInt, parseFloat,
    setTimeout: () => 0,
    clearTimeout: noop,
    setInterval: () => 0,
    clearInterval: noop,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: noop,
    performance: { now: () => Date.now() },
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    getComputedStyle: () => ({ getPropertyValue: () => '#888888' }),
    window: {
      innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1,
      matchMedia: () => ({ matches: false, addEventListener: noop }),
      addEventListener: noop,
    },
    document: {
      getElementById: () => makeElementStub(),
      querySelector: () => makeElementStub(),
      querySelectorAll: () => [],
      createElement: () => makeElementStub(),
      addEventListener: noop,
      removeEventListener: noop,
      documentElement: { dataset: {} },
    },
    canvas: makeElementStub(),
    ctx: makeCtxStub(),
    getBoardXY: () => ({ x: 0, y: 0 }),
    pickNearest: () => null,
    availableBoardSize: () => ({ w: 600, h: 600 }),
    setupCanvas: noop,
    themeColors: () => new Proxy({}, { get: () => '#888888' }),
    invalidateThemeCache: noop,
    showMoveHints: () => false,
    prefGet: (k, d) => d,
    prefSet: noop,
    loadDifficulty: (id, d) => d,
    saveDifficulty: noop,
    loadBoardSize: (d) => d,
    saveBoardSize: noop,
    PREF_PREFIX: 'chess-',
    DIFF_LABELS: [],
    GO_SIZES,
    Sound: { lose: noop, win: noop, draw: noop, move: noop, capture: noop, check: noop },
    soundForMove: noop,
    animatePulse: noop,
    hasActiveAnimations: () => false,
    animations: [],
    animFrameId: null,
    currentRenderFn: null,
    startAnimLoop: noop,
    drawPulseAnim: noop,
    updateUI: noop,
    updateMoveLog: noop,
    clearMoveLog: noop,
    updateSidePanel: noop,
    Dialog: { confirm: () => Promise.resolve(false), alert: () => Promise.resolve(), toast: noop },
    GameRecovery: { save: noop, clear: noop, offer: () => Promise.resolve() },
    LocalClock: { reset: noop, onMove: noop, render: noop, sync: noop, enabled: () => false },
    NetStatus: { show: noop, hide: noop },
    Guide: { start: noop, refresh: noop, finish: noop, next: noop, showRules: noop, hide: noop },
    ReplayIO: { sync: noop },
    mp: { sendMove: noop, sendPass: noop, sendResign: noop, roomId: null },
    AIEngine: { cancel: noop, isCancelled: () => false, search: () => Promise.reject(new Error('no ai')) },
    multiplayerMode: false,
    activeGame: null,
    activeGameId: null,
    GAME_CTORS: {},
    loadBoardSizeOverride: null,
  };
  sandbox.registerGame = (id, Ctor) => { sandbox.GAME_CTORS[id] = Ctor; };
  sandbox.registerWorkerGame = noop;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  // AI 公共键表（象棋 / 国象的 Zobrist 键在加载期就要用）
  vm.runInContext(fs.readFileSync(path.join(JS_DIR, 'ai/search.js'), 'utf8'), ctx, { filename: 'ai/search.js' });
  for (const [id, rel] of Object.entries(GAME_FILES)) {
    vm.runInContext(fs.readFileSync(path.join(JS_DIR, rel), 'utf8'), ctx, { filename: rel });
    if (!sandbox.GAME_CTORS[id]) throw new Error('规则引擎：棋种未注册 ' + id);
  }
  cached = { sandbox, ctx };
  return cached;
}

function sideToChess(side) { return side === 'white' ? 0 : 1; }          // 国象 white=0 black=1
function sideToXiangqi(side) { return side === 'red' ? 0 : 1; }          // 象棋 red=0 black=1
function sideToStone(side) { return side === 'black' ? 1 : 2; }          // 五子棋 / 围棋 black=1 white=2
function stoneToSide(num) { return num === 1 ? 'black' : 'white'; }
function oppositeSide(side, gameType) {
  if (gameType === 'chinese-chess') return side === 'red' ? 'black' : 'red';
  return side === 'black' ? 'white' : 'black';
}
function isInt(v) { return typeof v === 'number' && Number.isInteger(v); }

const ILLEGAL = { ok: false, reason: 'illegal-move' };
const GAME_OVER = { ok: false, reason: 'game-over' };

class RoomRules {
  constructor(gameType, boardSize) {
    if (!GAME_FILES[gameType]) throw new Error('未知棋种: ' + gameType);
    this.gameType = gameType;
    this.boardSize = gameType === 'go' && GO_SIZES.includes(boardSize) ? boardSize : 9;
    this.game = null;
    this.reset();
  }

  // 新开一局 / 再来一局：重建干净局面，并把先手方与 room.turn 对齐
  reset(firstSide) {
    const { sandbox } = loadSandbox();
    const Ctor = sandbox.GAME_CTORS[this.gameType];
    // 围棋棋盘大小来自房间而不是本机偏好
    const prevLoadSize = sandbox.loadBoardSize;
    if (this.gameType === 'go') sandbox.loadBoardSize = () => this.boardSize;
    let game;
    try {
      game = new Ctor(makeElementStub(), makeCtxStub());
      game._restoring = true;    // 不播音效、不写快照
      game.init();
    } finally {
      sandbox.loadBoardSize = prevLoadSize;
    }
    game._restoring = true;
    game.multiplayer = true;
    game.spectating = false;
    game.mySide = this.firstSideOf(this.gameType);
    // 服务端不需要绘制与面板刷新：把表现层方法置空，减少每手无谓的代理调用开销
    game.render = () => {};
    if (typeof game._updatePrisonerDisplay === 'function') game._updatePrisonerDisplay = () => {};
    if (this.gameType === 'go') game.boardSize = this.boardSize;
    if (firstSide) this._setTurn(game, firstSide);
    this.game = game;
    return this;
  }

  firstSideOf(gameType) {
    if (gameType === 'chinese-chess') return 'red';
    if (gameType === 'chess') return 'white';
    return 'black';
  }

  _setTurn(game, side) {
    if (this.gameType === 'chinese-chess') game.currentTurn = side === 'red' ? 0 : 1;
    else if (this.gameType === 'chess') game.currentTurn = side === 'white' ? 0 : 1;
    else game.currentPlayer = side === 'black' ? 1 : 2;
  }

  /* ── 校验一手棋（只读，不改变局面）── */
  prepareMove(side, moveData) {
    const g = this.game;
    if (!g) return ILLEGAL;
    if (g.gameOver) return GAME_OVER;
    if (!moveData || typeof moveData !== 'object') return ILLEGAL;

    if (this.gameType === 'chinese-chess') {
      const { fromRow, fromCol, toRow, toCol } = moveData;
      if (!isInt(fromRow) || !isInt(fromCol) || !isInt(toRow) || !isInt(toCol)) return ILLEGAL;
      if (fromRow < 0 || fromRow > 9 || toRow < 0 || toRow > 9 || fromCol < 0 || fromCol > 8 || toCol < 0 || toCol > 8) return ILLEGAL;
      const turn = sideToXiangqi(side);
      if (g.currentTurn !== turn) return ILLEGAL;
      const piece = g.board[fromRow] && g.board[fromRow][fromCol];
      if (!piece || piece.side !== turn) return ILLEGAL;
      const legal = g._getLegalMoves(g.board, fromRow, fromCol);
      const move = legal.find((m) => m.toRow === toRow && m.toCol === toCol);
      if (!move) return ILLEGAL;
      return { ok: true, move };
    }

    if (this.gameType === 'chess') {
      const { fromRow, fromCol, toRow, toCol } = moveData;
      if (!isInt(fromRow) || !isInt(fromCol) || !isInt(toRow) || !isInt(toCol)) return ILLEGAL;
      if (fromRow < 0 || fromRow > 7 || toRow < 0 || toRow > 7 || fromCol < 0 || fromCol > 7 || toCol < 0 || toCol > 7) return ILLEGAL;
      let promo = null;
      if (moveData.promotion != null && moveData.promotion !== '') {
        if (typeof moveData.promotion !== 'string') return ILLEGAL;
        promo = moveData.promotion.toUpperCase();
        if (!['Q', 'R', 'B', 'N'].includes(promo)) return ILLEGAL;
      }
      const turn = sideToChess(side);
      if (g.currentTurn !== turn) return ILLEGAL;
      const piece = g.board[fromRow] && g.board[fromRow][fromCol];
      if (!piece || piece.side !== turn) return ILLEGAL;
      const legal = g._getLegalMoves(g.board, fromRow, fromCol, g.castlingRights, g.enPassantTarget);
      const move = legal.find((m) => m.toRow === toRow && m.toCol === toCol);
      if (!move) return ILLEGAL;
      const promoRow = piece.side === 1 ? 7 : 0;
      if (piece.type === 0 && toRow === promoRow) {
        move.promotion = promo || 'Q';   // 升变：缺省升后，与前端引擎一致
      } else if (promo) {
        return ILLEGAL;                  // 非升变手却携带升变字段
      }
      return { ok: true, move };
    }

    if (this.gameType === 'gomoku') {
      const { row, col } = moveData;
      if (!isInt(row) || !isInt(col)) return ILLEGAL;
      if (row < 0 || row >= g.gkSize || col < 0 || col >= g.gkSize) return ILLEGAL;
      const p = sideToStone(side);
      if (g.currentPlayer !== p) return ILLEGAL;
      if (g.board[row][col] !== 0) return ILLEGAL;
      return { ok: true, move: { row, col, player: p } };
    }

    if (this.gameType === 'go') {
      const { row, col } = moveData;
      if (!isInt(row) || !isInt(col)) return ILLEGAL;
      if (row < 0 || row >= g.boardSize || col < 0 || col >= g.boardSize) return ILLEGAL;
      const p = sideToStone(side);
      if (g.currentPlayer !== p) return ILLEGAL;
      if (g.board[row][col] !== 0) return ILLEGAL;
      if (g.koPoint && g.koPoint.row === row && g.koPoint.col === col) return ILLEGAL;
      if (g._isSuicide(row, col, p)) return ILLEGAL;
      return { ok: true, move: { row, col } };
    }

    return ILLEGAL;
  }

  /* ── 提交一手已校验的棋（改变局面并返回终局信息）── */
  commit(prep) {
    const g = this.game;
    const move = prep.move;
    if (this.gameType === 'chinese-chess' || this.gameType === 'chess') {
      g._executeMove(move);
    } else if (this.gameType === 'gomoku') {
      g.currentPlayer = move.player;
      g._placeStone(move.row, move.col, move.player);
      g.currentPlayer = 3 - move.player;
    } else if (this.gameType === 'go') {
      g._placeStone(move.row, move.col);
      g.currentPlayer = 3 - g.currentPlayer;
    }
    return this._result();
  }

  /* ── 停着（仅围棋）：校验 + 提交 ── */
  preparePass(side) {
    const g = this.game;
    if (!g) return ILLEGAL;
    if (this.gameType !== 'go') return ILLEGAL;
    if (g.gameOver) return GAME_OVER;
    const p = sideToStone(side);
    if (g.currentPlayer !== p) return ILLEGAL;
    return { ok: true, move: { pass: true, player: p } };
  }

  commitPass(side) {
    const g = this.game;
    const p = sideToStone(side);
    g.currentPlayer = p;
    g._recordPass();
    if (g.passCount >= 2) {
      g._endGame();
    } else {
      g.currentPlayer = 3 - p;
    }
    return this._result();
  }

  _result() {
    const g = this.game;
    let winner = null;
    if (g.gameOver && g.winnerSide !== undefined && g.winnerSide !== null) winner = g.winnerSide;
    // 象棋 winnerSide 为 'red'/'black'；国象 'white'/'black'；五子棋 'black'/'white'；围棋同上
    return { gameOver: !!g.gameOver, winner, result: g.gameResult || '' };
  }

  /* ── 便于观战 / 重连回放：把一串着法应用到引擎 ── */
  replay(moves) {
    for (const m of moves || []) {
      const side = m.side;
      if (!side) continue;
      if (m.kind === 'pass') {
        const prep = this.preparePass(side);
        if (prep.ok) this.commitPass(side);
      } else {
        const prep = this.prepareMove(side, m.moveData);
        if (prep.ok) this.commit(prep);
      }
    }
  }
}

module.exports = {
  RoomRules,
  GO_SIZES,
  createRoomRules(gameType, boardSize) { return new RoomRules(gameType, boardSize); },
  oppositeSide,
  stoneToSide,
};
