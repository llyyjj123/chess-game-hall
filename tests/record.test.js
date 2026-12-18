'use strict';
/* 棋谱导入导出 / 分享链接测试（第 5a 批 · P2-3） */

const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm');
const { loadFrontend } = require('./helpers/load');

const { ctx, instances } = loadFrontend();
const ReplayIO = vm.runInContext('ReplayIO', ctx);
const cc = instances['chinese-chess'];
const ic = instances['chess'];
const gk = instances['gomoku'];
const go = instances['go'];

function cloneBoard(b) {
  return b.map((row) => row.map((p) => (p ? { ...p } : null)));
}
function boardSig(b) {
  return b.map((row) => row.map((p) => (p ? p.type + ':' + p.side : '.')).join(',')).join('|');
}
function findMove(moves, fromRow, fromCol, toRow, toCol) {
  return moves.find((m) => m.fromRow === fromRow && m.fromCol === fromCol && m.toRow === toRow && m.toCol === toCol);
}

function playCC(seq) {
  cc._restoring = true;
  for (const [fr, fc, tr, tc] of seq) {
    const m = findMove(cc._allLegalMoves(cc.board, cc.currentTurn), fr, fc, tr, tc);
    assert.ok(m);
    cc._executeMove(m);
  }
  cc._restoring = false;
}

test('象棋：导出文本 → 解析坐标 → 导入重放并进入复盘（往返）', () => {
  cc.init();
  const expect = [cloneBoard(cc.board)];
  cc._restoring = true;
  for (const [fr, fc, tr, tc] of [[6, 0, 5, 0], [3, 0, 4, 0], [5, 0, 4, 0], [3, 2, 4, 2]]) {
    const m = findMove(cc._allLegalMoves(cc.board, cc.currentTurn), fr, fc, tr, tc);
    cc._executeMove(m);
    expect.push(cloneBoard(cc.board));
  }
  cc._restoring = false;

  const text = ReplayIO.exportText('chinese-chess', cc);
  assert.match(text, /1\. 兵九进一\(a3a4\)/);
  assert.match(text, /共 4 手/);

  const coords = ReplayIO.parseText('chinese-chess', text);
  assert.deepEqual(coords.map((c) => c.token), ['a3a4', 'a6a5', 'a4a5', 'c6c5']);

  // 导入到同一实例（先 newGame 清空），自动复盘到最后一手
  const n = ReplayIO.applyImported('chinese-chess', cc, coords);
  assert.equal(n, 4);
  assert.equal(cc.reviewing, true, '导入后应进入复盘');
  assert.equal(cc._reviewPly, 4);
  assert.equal(boardSig(cc.board), boardSig(expect[4]));
  cc.setReviewPly(2); // 复盘可正常跳转
  assert.equal(boardSig(cc.board), boardSig(expect[2]));
  cc.exitReview();
  assert.equal(boardSig(cc.board), boardSig(expect[4]));
});

test('象棋：纯坐标文本也能解析；非法着法导入失败后局面保持干净', () => {
  const coords = ReplayIO.parseText('chinese-chess', 'a3a4 a6a5 a4a5 c6c5');
  assert.equal(coords.length, 4);

  cc.init();
  cc._restoring = true;
  cc._executeMove(findMove(cc._allLegalMoves(cc.board, cc.currentTurn), 6, 0, 5, 0));
  cc._restoring = false;
  assert.equal(cc.moveHistory.length, 1);

  const bad = ReplayIO.parseText('chinese-chess', 'a0i0'); // 车横穿棋盘被挡，非法
  assert.throws(() => ReplayIO.applyImported('chinese-chess', cc, bad), /第 1 手不合法/);
  assert.equal(cc.moveHistory.length, 0, '失败后应清空到干净新局');
  assert.equal(cc.reviewing, false);
});

test('国象：导出文本 → 解析坐标 → 导入重放并进入复盘（往返）', () => {
  ic.init();
  ic._restoring = true;
  const seq = [
    [6, 4, 4, 4], [1, 4, 3, 4],
    [7, 6, 5, 5], [0, 1, 2, 2],
  ];
  for (const [fr, fc, tr, tc] of seq) {
    ic._executeMove(findMove(ic._allLegalMoves(ic.board, ic.currentTurn, ic.castlingRights, ic.enPassantTarget), fr, fc, tr, tc));
  }
  ic._restoring = false;
  const expect = cloneBoard(ic.board);

  const text = ReplayIO.exportText('chess', ic);
  assert.match(text, /1\. e4\(e2e4\) e5\(e7e5\)/);
  const coords = ReplayIO.parseText('chess', text);
  assert.deepEqual(coords.map((c) => c.token), ['e2e4', 'e7e5', 'g1f3', 'b8c6']);

  const n = ReplayIO.applyImported('chess', ic, coords);
  assert.equal(n, 4);
  assert.equal(ic.reviewing, true);
  assert.equal(ic._reviewPly, 4);
  assert.equal(boardSig(ic.board), boardSig(expect));
  ic.exitReview();
});

