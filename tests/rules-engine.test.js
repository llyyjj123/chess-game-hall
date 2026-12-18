'use strict';
/* 服务端权威规则引擎测试（第 5b 批 · P2-2）
   复用前端四棋种规则代码，验证合法 / 非法着法、终局判定与先手重置。 */

const test = require('node:test');
const assert = require('node:assert');
const { createRoomRules } = require('../rules-engine');

test('象棋：合法着法通过，非法 / 越界 / 乱序 / 垃圾数据被拒', () => {
  const r = createRoomRules('chinese-chess');
  // 炮二平五 (7,7)->(7,4)
  let p = r.prepareMove('red', { fromRow: 7, fromCol: 7, toRow: 7, toCol: 4 });
  assert.equal(p.ok, true, JSON.stringify(p));
  let out = r.commit(p);
  assert.equal(out.gameOver, false);

  // 黑方走红子 → 拒绝
  p = r.prepareMove('black', { fromRow: 9, fromCol: 0, toRow: 8, toCol: 0 });
  assert.deepEqual(p, { ok: false, reason: 'illegal-move' });
  // 马走直线 → 拒绝
  p = r.prepareMove('black', { fromRow: 0, fromCol: 1, toRow: 1, toCol: 1 });
  assert.equal(p.ok, false);
  // 合法：马8进7 (0,7)->(2,6)
  p = r.prepareMove('black', { fromRow: 0, fromCol: 7, toRow: 2, toCol: 6 });
  assert.equal(p.ok, true, JSON.stringify(p));
  r.commit(p);
  // 不是黑方回合 → 拒绝
  p = r.prepareMove('black', { fromRow: 0, fromCol: 0, toRow: 1, toCol: 0 });
  assert.equal(p.ok, false);
  // 脏数据
  assert.equal(r.prepareMove('red', null).ok, false);
  assert.equal(r.prepareMove('red', { fromRow: '1', fromCol: 0, toRow: 2, toCol: 0 }).ok, false);
  assert.equal(r.prepareMove('red', { fromRow: 0, fromCol: 0, toRow: 99, toCol: 0 }).ok, false);
});

test('国象：合法着法通过，升变校验与缺省升后', () => {
  const r = createRoomRules('chess');
  let p = r.prepareMove('white', { fromRow: 6, fromCol: 4, toRow: 4, toCol: 4 });
  assert.equal(p.ok, true, JSON.stringify(p));
  r.commit(p);
  p = r.prepareMove('black', { fromRow: 1, fromCol: 4, toRow: 3, toCol: 4 });
  assert.equal(p.ok, true);
  r.commit(p);

  // 车被兵挡住
  p = r.prepareMove('white', { fromRow: 7, fromCol: 0, toRow: 5, toCol: 0 });
  assert.equal(p.ok, false);
  // 非升变手携带升变字段
  p = r.prepareMove('white', { fromRow: 7, fromCol: 6, toRow: 5, toCol: 5, promotion: 'Q' });
  assert.equal(p.ok, false);
  // 非法升变字符
  p = r.prepareMove('white', { fromRow: 6, fromCol: 0, toRow: 5, toCol: 0, promotion: 'X' });
  assert.equal(p.ok, false);

  // 摆一个升变局面：白兵 a7 -> a8 升变
  const g = r.game;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) g.board[i][j] = null;
  g.board[0][7] = { type: 5, side: 1 };  // 黑王 h8
  g.board[7][7] = { type: 5, side: 0 };  // 白王 h1
  g.board[1][0] = { type: 0, side: 0 };  // 白兵 a7
  g.currentTurn = 0;
  p = r.prepareMove('white', { fromRow: 1, fromCol: 0, toRow: 0, toCol: 0, promotion: 'q' });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.move.promotion, 'Q');
  r.commit(p);
  assert.equal(g.board[0][0].type, 4, '升变为后');

  // 缺省升变字段时自动升后
  const r2 = createRoomRules('chess');
  const g2 = r2.game;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) g2.board[i][j] = null;
  g2.board[0][7] = { type: 5, side: 1 };
  g2.board[7][7] = { type: 5, side: 0 };
  g2.board[1][0] = { type: 0, side: 0 };
  p = r2.prepareMove('white', { fromRow: 1, fromCol: 0, toRow: 0, toCol: 0 });
  assert.equal(p.ok, true);
  assert.equal(p.move.promotion, 'Q');
});

