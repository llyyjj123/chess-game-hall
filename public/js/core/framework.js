/* ===============================================================
   js/core/framework.js
   核心 · 画布与坐标框架
   =============================================================== */

// ===================================================================
//  GAME PLATFORM FRAMEWORK
// ===================================================================

const canvas = document.getElementById('boardCanvas');
const ctx = canvas.getContext('2d');

let getBoardXY = null; // function(row, col) => {x, y} — 由各棋种的 _calcSizes() 赋值

// ── 静态资源版本号 ────────────────────────────────────────────────
// 所有资源 URL 统一带 ?v=，配合服务端的 immutable 强缓存（见 server.js）。
// 改动 public/ 下任何资源后递增此版本号即可让旧缓存失效。
// 注意：ai/worker.js 里有一份同名常量（Worker 访问不到主线程全局），改这里要同步改那边。
const ASSET_VERSION = '2.3.0';

function assetUrl(path) {
  return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'v=' + ASSET_VERSION;
}

// ── 落点拾取 ─────────────────────────────────────────────────────
// 统一用「最近交叉点 / 最近格心」判定，不设半径上限。
// 原实现每个棋种各写一套循环，且带 0.48~0.6*cs 的半径阈值：
// 格子正中心到四角的距离是 0.707*cs，落在阈值之外 → 点在格子中间完全没反应（死区）。
// 现在整块棋盘任意位置都会吸附到最近的一格，小屏上有效点击区 = 整个格子。
function pickNearest(mx, my, rows, cols) {
  if (!getBoardXY) return null;
  let br = -1, bc = -1, bd = Infinity;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = getBoardXY(r, c);
      const dx = mx - p.x, dy = my - p.y;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; br = r; bc = c; }
    }
  }
  return br < 0 ? null : { row: br, col: bc, dist: Math.sqrt(bd) };
}

// ── 高清屏（DPR）适配 ────────────────────────────────────────────
// 原实现直接把 CSS 像素写进 canvas.width，在 Retina / 手机上后备缓冲
// 被拉伸，棋盘发虚。现在按 devicePixelRatio 放大后备缓冲，再用
// setTransform 把绘制坐标系拉回 CSS 像素——各游戏内部的绘制坐标
// （cellSize / padX / boardW…）无需改动。
function getDPR() {
  return Math.min(window.devicePixelRatio || 1, 3); // 上限 3，避免 4K 屏过度渲染
}

function setupCanvas(logicalW, logicalH) {
  const dpr = getDPR();
  canvas.width = Math.round(logicalW * dpr);
  canvas.height = Math.round(logicalH * dpr);
  canvas.style.width = logicalW + 'px';
  canvas.style.height = logicalH + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ── 棋盘可用空间 ─────────────────────────────────────────────────
// 原实现用 `window.innerWidth - 340` 硬编码预留侧栏宽度，手机上
// （390px）算出 50px，棋盘被压成一小块。改为实测棋盘容器宽度；
// 窄屏时 CSS 断点会把侧栏移到棋盘下方，容器自然变宽。
function availableBoardSize(maxW, maxH) {
  const box = canvas.closest('.board-section');
  let w = (box && box.clientWidth) ? box.clientWidth - 12 : window.innerWidth - 340;
  let h = window.innerHeight - 150;
  if (maxW) w = Math.min(w, maxW);
  if (maxH) h = Math.min(h, maxH);
  return { w: Math.max(200, w), h: Math.max(240, h) };
}

// ── 棋盘配色 ─────────────────────────────────────────────────────
// 从 CSS 变量读取，使棋盘能跟随深浅主题。render() 在动画期间会被
// 逐帧调用，getComputedStyle 开销不小，因此缓存；主题切换时由
// theme.js 调 invalidateThemeCache() 失效。
let _themeCache = null;

function themeColors() {
  if (_themeCache) return _themeCache;
  const cs = getComputedStyle(document.documentElement);
  const v = n => cs.getPropertyValue(n).trim();
  _themeCache = {
    boardBg:    v('--board-bg'),
    boardLine:  v('--board-line'),
    boardFrame: v('--board-frame'),
    pieceFace:  v('--piece-face'),
    pieceRed:   v('--piece-red'),
    pieceBlack: v('--piece-black'),
    stoneBlack: v('--stone-black'),
    stoneWhite: v('--stone-white'),
    stoneEdge:  v('--stone-edge'),
    glyphLight: v('--glyph-light'),
    glyphDark:  v('--glyph-dark'),
    hlLast:     v('--hl-last'),
    hlMark:     v('--hl-mark'),
    hlMarkStrong: v('--hl-mark-strong'),
    hlGood:     v('--hl-good'),
    hlSelect:   v('--hl-select'),
    accent:     v('--accent'),
    text:       v('--text'),
    text2:      v('--text-2'),
  };
  return _themeCache;
}

function invalidateThemeCache() { _themeCache = null; }

// 「合法落子提示」开关（默认开）。关掉后选中棋子不再画落点圆点 / 可吃标记。
function showMoveHints() {
  return prefGet('hint:moves', '1') !== '0';
}
