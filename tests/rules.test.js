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
const IC_KNIGHT = 1;
const IC_BISHOP = 2;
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

test('象棋：记谱 —— 纵走记步数、斜走记目标纵线、红方用中文数字（回归）', () => {
  cc.init();
  clearBoard(cc, 10, 9);
  cc.board[9][4] = { type: CC_KING, side: RED };
  cc.board[0][3] = { type: CC_KING, side: BLACK };
  cc.board[9][0] = { type: CC_ROOK, side: RED };
  cc.board[9][1] = { type: CC_HORSE, side: RED };

  // 纵走 4 步 → 车九进四（原实现会记成「车 9 进 9」）
  assert.equal(cc._getMoveNotation({ fromRow: 9, fromCol: 0, toRow: 5, toCol: 0 }, cc.board), '车九进四');
  // 横走 → 车九平五
  assert.equal(cc._getMoveNotation({ fromRow: 9, fromCol: 0, toRow: 9, toCol: 4 }, cc.board), '车九平五');
  // 马斜走 → 马八进七（原实现会记成「马 7 平 8」）
  assert.equal(cc._getMoveNotation({ fromRow: 9, fromCol: 1, toRow: 7, toCol: 2 }, cc.board), '马八进七');
});

test('象棋：初始局面入指纹表（回归）', () => {
  cc.init();
  assert.equal(cc._posKeys.length, 1, '初始局面应占一条指纹，否则三次重复会晚一手才判');
});

test('象棋：悔棋回滚局面指纹并返回实际撤销步数（回归）', () => {
  cc.init();
  // 手工走两手（直接驱动规则层，避开异步 AI）
  const before1 = cc._cloneBoard(cc.board);
  const m1 = cc._allLegalMoves(cc.board, RED)[0];
  const r1 = cc._makeMove(cc.board, m1);
  cc.board = r1.board;
  cc.moveHistory.push({ move: m1, captured: r1.captured, boardBefore: before1 });
  cc.currentTurn = BLACK;
  cc._checkGameEnd(RED); // 记录第 1 个局面指纹

  const before2 = cc._cloneBoard(cc.board);
  const m2 = cc._allLegalMoves(cc.board, BLACK)[0];
  const r2 = cc._makeMove(cc.board, m2);
  cc.board = r2.board;
  cc.moveHistory.push({ move: m2, captured: r2.captured, boardBefore: before2 });
  cc.currentTurn = RED;
  cc._checkGameEnd(BLACK); // 记录第 2 个局面指纹

  assert.equal(cc._posKeys.length, 3, '初始局面 + 两手');
  const undone = cc.undo(); // 轮到红 → 一次撤 2 步
  assert.equal(undone, 2, '应返回实际撤销步数');
  assert.equal(cc.moveHistory.length, 0);
  assert.equal(cc._posKeys.length, 1, '指纹必须与历史一起回滚（只剩初始局面），否则会误判长将 / 三次重复');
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

test('国象：车在原位被吃掉后易位权失效（回归）', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[7][4] = { type: IC_KING, side: IC_WHITE };
  ic.board[7][0] = { type: IC_ROOK, side: IC_WHITE }; // a1 车
  ic.board[0][4] = { type: IC_KING, side: IC_BLACK };
  ic.board[0][0] = { type: IC_ROOK, side: IC_BLACK }; // 黑车 a8 → 吃 a1
  ic.castlingRights = { wK: false, wQ: true, bK: false, bQ: false };

  ic._applyMove({ fromRow: 0, fromCol: 0, toRow: 7, toCol: 0 }, ic.board[0][0]);
  assert.equal(ic.castlingRights.wQ, false, 'a1 的车被吃掉后后翼易位权应失效');
});

test('国象：角上是敌车时不生成易位着法（回归）', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[7][4] = { type: IC_KING, side: IC_WHITE };
  ic.board[7][7] = { type: IC_ROOK, side: IC_BLACK }; // h1 上是敌车
  ic.board[0][4] = { type: IC_KING, side: IC_BLACK };
  ic.castlingRights = { wK: true, wQ: false, bK: false, bQ: false };

  const moves = ic._getLegalMoves(ic.board, 7, 4, ic.castlingRights, null);
  assert.ok(!moves.some((m) => m.castle), 'h1 不是己方车时不应提供易位');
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

test('国象：子力不足判和（回归）', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][0] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };
  ic.board[7][0] = { type: IC_BISHOP, side: IC_WHITE }; // K+B vs K
  ic._checkGameEnd(IC_WHITE);
  assert.equal(ic.gameOver, true);
  assert.equal(ic.getWinnerSide(), null);
  assert.match(ic.gameResult, /子力不足/);
});

