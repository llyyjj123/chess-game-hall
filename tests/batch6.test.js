'use strict';
/* 第 6 批补充：子力差数值、观战复盘辅助逻辑等纯逻辑回归 */

const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm');
const { loadFrontend } = require('./helpers/load');

const { ctx, instances } = loadFrontend();
const cc = instances['chinese-chess'];
const ic = instances['chess'];

const CC_KING = 0, CC_HORSE = 3, CC_ROOK = 4;
const IC_KNIGHT = 1, IC_ROOK = 3;
const RED = 0, BLACK = 1;
const IC_WHITE = 0, IC_BLACK = 1;

test('象棋：吃子区显示子力差（红方占优 / 黑方占优 / 均势）', () => {
  cc.init();
  cc.capturedByRed = [{ type: CC_ROOK, side: BLACK }, { type: 6, side: BLACK }]; // 车 900 + 兵 100
  cc.capturedByBlack = [{ type: CC_HORSE, side: RED }];                          // 马 400
  let html = cc.getCapturedHTML();
  assert.match(html, /子力差：红方 \+600/);

  cc.capturedByRed = [];
  cc.capturedByBlack = [{ type: CC_ROOK, side: RED }];
  html = cc.getCapturedHTML();
  assert.match(html, /子力差：黑方 \+900/);

  cc.capturedByRed = [];
  cc.capturedByBlack = [];
  assert.match(cc.getCapturedHTML(), /子力差：均势/);

  // 将/帅不计入子力差（理论上不会被吃，防御性排除）
  cc.capturedByRed = [{ type: CC_KING, side: BLACK }];
  assert.match(cc.getCapturedHTML(), /子力差：均势/);
});

test('国象：吃子区显示子力差（白方占优 / 黑方占优 / 均势）', () => {
  ic.init();
  ic.capturedByWhite = [{ type: IC_ROOK, side: IC_BLACK }];   // 500
  ic.capturedByBlack = [{ type: IC_KNIGHT, side: IC_WHITE }]; // 320
  let html = ic.getCapturedHTML();
  assert.match(html, /子力差：白方 \+180/);

  ic.capturedByWhite = [];
  ic.capturedByBlack = [{ type: IC_ROOK, side: IC_WHITE }];
  assert.match(ic.getCapturedHTML(), /子力差：黑方 \+500/);

  ic.capturedByWhite = [];
  ic.capturedByBlack = [];
  assert.match(ic.getCapturedHTML(), /子力差：均势/);
});

test('单机计时：悔棋回滚用时、复盘暂停计时、导出 / 恢复状态', () => {
  const res = vm.runInContext(`(() => {
    let now = 2000000;
    const realNow = Date.now;
    Date.now = () => now;
    activeGameId = 'chinese-chess';
    const g = { currentTurn: 0, moveHistory: [], multiplayer: false, gameOver: false, reviewing: false };
    activeGame = g;
    LocalClock.reset('chinese-chess');
    now += 2000; g.moveHistory.push({}); LocalClock.onMove();   // 红 +2s
    now += 3000; g.moveHistory.push({}); LocalClock.onMove();   // 黑 +3s
    now += 1500; g.moveHistory.push({}); LocalClock.onMove();   // 红 +1.5s
    const beforeUndo = LocalClock.exportState();
    LocalClock.undo(1); g.moveHistory.pop();                    // 撤销红最后一手
    const afterUndo = LocalClock.exportState();
    // 进入复盘 4 秒不应计入任何一方
    g.reviewing = true; LocalClock.render();
    now += 4000;
    g.reviewing = false; LocalClock.render();
    now += 1000; g.moveHistory.push({}); LocalClock.onMove();   // 红只应 +1s
    const afterReview = LocalClock.exportState();
    const restored = JSON.parse(JSON.stringify(afterReview));
    LocalClock.reset('chinese-chess');
    LocalClock.restoreState(restored);
    const afterRestore = LocalClock.exportState();
    Date.now = realNow;
    return { beforeUndo, afterUndo, afterReview, afterRestore };
  })()`, ctx);

  assert.deepEqual(res.beforeUndo.times, { red: 3500, white: 0 });
  assert.equal(res.beforeUndo.ledger.length, 3);
  assert.deepEqual(res.afterUndo.times, { red: 2000, white: 0 });
  assert.equal(res.afterUndo.ledger.length, 2);
  assert.deepEqual(res.afterReview.times, { red: 3000, white: 0 });
  assert.equal(res.afterReview.ledger.length, 3);
  assert.deepEqual(res.afterRestore, res.afterReview);
});