test('国象：升变坐标解析与导出保留升变字段', () => {
  const coords = ReplayIO.parseText('chess', 'a7a8q e7e8n');
  assert.equal(coords[0].promotion, 'Q');
  assert.equal(coords[1].promotion, 'N');

  ic.init();
  ic.moveHistory = [{ move: { fromRow: 1, fromCol: 4, toRow: 0, toCol: 4, promotion: 'N' }, notation: 'e8=N' }];
  const text = ReplayIO.exportText('chess', ic);
  assert.match(text, /\(e7e8n\)/);
  const back = ReplayIO.parseText('chess', text);
  assert.equal(back[0].promotion, 'N');
  assert.equal(back[0].fromRow, 1);
  assert.equal(back[0].toRow, 0);
});

test('分享链接：编码 / 解码与容错', () => {
  cc.init();
  playCC([[6, 0, 5, 0], [3, 0, 4, 0]]);
  const hash = ReplayIO.encodeShare('chinese-chess', cc);
  assert.equal(hash, '#replay=chinese-chess:a3a4,a6a5');
  const s = ReplayIO.decodeShare(hash);
  assert.equal(s.gameId, 'chinese-chess');
  assert.deepEqual(s.coords.map((c) => c.token), ['a3a4', 'a6a5']);

  // 完整 URL 与其它参数也能解
  const s2 = ReplayIO.decodeShare('http://example.com/?from=share#replay=chess:e2e4,e7e5');
  assert.equal(s2.gameId, 'chess');
  assert.equal(s2.coords.length, 2);

  assert.throws(() => ReplayIO.decodeShare('#replay=badgame:a1a2'), /不受支持/);
  assert.throws(() => ReplayIO.decodeShare('#replay=chess:not-a-move'), /无法识别/);
});

test('五子棋：导出文本 → 解析 → 导入重放并进入复盘', () => {
  gk.init();
  const stones = [[9, 9, 1], [10, 10, 2], [9, 10, 1], [10, 11, 2]];
  for (const [r, c, p] of stones) {
    gk.currentPlayer = p;
    gk._placeStone(r, c, p);
    gk.currentPlayer = 3 - p;
  }
  const expect = gk.board.map((row) => row.slice());
  const text = ReplayIO.exportText('gomoku', gk);
  assert.match(text, /五子棋棋谱/);
  assert.match(text, /1\. ● \(10,10\)\(r9c9\) ○ \(11,11\)\(r10c10\)/);
  const coords = ReplayIO.parseText('gomoku', text);
  assert.deepEqual(coords.map((c) => c.token), ['r9c9', 'r10c10', 'r9c10', 'r10c11']);

  const n = ReplayIO.applyImported('gomoku', gk, coords);
  assert.equal(n, 4);
  assert.equal(gk.reviewing, true);
  assert.equal(gk._reviewPly, 4);
  assert.deepEqual(gk._boardAt(4), expect);
  gk.exitReview();
  assert.deepEqual(gk.board, expect);
  assertNoBoardBefore(gk);
});

function assertNoBoardBefore(game) {
  for (const e of game.moveHistory) {
    assert.equal(Object.prototype.hasOwnProperty.call(e, 'boardBefore'), false);
  }
}

test('围棋：导出 / 导入含停着与棋盘大小，分享链接带尺寸', () => {
  go.init();
  go.boardSize = 9;
  go.board = Array.from({ length: 9 }, () => Array(9).fill(0));
  go.currentPlayer = 1; go._placeStone(4, 4);
  go.currentPlayer = 2; go._placeStone(4, 5);
  go.currentPlayer = 1; go._recordPass();
  const expect = go.board.map((row) => row.slice());
  const text = ReplayIO.exportText('go', go);
  assert.match(text, /围棋棋谱（9 路）/);
  assert.match(text, /停着\(pass\)/);
  const coords = ReplayIO.parseText('go', text);
  assert.deepEqual(coords.map((c) => c.token), ['r4c4', 'r4c5', 'pass']);
  assert.equal(ReplayIO.applyImported('go', go, coords, { boardSize: 9 }), 3);
  assert.equal(go.reviewing, true);
  assert.equal(go._reviewPly, 3);
  assert.deepEqual(go._boardAt(3), expect);
  assert.equal(go.moveHistory[2].pass, true);
  go.exitReview();

  const hash = ReplayIO.encodeShare('go', go);
  assert.equal(hash, '#replay=go:9:r4c4,r4c5,pass');
  const s = ReplayIO.decodeShare(hash);
  assert.equal(s.gameId, 'go');
  assert.equal(s.boardSize, 9);
  assert.deepEqual(s.coords.map((c) => c.token), ['r4c4', 'r4c5', 'pass']);
  assert.equal(s.coords[2].pass, true);
});
