'use strict';
/* 规则引擎测试：直接驱动四个棋种类的纯逻辑方法（无 DOM）。 */

const test = require('node:test');
const assert = require('node:assert');
const { loadFrontend } = require('./helpers/load');

const { instances } = loadFrontend();
const cc = instances['chinese-chess'];
const gk = instances['gomoku'];
const ic = instances['chess'];
const go = instances['go'];

// 棋子常量（与 chinese-chess.js / chess.js 保持一致）
const RED = 0;
const BLACK = 1;
const CC_KING = 0;
const CC_HORSE = 3;
const CC_ROOK = 4;
const CC_CANNON = 5;
const CC_PAWN = 6;
const IC_PAWN = 0;
const IC_ROOK = 3;
const IC_QUEEN = 4;
const IC_KING = 5;
const IC_WHITE = 0;
const IC_BLACK = 1;

function clearBoard(game, rows, cols) {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) game.board[r][c] = null;
}

/* ───────────────────────── 象棋 ───────────────────────── */

test('象棋：初始局面双方都有合法着法', () => {
  cc.init();
  assert.ok(cc._allLegalMoves(cc.board, RED).length > 0);
  assert.ok(cc._allLegalMoves(cc.board, BLACK).length > 0);
});

test('象棋：炮必须隔一个子才能吃', () => {
  cc.init();
  clearBoard(cc, 10, 9);
  cc.board[9][4] = { type: CC_KING, side: RED };
  cc.board[0][3] = { type: CC_KING, side: BLACK };
  cc.board[9][0] = { type: CC_CANNON, side: RED };
  cc.board[0][0] = { type: CC_ROOK, side: BLACK };

  let moves = cc._getRawMoves(cc.board, 9, 0);
  assert.ok(!moves.some((m) => m.toRow === 0 && m.toCol === 0), '无炮架时不应能吃');

  cc.board[5][0] = { type: CC_PAWN, side: RED }; // 炮架
  moves = cc._getRawMoves(cc.board, 9, 0);
  assert.ok(moves.some((m) => m.toRow === 0 && m.toCol === 0), '有炮架时应能吃');
});

test('象棋：马腿被挡时不能跳', () => {
  cc.init();
  clearBoard(cc, 10, 9);
  cc.board[9][4] = { type: CC_KING, side: RED };
  cc.board[0][3] = { type: CC_KING, side: BLACK };
  cc.board[5][4] = { type: CC_HORSE, side: RED };

  let moves = cc._getRawMoves(cc.board, 5, 4);
  assert.ok(moves.some((m) => m.toRow === 3 && m.toCol === 3));

  cc.board[4][4] = { type: CC_PAWN, side: RED }; // 挡住马腿
  moves = cc._getRawMoves(cc.board, 5, 4);
  assert.ok(!moves.some((m) => m.toRow === 3 && m.toCol === 3));
});

test('象棋：帅将照面判定', () => {
  cc.init();
  clearBoard(cc, 10, 9);
  cc.board[9][4] = { type: CC_KING, side: RED };
  cc.board[0][4] = { type: CC_KING, side: BLACK };
  assert.equal(cc._kingsFacing(cc.board), true);

  cc.board[5][4] = { type: CC_PAWN, side: RED };
  assert.equal(cc._kingsFacing(cc.board), false);
});

test('象棋：将死判定 + 胜方', () => {
  cc.init();
  clearBoard(cc, 10, 9);
  cc.board[0][3] = { type: CC_KING, side: BLACK };
  cc.board[2][3] = { type: CC_ROOK, side: RED }; // 控 3 路
  cc.board[0][5] = { type: CC_ROOK, side: RED }; // 控 0 路
  cc.board[9][4] = { type: CC_KING, side: RED };

  cc._checkGameEnd(RED);
  assert.equal(cc.gameOver, true);
  assert.equal(cc.getWinnerSide(), 'red');
  assert.match(cc.gameResult, /红方获胜/);
});

test('象棋：认输后胜方为对方', () => {
  cc.init();
  cc.resign();
  assert.equal(cc.gameOver, true);
  assert.equal(cc.getWinnerSide(), 'black'); // 单机时电脑执黑
});

/* ───────────────────────── 国际象棋 ───────────────────────── */

test('国象：王翼易位会移动车并失效易位权', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][4] = { type: IC_KING, side: IC_BLACK };
  ic.board[0][7] = { type: IC_ROOK, side: IC_BLACK };
  ic.board[7][4] = { type: IC_KING, side: IC_WHITE };
  ic.castlingRights = { wK: false, wQ: false, bK: true, bQ: false };

  const moves = ic._getLegalMoves(ic.board, 0, 4, ic.castlingRights, null);
  assert.ok(moves.some((m) => m.castle === 'K' && m.toRow === 0 && m.toCol === 6));

  ic._applyMove({ fromRow: 0, fromCol: 4, toRow: 0, toCol: 6, castle: 'K' }, ic.board[0][4]);
  assert.equal(ic.board[0][6].type, IC_KING);
  assert.equal(ic.board[0][5].type, IC_ROOK);
  assert.equal(ic.board[0][7], null);
  assert.equal(ic.castlingRights.bK, false);
});

