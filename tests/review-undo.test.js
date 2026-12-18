'use strict';
/* 复盘 / 悔棋回归测试（第 5a 批 · 内存优化前置）
   验证：
   1) 四棋种 moveHistory 不再保存 boardBefore 整盘克隆
   2) 复盘逐手倒推出的局面与当时真实局面一致（含吃子 / 升变 / 易位 / 过路兵 / 提子 / 停着）
   3) 悔棋还原棋盘、吃子与计数状态 */

const test = require('node:test');
const assert = require('node:assert');
const { loadFrontend } = require('./helpers/load');

const { instances } = loadFrontend();
const cc = instances['chinese-chess'];
const gk = instances['gomoku'];
const ic = instances['chess'];
const go = instances['go'];

const RED = 0;
const BLACK = 1;
const IC_PAWN = 0, IC_ROOK = 3, IC_QUEEN = 4, IC_KING = 5;
const IC_WHITE = 0, IC_BLACK = 1;

function cloneBoard(b) {
  return b.map((row) => row.map((p) => (p ? { ...p } : null)));
}
function boardSig(b) {
  return b.map((row) => row.map((p) => (p ? p.type + ':' + p.side : '.')).join(',')).join('|');
}
function clearBoard(game, rows, cols) {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) game.board[r][c] = null;
}
function findMove(moves, fromRow, fromCol, toRow, toCol) {
  return moves.find((m) => m.fromRow === fromRow && m.fromCol === fromCol && m.toRow === toRow && m.toCol === toCol);
}
function assertNoBoardBefore(game) {
  for (const e of game.moveHistory) {
    assert.equal(Object.prototype.hasOwnProperty.call(e, 'boardBefore'), false, 'moveHistory 不应再存 boardBefore');
  }
}

/* ───────────────────────── 象棋 ───────────────────────── */

test('象棋：复盘逐手倒推与真实局面一致，悔棋还原棋盘与吃子（回归）', () => {
  cc.init();
  cc._restoring = true;
  const expect = [cloneBoard(cc.board)];
  // 兵九进一、卒1进1？红兵吃卒：红(6,0)->(5,0)，黑(3,0)->(4,0)，红(5,0)->(4,0) 吃
  const seq = [
    [RED, 6, 0, 5, 0],
    [BLACK, 3, 0, 4, 0],
    [RED, 5, 0, 4, 0],
    [BLACK, 3, 2, 4, 2],
  ];
  for (const [side, fr, fc, tr, tc] of seq) {
    assert.equal(cc.currentTurn, side);
    const m = findMove(cc._allLegalMoves(cc.board, side), fr, fc, tr, tc);
    assert.ok(m, `应存在合法着法 (${fr},${fc})->(${tr},${tc})`);
    cc._executeMove(m);
    expect.push(cloneBoard(cc.board));
  }
  cc._restoring = false;
  assertNoBoardBefore(cc);
  assert.equal(cc.moveHistory.length, 4);
  assert.equal(cc.capturedByRed.length, 1, '红方应吃到黑卒');
  assert.equal(cc._posKeys.length, 5);

  // 复盘：任意跳转都应还原出当时局面
  cc.enterReview();
  for (let k = 0; k <= 4; k++) {
    cc.setReviewPly(k);
    assert.equal(boardSig(cc.board), boardSig(expect[k]), `复盘第 ${k} 手后局面应一致`);
  }
  cc.exitReview();
  assert.equal(boardSig(cc.board), boardSig(expect[4]), '退出复盘应回到实时局面');

  // 当前轮到红 → 一次悔棋撤 2 步
  const undone = cc.undo();
  assert.equal(undone, 2);
  assert.equal(boardSig(cc.board), boardSig(expect[2]));
  assert.equal(cc.capturedByRed.length, 0, '撤掉吃子那一步后吃子数组应还原');
  assert.equal(cc._posKeys.length, 3, '指纹表随悔棋回滚');
  assert.equal(cc.currentTurn, RED);

  // 再悔一次撤掉红兵吃卒这两步 → 吃子数组清空、棋盘回到第 0 手
  cc.undo();
  assert.equal(boardSig(cc.board), boardSig(expect[0]));
  assert.equal(cc.capturedByRed.length, 0);
});

/* ───────────────────────── 国际象棋 ───────────────────────── */

