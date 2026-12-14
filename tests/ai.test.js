'use strict';
/* AI 测试：Worker 协议 + 同步搜索冒烟 + 时间预算回归。 */

const test = require('node:test');
const assert = require('node:assert');
const { loadFrontend, loadWorker } = require('./helpers/load');

const IC_PAWN = 0;
const IC_ROOK = 3;
const IC_KING = 5;

test('Worker：四个棋种都能返回着法', () => {
  const w = loadWorker();

  const cc = new (w.Ctor('ChineseChessGame'))(null, null);
  let r = w.send({
    searchId: 1,
    gameId: 'chinese-chess',
    state: { board: cc._createBoard(), difficulty: 1 },
  });
  assert.equal(r.error, undefined);
  assert.equal(r.searchId, 1);
  assert.equal(typeof r.move.fromRow, 'number');

  const gkBoard = Array.from({ length: 19 }, () => Array(19).fill(0));
  gkBoard[9][9] = 1;
  r = w.send({
    searchId: 2,
    gameId: 'gomoku',
    state: { board: gkBoard, gkSize: 19, humanColor: 1, difficulty: 1 },
  });
  assert.equal(r.error, undefined);
  assert.equal(typeof r.move.row, 'number');

  const ic = new (w.Ctor('ChessGame'))(null, null);
  r = w.send({
    searchId: 3,
    gameId: 'chess',
    state: {
      board: ic._createBoard(),
      castlingRights: { wK: true, wQ: true, bK: true, bQ: true },
      enPassantTarget: null,
      difficulty: 1,
    },
  });
  assert.equal(r.error, undefined);
  assert.equal(typeof r.move.fromRow, 'number');

  const goBoard = Array.from({ length: 9 }, () => Array(9).fill(0));
  goBoard[4][4] = 1;
  r = w.send({
    searchId: 4,
    gameId: 'go',
    state: {
      board: goBoard,
      boardSize: 9,
      koPoint: null,
      humanColor: 1,
      difficulty: 1,
      historyLen: 3,
    },
  });
  assert.equal(r.error, undefined);
  assert.equal(typeof r.move.row, 'number');
});

test('Worker：国象兵临升变的局面不崩溃（回归）', () => {
  const w = loadWorker();
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  board[0][4] = { type: IC_KING, side: 1 };
  board[6][4] = { type: IC_PAWN, side: 1 }; // 距升变一步
  board[7][0] = { type: IC_KING, side: 0 };

  const r = w.send({
    searchId: 5,
    gameId: 'chess',
    state: {
      board,
      castlingRights: { wK: false, wQ: false, bK: false, bQ: false },
      enPassantTarget: null,
      difficulty: 2,
    },
  });
  assert.equal(r.error, undefined, '搜索不应抛错');
  assert.ok(r.move);
});

test('Worker：未知棋种返回 error 且保留 searchId', () => {
  const w = loadWorker();
  const r = w.send({ searchId: 6, gameId: 'nope', state: {} });
  assert.equal(typeof r.error, 'string');
  assert.equal(r.searchId, 6);
});

test('同步搜索：四个棋种冒烟不抛错', () => {
  const { instances } = loadFrontend();
  for (const id of ['chinese-chess', 'gomoku', 'chess', 'go']) {
    const g = instances[id];
    g.init();
    g.difficulty = 1;
    assert.doesNotThrow(() => g._getAIMove(), `${id} 难度 1`);
  }
});

test('同步搜索：国象兵临升变不崩溃（回归）', () => {
  const { instances } = loadFrontend();
  const ic = instances['chess'];
  ic.init();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) ic.board[r][c] = null;
  ic.board[0][4] = { type: IC_KING, side: 1 };
  ic.board[6][4] = { type: IC_PAWN, side: 1 };
  ic.board[7][0] = { type: IC_KING, side: 0 };
  ic.currentTurn = 1;
  ic.difficulty = 2;
  assert.doesNotThrow(() => ic._getAIMove());
});

test('困难档受 1.5 秒时间预算约束（回归）', () => {
  const { instances } = loadFrontend();
  const cc = instances['chinese-chess'];
  cc.init();
  cc.difficulty = 2;
  const t = Date.now();
  cc._getAIMove();
  const ms = Date.now() - t;
  // 预算 1.5s + 单节点溢出；放开到 6s 以免慢机器误报，但能拦住「无上限」的回归（实测 9.9s）
  assert.ok(ms < 6000, `困难档耗时 ${ms}ms，应受时间预算约束`);
});

/* ── 原地走子 + 撤销的回归 ──
   搜索不再克隆棋盘，一旦 make / unmake 不平衡，AI 会返回非法着法甚至把棋盘改坏。 */