test('五子棋：占位 / 越界 / 乱序被拒，连五终局由服务端判定', () => {
  const r = createRoomRules('gomoku');
  let p = r.prepareMove('black', { row: 9, col: 9 });
  assert.equal(p.ok, true);
  r.commit(p);
  p = r.prepareMove('white', { row: 0, col: 0 });
  assert.equal(p.ok, true);
  r.commit(p);

  // 已有子 / 越界 / 非整数 / 不是白方回合
  assert.equal(r.prepareMove('black', { row: 9, col: 9 }).ok, false);
  assert.equal(r.prepareMove('black', { row: -1, col: 0 }).ok, false);
  assert.equal(r.prepareMove('black', { row: 19, col: 0 }).ok, false);
  assert.equal(r.prepareMove('black', { row: 0.5, col: 0 }).ok, false);
  assert.equal(r.prepareMove('white', { row: 1, col: 1 }).ok, false);

  // 黑棋横向连五：(9,9) 已有，再落 3 子 + 最后一子成五
  for (let i = 1; i <= 3; i++) {
    p = r.prepareMove('black', { row: 9, col: 9 + i });
    assert.equal(p.ok, true);
    assert.equal(r.commit(p).gameOver, false);
    p = r.prepareMove('white', { row: 5, col: 5 + i });
    assert.equal(p.ok, true);
    assert.equal(r.commit(p).gameOver, false);
  }
  p = r.prepareMove('black', { row: 9, col: 13 });
  assert.equal(p.ok, true);
  const out = r.commit(p);
  assert.equal(out.gameOver, true);
  assert.equal(out.winner, 'black');
  // 终局后再走 → game-over
  p = r.prepareMove('white', { row: 15, col: 15 });
  assert.deepEqual(p, { ok: false, reason: 'game-over' });
});

test('围棋：底线 / 劫 / 自杀 / 提子 / 停着终局与棋盘大小', () => {
  const r = createRoomRules('go', 9);
  assert.equal(r.game.boardSize, 9);

  const play = (side, row, col) => {
    const p = r.prepareMove(side, { row, col });
    assert.equal(p.ok, true, `${side} ${row},${col}: ${JSON.stringify(p)}`);
    return r.commit(p);
  };
  play('black', 0, 1);
  play('white', 1, 1);
  play('black', 1, 0);
  play('white', 8, 8);
  play('black', 1, 2);
  play('white', 8, 7);
  play('black', 2, 1);   // 提掉 (1,1) 白子
  assert.equal(r.game.board[1][1], 0);
  assert.equal(r.game.blackPrisoners, 1);

  // 劫：白不能立刻回提
  const ko = r.prepareMove('white', { row: 1, col: 1 });
  assert.equal(ko.ok, false);
  // 越界
  assert.equal(r.prepareMove('white', { row: 9, col: 0 }).ok, false);

  // 开一块新棋盘测自杀：黑占 (0,1)(1,0)(1,2)(2,1) 四面包围，白落 (1,1) 无气无提 → 自杀
  const r2 = createRoomRules('go', 9);
  r2.game.board[0][1] = 1; r2.game.board[1][0] = 1; r2.game.board[1][2] = 1; r2.game.board[2][1] = 1;
  r2.game.currentPlayer = 2;
  assert.equal(r2.prepareMove('white', { row: 1, col: 1 }).ok, false, '自杀手应被拒');

  // 两次停着终局
  let pp = r.preparePass('white');
  assert.equal(pp.ok, true);
  assert.equal(r.commitPass('white').gameOver, false);
  pp = r.preparePass('black');
  assert.equal(pp.ok, true);
  const out = r.commitPass('black');
  assert.equal(out.gameOver, true);
  assert.ok(out.winner === 'black' || out.winner === 'white' || out.winner === null);

  // 非围棋不允许停着
  assert.equal(createRoomRules('chinese-chess').preparePass('red').ok, false);

  // 19 路棋盘
  const big = createRoomRules('go', 19);
  assert.equal(big.game.boardSize, 19);
  assert.equal(big.prepareMove('black', { row: 18, col: 18 }).ok, true);
  assert.equal(big.prepareMove('black', { row: 19, col: 0 }).ok, false);
});

test('复盘重置：再来一局把先手方与 room.turn 对齐（赢家先手）', () => {
  const r = createRoomRules('gomoku');
  r.reset('white');
  assert.equal(r.prepareMove('black', { row: 0, col: 0 }).ok, false, '白先时黑不能先走');
  assert.equal(r.prepareMove('white', { row: 0, col: 0 }).ok, true);

  const rc = createRoomRules('chinese-chess');
  rc.reset('black');
  assert.equal(rc.prepareMove('black', { fromRow: 0, fromCol: 0, toRow: 1, toCol: 0 }).ok, true);
  const ri = createRoomRules('chess');
  ri.reset('black');
  assert.equal(ri.prepareMove('black', { fromRow: 1, fromCol: 4, toRow: 3, toCol: 4 }).ok, true);
});