test('国象：复盘逐手倒推与真实局面一致，悔棋还原棋盘与吃子（回归）', () => {
  ic.init();
  ic._restoring = true;
  const expect = [cloneBoard(ic.board)];
  // 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6
  const seq = [
    [6, 4, 4, 4], [1, 4, 3, 4],
    [7, 6, 5, 5], [0, 1, 2, 2],
    [7, 5, 3, 1], [1, 0, 2, 0],
    [3, 1, 2, 2], [1, 3, 2, 2],
  ];
  for (const [fr, fc, tr, tc] of seq) {
    const m = findMove(ic._allLegalMoves(ic.board, ic.currentTurn, ic.castlingRights, ic.enPassantTarget), fr, fc, tr, tc);
    assert.ok(m, `应存在合法着法 (${fr},${fc})->(${tr},${tc})`);
    ic._executeMove(m);
    expect.push(cloneBoard(ic.board));
  }
  ic._restoring = false;
  assertNoBoardBefore(ic);
  assert.equal(ic.moveHistory.length, 8);
  assert.equal(ic.capturedByWhite.length, 1);
  assert.equal(ic.capturedByBlack.length, 1);

  ic.enterReview();
  for (let k = 0; k <= 8; k++) {
    ic.setReviewPly(k);
    assert.equal(boardSig(ic.board), boardSig(expect[k]), `复盘第 ${k} 手后局面应一致`);
  }
  ic.exitReview();
  assert.equal(boardSig(ic.board), boardSig(expect[8]));

  const undone = ic.undo(); // 轮到白 → 撤 2 步（Bxc6 与 dxc6）
  assert.equal(undone, 2);
  assert.equal(boardSig(ic.board), boardSig(expect[6]));
  assert.equal(ic.capturedByWhite.length, 0, '被撤的白方吃子应还原');
  assert.equal(ic.capturedByBlack.length, 0, '被撤的黑方吃子应还原');
  assert.equal(ic._posKeys.length, 7);
});

test('国象：复盘倒推还原升变 / 易位 / 吃过路兵（回归）', () => {
  // 升变
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][7] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };
  ic.board[1][0] = { type: IC_PAWN, side: IC_WHITE };
  const beforeA = cloneBoard(ic.board);
  ic.currentTurn = IC_WHITE;
  ic._trackPosition();
  let r = ic._applyMove({ fromRow: 1, fromCol: 0, toRow: 0, toCol: 0, promotion: 'Q' }, ic.board[1][0]);
  ic.moveHistory.push({ move: { fromRow: 1, fromCol: 0, toRow: 0, toCol: 0, promotion: 'Q' }, ...r });
  assert.equal(ic.board[0][0].type, IC_QUEEN);
  ic.enterReview();
  ic.setReviewPly(0);
  assert.equal(boardSig(ic.board), boardSig(beforeA), '复盘应把升变后的后倒推回兵');
  ic.exitReview();

  // 王翼易位：车与王一起倒推
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[7][4] = { type: IC_KING, side: IC_WHITE };
  ic.board[7][7] = { type: IC_ROOK, side: IC_WHITE };
  ic.board[0][4] = { type: IC_KING, side: IC_BLACK };
  const beforeB = cloneBoard(ic.board);
  ic.castlingRights = { wK: true, wQ: false, bK: false, bQ: false };
  ic._applyMove({ fromRow: 7, fromCol: 4, toRow: 7, toCol: 6, castle: 'K' }, ic.board[7][4]);
  ic.moveHistory.push({ move: { fromRow: 7, fromCol: 4, toRow: 7, toCol: 6, castle: 'K' }, captured: null, oldCastling: { wK: true, wQ: false, bK: false, bQ: false }, oldEnPassant: null, movedType: IC_KING });
  ic.enterReview();
  ic.setReviewPly(0);
  assert.equal(boardSig(ic.board), boardSig(beforeB), '复盘应还原易位的王与车');
  ic.exitReview();

  // 吃过路兵
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][7] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };
  ic.board[3][4] = { type: IC_PAWN, side: IC_WHITE };  // 白兵 e5
  ic.board[3][3] = { type: IC_PAWN, side: IC_BLACK };  // 黑兵 d5
  const beforeC = cloneBoard(ic.board);
  const rr = ic._applyMove({ fromRow: 3, fromCol: 4, toRow: 2, toCol: 3, enPassant: true }, ic.board[3][4]);
  ic.moveHistory.push({ move: { fromRow: 3, fromCol: 4, toRow: 2, toCol: 3, enPassant: true }, ...rr });
  assert.equal(ic.board[3][3], null, '过路兵应被提掉');
  ic.enterReview();
  ic.setReviewPly(0);
  assert.equal(boardSig(ic.board), boardSig(beforeC), '复盘应还原被吃的过路兵');
});