test('国象：移动一侧的车只失效该侧易位权', () => {
  ic.init();
  ic.board[0][7] = { type: IC_ROOK, side: IC_BLACK };
  ic._applyMove({ fromRow: 0, fromCol: 7, toRow: 0, toCol: 5 }, ic.board[0][7]);
  assert.equal(ic.castlingRights.bK, false, '王翼应失效');
  assert.equal(ic.castlingRights.bQ, true, '后翼不应受影响');
});

test('国象：兵到底线自动升变为后', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[6][0] = { type: IC_PAWN, side: IC_BLACK };
  ic.board[0][7] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };

  ic._applyMove({ fromRow: 6, fromCol: 0, toRow: 7, toCol: 0 }, ic.board[6][0]);
  assert.equal(ic.board[7][0].type, IC_QUEEN);
});

test('国象：吃过路兵', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][7] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };
  ic.board[4][4] = { type: IC_PAWN, side: IC_BLACK };
  ic.board[4][3] = { type: IC_PAWN, side: IC_WHITE }; // 刚从 d2-d4
  ic.enPassantTarget = { row: 5, col: 3 };

  const moves = ic._getLegalMoves(ic.board, 4, 4, ic.castlingRights, ic.enPassantTarget);
  assert.ok(moves.some((m) => m.enPassant && m.toRow === 5 && m.toCol === 3));

  ic._applyMove({ fromRow: 4, fromCol: 4, toRow: 5, toCol: 3, enPassant: true }, ic.board[4][4]);
  assert.equal(ic.board[4][3], null, '被吃的白兵应被提掉');
  assert.equal(ic.board[5][3].type, IC_PAWN);
});

test('国象：逼和判平局且无胜方', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][0] = { type: IC_KING, side: IC_BLACK };
  ic.board[2][1] = { type: IC_ROOK, side: IC_WHITE };
  ic.board[1][7] = { type: IC_ROOK, side: IC_WHITE };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };

  ic._checkGameEnd(IC_WHITE);
  assert.equal(ic.gameOver, true);
  assert.equal(ic.getWinnerSide(), null);
  assert.match(ic.gameResult, /逼和/);
});

/* ───────────────────────── 五子棋 ───────────────────────── */

test('五子棋：横线连五判定', () => {
  gk.init();
  for (const c of [9, 10, 11, 12]) gk.board[9][c] = 1;
  gk._placeStone(9, 13, 1);
  assert.equal(gk.gameOver, true);
  assert.equal(gk.getWinnerSide(), 'black');
});

test('五子棋：斜线连五判定', () => {
  gk.init();
  for (const i of [0, 1, 2, 3]) gk.board[5 + i][5 + i] = 2;
  gk._placeStone(9, 9, 2);
  assert.equal(gk.gameOver, true);
  assert.equal(gk.getWinnerSide(), 'white');
});

test('五子棋：联机文案按我方视角', () => {
  gk.init();
  gk.multiplayer = true;
  gk.mySide = 'white';
  gk.opponentSide = 'black';
  for (const c of [9, 10, 11, 12]) gk.board[9][c] = 1;
  gk._placeStone(9, 13, 1); // 黑方（对手）连五
  assert.match(gk.gameResult, /对手获胜/);
  assert.equal(gk.getWinnerSide(), 'black');
});

/* ───────────────────────── 围棋 ───────────────────────── */

test('围棋：无气且不能提子时判自杀', () => {
  go.init();
  go.board[0][1] = 1;
  go.board[1][0] = 1;
  assert.equal(go._isSuicide(0, 0, 2), true);
});

test('围棋：落子能提掉对方时不算自杀', () => {
  go.init();
  go.board[0][1] = 1;
  go.board[1][0] = 1;
  go.board[0][2] = 2;
  go.board[1][1] = 2;
  go.board[2][0] = 2;
  assert.equal(go._isSuicide(0, 0, 2), false);
});

test('围棋：提子计数', () => {
  go.init();
  go.board[0][1] = 1;
  go.board[1][0] = 1;
  go.board[0][2] = 2;
  go.board[1][1] = 2;
  go.board[2][0] = 2;
  go.currentPlayer = 2; // 白方落子
  go._placeStone(0, 0);
  assert.equal(go.board[0][1], 0);
  assert.equal(go.board[1][0], 0);
  assert.equal(go.whitePrisoners, 2);
});

test('围棋：终局点目（空盘白贴 6.5 目）', () => {
  go.init();
  go._endGame();
  assert.equal(go.gameOver, true);
  assert.equal(go.getWinnerSide(), 'white');
});
