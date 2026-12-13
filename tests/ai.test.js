'use strict';
/* AI 测试：Worker 协议 + 同步搜索冒烟 + 时间预算回归。 */

const test = require('node:test');
const assert = require('node:assert');
const { loadFrontend, loadWorker } = require('./helpers/load');

const IC_PAWN = 0;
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
