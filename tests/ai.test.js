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

test('难度分档：同为 5 层时大师档的搜索量必须明显少于困难档（回归）', () => {
  const { instances } = loadFrontend();
  for (const id of ['chinese-chess', 'chess']) {
    const g = instances[id];
    g.init();
    const b = g._cloneBoard(g.board);
    const all = id === 'chess'
      ? g._allLegalMoves(g.board, 1, g.castlingRights, g.enPassantTarget)
      : g._allLegalMoves(g.board, 1);

    // 固定深度、固定大预算，排除机器快慢的影响：差距来自置换表 + 空着裁剪本身
    const nodesAt = (useTT) => {
      g._initSearch(b);
      g._searchRoot(b, all, 5, 120000, useTT);
      return g._nodes;
    };

    const hard = nodesAt(false);
    const master = nodesAt(true);
    assert.ok(
      master < hard * 0.9,
      `${id} 同为 5 层，大师档节点数 ${master} 应明显少于困难档 ${hard}`
    );
  }
});

/* ── 五子棋 ── */

test('五子棋：中等及以上必须堵住对方的连五（回归）', () => {
  const { instances } = loadFrontend();
  const gk = instances.gomoku;
  for (const diff of [1, 2, 3]) {
    gk.init();
    gk.difficulty = diff;
    // 黑（玩家）已有四子连成一线，只剩 (9,8) 一个空位可连五
    for (const [r, c] of [[9, 9], [9, 10], [9, 11], [9, 12]]) gk.board[r][c] = 1;
    gk.board[9][13] = 2;
    const m = gk._getAIMove();
    assert.ok(m, `难度 ${diff} 应返回着法`);
    assert.deepEqual([m.row, m.col], [9, 8], `难度 ${diff} 必须堵住连五`);
  }
});

test('五子棋：简单档会漏掉对方的连五（分档回归）', () => {
  const { instances } = loadFrontend();
  const gk = instances.gomoku;
  let missed = 0;
  for (let i = 0; i < 60; i++) {
    gk.init();
    gk.difficulty = 0;
    for (const [r, c] of [[9, 9], [9, 10], [9, 11], [9, 12]]) gk.board[r][c] = 1;
    gk.board[9][13] = 2;
    const m = gk._getAIMove();
    if (m.row !== 9 || m.col !== 8) missed++;
  }
  assert.ok(missed > 0, '简单档 60 次里一次都没漏防，说明分档没有拉开');
});

test('五子棋：大师档能算出连续冲四杀（VCF）', () => {
  const { instances } = loadFrontend();
  const gk = instances.gomoku;
  gk.init();
  gk.difficulty = 3;
  // 白（AI）：横线活三 (9,9)-(9,11) + 右侧两子 (10,12)/(11,12)。
  // 两端各放一颗黑子，逼成只能走冲四：走 (9,12) 成冲四，黑只能堵 (9,8)，
  // 随后白走 (12,12) 形成纵向活四即胜。
  for (const [r, c] of [[9, 9], [9, 10], [9, 11], [10, 12], [11, 12]]) gk.board[r][c] = 2;
  for (const [r, c] of [[9, 7], [9, 13], [0, 0], [0, 1]]) gk.board[r][c] = 1;

  const m = gk._getAIMove();
  assert.deepEqual([m.row, m.col], [9, 12], '应先走冲四 (9,12)');
});

/* ── 围棋 ── */

test('围棋：困难档必须靠提子救回自己被打吃的块（回归）', () => {
  const { instances } = loadFrontend();
  const go = instances.go;
  go.init();
  go.setBoardSize(9);
  go.difficulty = 2;
  // 白 (0,0)-(0,1) 只剩 (0,2) 一口气；黑 (1,0)-(1,1) 也只剩 (1,2) 一口气。
  // 白走 (1,2) 提掉黑两子，白块立刻多出 (1,0)/(1,1) 两口气；走别的都会被黑提掉。
  go.board[0][0] = 2;
  go.board[0][1] = 2;
  go.board[1][0] = 1;
  go.board[1][1] = 1;
  go.board[2][0] = 2;
  go.board[2][1] = 2;
  go.board[0][3] = 2;
  go.board[5][5] = 1;
  go.board[4][4] = 1;
  const m = go._getAIMove();
  assert.deepEqual([m.row, m.col], [1, 2], '应走 (1,2) 提子救棋');
});

test('围棋：简单档会走出次优手（分档回归）', () => {
  const { instances } = loadFrontend();
  const go = instances.go;
  let missed = 0;
  for (let i = 0; i < 40; i++) {
    go.init();
    go.setBoardSize(9);
    go.difficulty = 0;
    go.board[0][0] = 2;
    go.board[0][1] = 2;
    go.board[1][0] = 1;
    go.board[1][1] = 1;
    go.board[2][0] = 2;
    go.board[2][1] = 2;
    go.board[0][3] = 2;
    go.board[5][5] = 1;
    go.board[4][4] = 1;
    const m = go._getAIMove();
    if (m.row !== 1 || m.col !== 2) missed++;
  }
  assert.ok(missed > 0, '简单档 40 次里每次都走最优手，说明分档没有拉开');
});

test('围棋：大师档受 3 秒时间预算约束（回归）', () => {
  const { instances } = loadFrontend();
  const go = instances.go;
  go.init();
  go.setBoardSize(19);
  go.difficulty = 3;
  for (const [r, c] of [[2, 2], [16, 16], [2, 16], [16, 2], [9, 9], [8, 8]]) {
    go.board[r][c] = (r + c) % 2 === 0 ? 1 : 2;
  }
  const t0 = Date.now();
  const m = go._getAIMove();
  const ms = Date.now() - t0;
  assert.ok(m, '应返回着法');
  assert.ok(ms < 6000, `大师档耗时 ${ms}ms，应受时间预算约束`);
});
