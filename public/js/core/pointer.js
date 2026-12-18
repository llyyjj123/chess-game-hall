/* ===============================================================
   js/core/pointer.js
   棋盘输入层 · pointer events 统一鼠标 / 触摸 / 手写笔
   - select 模式（象棋 / 国象）：按下即响应（选中或落子），拖拽时松手再落一次
   - place  模式（五子棋 / 围棋）：松手才落子，拖拽与点击走同一条路径
   - 拖拽超过阈值后在浮层画布上画「跟随指针的半透明棋子 + 吸附目标格高亮」，
     触摸拖拽时目标点整体上移 0.6 格，避免手指挡住目标格
   浮层是盖在棋盘画布上的同尺寸透明画布，不改动各棋种自己的 render()。
   =============================================================== */

const BoardInput = (() => {
  const DRAG_THRESHOLD = 8;   // px，指针移动超过它才算拖拽
  const TOUCH_LIFT = 0.6;     // 触摸拖拽时目标点上移多少格

  let st = null;   // 当前手势

  function boardPoint(e) {
    const rect = canvas.getBoundingClientRect();
    const g = activeGame;
    // 用逻辑尺寸（CSS 像素）换算，不能用 canvas.width —— 后者已按 DPR 放大
    const sx = (g.boardW || canvas.width) / rect.width;
    const sy = (g.boardH || canvas.height) / rect.height;
    return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
  }

  function liftPoint(pt, lift) {
    if (!lift) return pt;
    const cs = activeGame.cellSize || 0;
    return { x: pt.x, y: pt.y - TOUCH_LIFT * cs };
  }

  // 复盘中 / 终局 / AI 思考中 / 联机断线时一律不响应
  function blocked() {
    const g = activeGame;
    if (!g || g.reviewing || g.gameOver || g.aiThinking) return true;
    if (g.multiplayer && typeof mp !== 'undefined' && !mp.connected) {
      Dialog.toast('网络已断开，暂时无法落子', { type: 'error' });
      return true;
    }
    return false;
  }

  function overlay() {
    return document.getElementById('dragLayer');
  }

  function clearOverlay() {
    const o = overlay();
    if (!o) return;
    const c = o.getContext('2d');
    if (c) c.clearRect(0, 0, o.width, o.height);
  }

  function drawOverlay(pt, cell) {
    const o = overlay();
    if (!o) return;
    const g = activeGame;
    const dpr = getDPR();
    const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
    if (!cssW || !cssH) return;
    if (o.width !== Math.round(cssW * dpr) || o.height !== Math.round(cssH * dpr)) {
      o.width = Math.round(cssW * dpr);
      o.height = Math.round(cssH * dpr);
    }
    const c = o.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, cssW, cssH);

    const sx = cssW / (g.boardW || cssW), sy = cssH / (g.boardH || cssH);
    const r = (g.pieceR || g.stoneR || 10) * sx;
    const T = themeColors();

    if (cell) {
      const p = getBoardXY(cell.row, cell.col);
      c.beginPath();
      c.arc(p.x * sx, p.y * sy, r + 3, 0, Math.PI * 2);
      c.strokeStyle = T.accent;
      c.lineWidth = 2;
      c.stroke();
    }
    c.globalAlpha = 0.35;
    c.beginPath();
    c.arc(pt.x * sx, pt.y * sy, r, 0, Math.PI * 2);
    c.fillStyle = T.accent;
    c.fill();
    c.globalAlpha = 1;
  }

  function onDown(e) {
    if (!activeGame) return;
    if (e.button !== undefined && e.button > 0) return;   // 只响应主键
    if (blocked()) return;
    const pt = boardPoint(e);
    st = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      moved: false,
      touch: e.pointerType === 'touch',
      mode: activeGame.pointerMode || 'select',
    };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件没有可捕获的指针 */ }
    // select 模式按下即响应：选中棋子 / 直接落子，手感比等 click 更快
    if (st.mode === 'select' && activeGame.handleClick) activeGame.handleClick(pt.x, pt.y);
  }

  function onMove(e) {
    if (!st || e.pointerId !== st.id) return;
    if (!st.moved && Math.hypot(e.clientX - st.x0, e.clientY - st.y0) < DRAG_THRESHOLD) return;
    st.moved = true;
    if (!activeGame) return;
    const target = liftPoint(boardPoint(e), st.touch);
    drawOverlay(target, pickNearest(target.x, target.y, activeGame.rows, activeGame.cols));
  }

  function onUp(e) {
    if (!st || e.pointerId !== st.id) return;
    const s = st;
    st = null;
    clearOverlay();
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* 同上 */ }
    if (!activeGame || !activeGame.handleClick) return;
    if (blocked()) return;
    // place 模式：点击与拖拽都在松手时落子；select 模式：只有真拖拽才补一次落子
    if (s.mode === 'place' || s.moved) {
      const target = liftPoint(boardPoint(e), s.touch && s.moved);
      activeGame.handleClick(target.x, target.y);
    }
  }

  function onCancel() {
    st = null;
    clearOverlay();
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);

  return {
    get dragging() { return !!(st && st.moved); },
  };
})();