test('国象：50 回合规则按 movedType 判断兵步（回归）', () => {
  ic.init(); // 半天真局面，先手填 100 条非吃子非兵记录
  ic.moveHistory = [];
  for (let i = 0; i < 100; i++) {
    ic.moveHistory.push({
      move: { fromRow: 0, fromCol: 1, toRow: 2, toCol: 2 },
      captured: null,
      oldCastling: { wK: false, wQ: false, bK: false, bQ: false },
      movedType: 1, // 马
    });
  }
  assert.equal(ic._halfmoveClock(), 100);
  ic.moveHistory.push({
    move: { fromRow: 6, fromCol: 0, toRow: 5, toCol: 0 },
    captured: null,
    oldCastling: { wK: false, wQ: false, bK: false, bQ: false },
    movedType: IC_PAWN,
  });
  assert.equal(ic._halfmoveClock(), 0, '出现兵步后重新计数');
});

/* ───────────────────────── 五子棋 ───────────────────────── */

test('五子棋：复盘还原各手局面，悔棋撤两步（回归）', () => {
  gk.init();
  const expect = [gk.board.map((r) => r.slice())];
  const stones = [[7, 7, 1], [8, 8, 2], [7, 8, 1], [8, 7, 2]];
  for (const [r, c, p] of stones) {
    gk.board[r][c] = p;
    gk.moveHistory.push({ row: r, col: c, player: p });
    gk.lastMove = { row: r, col: c };
    expect.push(gk.board.map((row) => row.slice()));
  }
  assertNoBoardBefore(gk);
  gk.humanColor = 1;
  gk.enterReview();
  for (let k = 0; k <= 4; k++) {
    gk.setReviewPly(k);
    assert.deepEqual(gk.board, expect[k], `复盘第 ${k} 手后局面应一致`);
  }
  gk.exitReview();
  gk.undo();
  assert.equal(gk.moveHistory.length, 2);
  assert.equal(gk.board[7][8], 0);
  assert.equal(gk.board[8][7], 0);
  assert.equal(gk.board[7][7], 1);
  assert.equal(gk.board[8][8], 2);
});

/* ───────────────────────── 围棋 ───────────────────────── */

test('围棋：复盘还原被提子，悔棋还原棋面 / 提子数 / 劫点 / 停着（回归）', () => {
  go.init();
  go.board = Array.from({ length: 9 }, () => Array(9).fill(0));
  go.board[0][1] = 1; go.board[1][0] = 1; go.board[1][2] = 1; go.board[1][1] = 2; // 白子仅剩 (2,1) 一气
  go.currentPlayer = 1;
  go.moveHistory = [];
  go.koPoint = null;
  go.passCount = 0;
  go.blackPrisoners = 0; go.whitePrisoners = 0;
  const initial = go.board.map((r) => r.slice());
  const expect = [initial.map((r) => r.slice())];

  go._placeStone(2, 1); // 黑提白
  expect.push(go.board.map((r) => r.slice()));
  assert.equal(go.board[1][1], 0, '白子应被提掉');
  assert.equal(go.blackPrisoners, 1);

  go.currentPlayer = 2;
  go._recordPass(); // 白停着
  expect.push(go.board.map((r) => r.slice()));

  assertNoBoardBefore(go);
  go.enterReview();
  for (let k = 0; k <= 2; k++) {
    go.setReviewPly(k);
    assert.deepEqual(go.board, expect[k], `复盘第 ${k} 手后局面应一致`);
  }
  go.exitReview();
  assert.deepEqual(go.board, expect[2]);

  // 悔棋固定撤 2 条：先撤停着，再撤黑提子 → 回到初始局面
  go.undo();
  assert.deepEqual(go.board, initial, '被提的白子应还原、黑子应撤销');
  assert.equal(go.blackPrisoners, 0, '提子数应还原');
  assert.equal(go.moveHistory.length, 0);
  assert.equal(go.passCount, 0, '停着计数应还原');
});

test('围棋：回合记录里也不再有 boardBefore（回归）', () => {
  go.init();
  go.board = Array.from({ length: 9 }, () => Array(9).fill(0));
  go.currentPlayer = 1;
  go._placeStone(4, 4);
  go.currentPlayer = 2;
  go._placeStone(5, 5);
  assertNoBoardBefore(go);
});