test('国象：三次重复局面判和（回归）', () => {
  ic.init();
  const key = ic._positionKey();
  ic._posKeys = [key, key, key];
  ic._checkGameEnd(IC_WHITE);
  assert.equal(ic.gameOver, true);
  assert.equal(ic.getWinnerSide(), null);
  assert.match(ic.gameResult, /三次重复/);
});

test('国象：50 回合无吃子无兵移动判和（回归）', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][0] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };
  ic.board[0][1] = { type: IC_KNIGHT, side: IC_BLACK };
  ic.board[7][1] = { type: IC_KNIGHT, side: IC_WHITE };
  // 伪造 100 个半回合的历史：全是马在走，不吃子、不是兵
  ic.moveHistory = [];
  for (let i = 0; i < 100; i++) {
    ic.moveHistory.push({
      move: { fromRow: 0, fromCol: 1, toRow: 2, toCol: 2 },
      captured: null,
      boardBefore: ic._cloneBoard(ic.board),
    });
  }
  ic._checkGameEnd(IC_WHITE);
  assert.equal(ic.gameOver, true);
  assert.match(ic.gameResult, /50 回合/);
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

test('国象：被将军时不能易位（回归）', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[7][4] = { type: IC_KING, side: IC_WHITE }; // 白王 e1
  ic.board[7][7] = { type: IC_ROOK, side: IC_WHITE }; // 白车 h1
  ic.board[0][4] = { type: IC_ROOK, side: IC_BLACK }; // 黑车 e8 → e 线将军
  ic.castlingRights = { wK: true, wQ: false, bK: false, bQ: false };

  assert.equal(ic._isInCheck(ic.board, IC_WHITE), true, '白王应处于被将军状态');
  const moves = ic._getLegalMoves(ic.board, 7, 4, ic.castlingRights, null);
  assert.ok(!moves.some((m) => m.castle), '被将军时不应提供易位');
});

test('国象：吃过路兵必须提掉被吃的兵再判将军（回归）', () => {
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[3][0] = { type: IC_KING, side: IC_WHITE }; // 白王 a5
  ic.board[3][3] = { type: IC_PAWN, side: IC_WHITE }; // 白兵 d5
  ic.board[3][4] = { type: IC_PAWN, side: IC_BLACK }; // 黑兵 e5（刚 e7-e5）
  ic.board[3][7] = { type: IC_ROOK, side: IC_BLACK }; // 黑车 h5
  ic.board[0][7] = { type: IC_KING, side: IC_BLACK };
  ic.enPassantTarget = { row: 2, col: 4 };

  const moves = ic._getLegalMoves(ic.board, 3, 3, ic.castlingRights, ic.enPassantTarget);
  // 吃过路兵后 e5 的黑兵被提掉，h5 的车沿第 3 行直取 a5 白王 → 属于自杀着法
  assert.ok(!moves.some((m) => m.enPassant), '横向闪将没判出来就会误判为合法');
});

