'use strict';
/* 第 6 批补充：子力差数值、观战复盘辅助逻辑等纯逻辑回归 */

const test = require('node:test');
const assert = require('node:assert');
const { loadFrontend } = require('./helpers/load');

const { instances } = loadFrontend();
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