test('象棋 / 国象：大师档自对弈，每手都必须落在合法着法里（回归）', () => {
  const { instances } = loadFrontend();
  for (const id of ['chinese-chess', 'chess']) {
    const g = instances[id];
    g.init();
    g.difficulty = 3;
    const isChess = id === 'chess';
    let turn = 0;
    for (let ply = 0; ply < 4; ply++) {
      const legal = isChess
        ? g._allLegalMoves(g.board, turn, g.castlingRights, g.enPassantTarget)
        : g._allLegalMoves(g.board, turn);
      if (legal.length === 0) break;
      const m = turn === 1 ? g._getAIMove() : legal[0];
      const key = `${m.fromRow},${m.fromCol},${m.toRow},${m.toCol}`;
      assert.ok(
        legal.some((x) => `${x.fromRow},${x.fromCol},${x.toRow},${x.toCol}` === key),
        `${id} 第 ${ply} 手返回非法着法 ${key}`
      );
      if (isChess) g._applyMove(m, g.board[m.fromRow][m.fromCol]);
      else g.board = g._makeMove(g.board, m).board;
      turn = 1 - turn;
    }
  }
});

test('国象：大师档能算出一步杀', () => {
  const { instances } = loadFrontend();
  const ic = instances.chess;
  ic.init();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) ic.board[r][c] = null;
  ic.board[0][4] = { type: IC_KING, side: 1 };   // 黑王 e8
  ic.board[0][3] = { type: IC_ROOK, side: 1 };   // 黑车 d8
  ic.board[7][6] = { type: IC_KING, side: 0 };   // 白王 g1
  ic.board[6][5] = { type: IC_PAWN, side: 0 };   // f2 / g2 / h2 兵堵死逃生格
  ic.board[6][6] = { type: IC_PAWN, side: 0 };
  ic.board[6][7] = { type: IC_PAWN, side: 0 };
  ic.castlingRights = { wK: false, wQ: false, bK: false, bQ: false };
  ic.enPassantTarget = null;
  ic.currentTurn = 1;
  ic.difficulty = 3;

  const m = ic._getAIMove();
  assert.deepEqual(
    [m.fromRow, m.fromCol, m.toRow, m.toCol],
    [0, 3, 7, 3],
    '应走 Rd8-d1 底线将杀'
  );
});

test('国象：吃过路兵必须确认被吃的是敌兵（回归）', () => {
  const { instances } = loadFrontend();
  const ic = instances.chess;
  ic.init();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) ic.board[r][c] = null;
  ic.board[0][4] = { type: IC_KING, side: 1 };
  ic.board[7][4] = { type: IC_KING, side: 0 };
  ic.board[1][3] = { type: IC_PAWN, side: 1 };   // 黑兵 d7
  ic.board[1][4] = { type: IC_PAWN, side: 1 };   // 黑兵 e7 —— 假想的「被吃格」上是自己人
  // 伪造一个指向 e6 的吃过路兵目标：d7 兵按规则会去吃 e7 的己方兵
  ic.enPassantTarget = { row: 2, col: 4 };
  ic.castlingRights = { wK: false, wQ: false, bK: false, bQ: false };
  ic.currentTurn = 1;

  const legal = ic._allLegalMoves(ic.board, 1, ic.castlingRights, ic.enPassantTarget);
  assert.ok(!legal.some((m) => m.enPassant), '不应生成吃己方兵的吃过路兵着法');
  // 空着裁剪会保留吃过路兵权，大师档搜索不能因此崩在空的被吃格上
  ic.difficulty = 3;
  assert.doesNotThrow(() => ic._getAIMove());
});

test('难度分档：大师档必须比困难档搜得更深（回归）', () => {
  const { instances } = loadFrontend();
  for (const id of ['chinese-chess', 'chess']) {
    const g = instances[id];
    g.init();
    const b = g._cloneBoard(g.board);
    const all = id === 'chess'
      ? g._allLegalMoves(g.board, 1, g.castlingRights, g.enPassantTarget)
      : g._allLegalMoves(g.board, 1);

    const maxDepthIn = (budgetMs, useTT) => {
      let reached = 0;
      for (let depth = 1; depth <= 12; depth++) {
        g._initSearch(b);
        const t0 = Date.now();
        g._searchRoot(b, all, depth, budgetMs, useTT);
        if (Date.now() - t0 > budgetMs) break;
        reached = depth;
      }
      return reached;
    };

    const hard = maxDepthIn(1500, false);
    const master = maxDepthIn(3000, true);
    assert.ok(master > hard, `${id} 大师档深度 ${master} 应大于困难档 ${hard}`);
  }
});