test('国象：联机升变字段必须校验（回归）', () => {
  // 非法升变值：应被忽略，落点兜底为后（而不是 undefined 把棋盘污染成 render 崩溃）
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[6][0] = { type: IC_PAWN, side: IC_BLACK };
  ic.board[0][7] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };
  ic.currentTurn = IC_BLACK;
  ic.applyOpponentMove({ fromRow: 6, fromCol: 0, toRow: 7, toCol: 0, promotion: 'X' });
  assert.equal(ic.board[7][0].type, IC_QUEEN, '非法值应被忽略并兜底为后');

  // 非兵着法带 promotion：不应改棋子类型（否则可作弊）
  ic.init();
  clearBoard(ic, 8, 8);
  ic.board[0][1] = { type: IC_KNIGHT, side: IC_BLACK };
  ic.board[0][7] = { type: IC_KING, side: IC_BLACK };
  ic.board[7][7] = { type: IC_KING, side: IC_WHITE };
  ic.currentTurn = IC_BLACK;
  ic.applyOpponentMove({ fromRow: 0, fromCol: 1, toRow: 2, toCol: 2, promotion: 'Q' });
  assert.equal(ic.board[2][2].type, IC_KNIGHT, '马的着法不应被升变');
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

/* 劫争：标准简单劫 —— 提且仅提一子，且提子方落子后只剩一口气 */

// 摆一个标准劫：黑 (0,1)(2,1)(1,0) 围住白 (1,1) 的三面，
// 白 (0,2)(2,2)(1,3) 封住黑落子点 (1,2) 的其余三面
function setupKo(leaveEscape) {
  go.init();
  go.board[0][1] = 1;
  go.board[2][1] = 1;
  go.board[1][0] = 1;
  go.board[1][1] = 2; // 待提的白子，唯一气在 (1,2)
  go.board[0][2] = 2;
  go.board[2][2] = 2;
  if (!leaveEscape) go.board[1][3] = 2;
  go.currentPlayer = 1;
}

test('围棋：简单劫成立时设劫点', () => {
  setupKo(false);
  go._placeStone(1, 2);
  assert.equal(go.board[1][1], 0, '白子应被提掉');
  assert.deepEqual(go.koPoint, { row: 1, col: 1 }, '提子方仅剩一气 → 应设为劫点');
});

test('围棋：提子方还有其它气时不设劫点（回归）', () => {
  setupKo(true); // (1,3) 留空 → 黑子提子后有两口气
  go._placeStone(1, 2);
  assert.equal(go.board[1][1], 0, '白子应被提掉');
  assert.equal(go.koPoint, null, '不构成劫，不应禁着');
});

test('围棋：悔棋还原被提的子与提子数（回归）', () => {
  setupKo(false);
  go._placeStone(1, 2); // 黑提一子
  assert.equal(go.blackPrisoners, 1);

  go.currentPlayer = 2;
  go._placeStone(8, 8); // 模拟 AI 的一手，凑够两步才能悔棋

  go.undo();
  assert.equal(go.board[1][1], 2, '被提的白子应还原');
  assert.equal(go.board[1][2], 0, '黑子应被撤销');
  assert.equal(go.blackPrisoners, 0, '提子数应还原');
  assert.equal(go.koPoint, null, '劫点应还原');
});

test('围棋：联机对手落子后必须把回合交还己方（回归）', () => {
  go.init();
  go.multiplayer = true;
  go.mySide = 'black';
  go.opponentSide = 'white';
  go.applyOpponentMove({ row: 4, col: 4 });
  assert.equal(go.board[4][4], 2, '应落下对手的白子');
  assert.equal(go.currentPlayer, 1, '回合必须交还己方（黑），否则 handleClick 永远 return');
});

test('围棋：提子方是多子块且只剩一气时不设劫点（回归）', () => {
  go.init();
  // 黑 (3,5)(4,4)(4,6) 围住白 (4,5)；白 (5,4)(5,6)(7,5)(6,4)(6,6) 封住黑 (5,5)(6,5) 的外侧
  go.board[3][5] = 1;
  go.board[4][4] = 1;
  go.board[4][6] = 1;
  go.board[6][5] = 1;
  go.board[4][5] = 2;
  go.board[5][4] = 2;
  go.board[5][6] = 2;
  go.board[7][5] = 2;
  go.board[6][4] = 2;
  go.board[6][6] = 2;
  go.currentPlayer = 1;
  go._placeStone(5, 5); // 提掉 (4,5) 的白子，此时黑块 {(5,5),(6,5)} 只剩 (4,5) 一气
  assert.equal(go.board[4][5], 0, '白子应被提掉');
  assert.equal(go.koPoint, null, '提子方是 2 子块 → 回提不构成劫，不应禁着');
});

test('围棋：共用气不重复计数（回归）', () => {
  go.init();
  go.board[0][0] = 1;
  go.board[0][1] = 1;
  go.board[1][1] = 1;
  // 用白子把这一块的外侧封死，只留 (1,0) 一口气
  go.board[0][2] = 2;
  go.board[1][2] = 2;
  go.board[2][1] = 2;
  // (1,0) 同时邻接 (0,0) 与 (1,1)，按气点去重后应只算 1 口气
  assert.equal(go._countLiberties(go.board, 0, 0, 1), 1, '同一个气点不应被数两次');
});
