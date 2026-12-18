/* ===============================================================
   js/core/pointer.js
   棋盘输入层 · pointer events 统一鼠标 / 触摸 / 手写笔
   - select 模式（象棋 / 国象）：按下即响应（选中或落子），拖拽时松手再落一次
   - place  模式（五子棋 / 围棋）：松手才落子，拖拽与点击走同一条路径
   - 拖拽超过阈值后在浮层画布上画「跟随指针的半透明棋子 + 吸附目标格高亮」，
     触摸拖拽时目标点整体上移 0.6 格，避免手指挡住目标格
   - 落子确认（小屏防误触）：会真正改变局面的那一下先只预览，
     点「确认落子」或再点一次同一格才落子；拖拽视为有意操作，不走确认
   浮层是盖在棋盘画布上的同尺寸透明画布，不改动各棋种自己的 render()。
   =============================================================== */

const BoardInput = (() => {
  const DRAG_THRESHOLD = 8;   // px，指针移动超过它才算拖拽
  const TOUCH_LIFT = 0.6;     // 触摸拖拽时目标点上移多少格

  let st = null;        // 当前手势
  let pending = null;   // 等待二次确认的落点 { row, col, x, y }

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

  /* ── 浮层画布 ── */
  function overlay() {
    return document.getElementById('dragLayer');
  }

  function clearOverlay() {
    const o = overlay();
    if (!o) return;
    const c = o.getContext('2d');
    if (c) c.clearRect(0, 0, o.width, o.height);
  }

  // 统一处理浮层尺寸 / DPR / 清屏，再把「逻辑坐标 → 浮层坐标」的换算交给回调
  function withOverlay(fn) {
    const o = overlay();
    if (!o || !activeGame) return;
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
    fn(c, sx, sy, (g.pieceR || g.stoneR || 10) * sx, themeColors());
  }

  function drawDrag(pt, cell) {
    withOverlay((c, sx, sy, r, T) => {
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
    });
  }

  function drawPending(cell) {
    withOverlay((c, sx, sy, r, T) => {
      const p = getBoardXY(cell.row, cell.col);
      c.beginPath();
      c.arc(p.x * sx, p.y * sy, r + 4, 0, Math.PI * 2);
      c.strokeStyle = T.accent;
      c.lineWidth = 2.5;
      c.setLineDash([5, 3]);
      c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 0.28;
      c.beginPath();
      c.arc(p.x * sx, p.y * sy, r, 0, Math.PI * 2);
      c.fillStyle = T.accent;
      c.fill();
      c.globalAlpha = 1;
    });
  }

  /* ── 落子确认 ── */
  function confirmMode() {
    const v = prefGet('confirm:move', 'auto');
    if (v === '1') return true;
    if (v === '0') return false;
    return (activeGame.cellSize || 99) < 40;   // auto：格子小于 40px 的小棋盘自动开
  }

  // 这一下是否会真正改变局面（place 模式永远会；select 模式要落在合法目标上）
  function wouldMove(g, pt) {
    if ((g.pointerMode || 'select') === 'place') return true;
    if (!g.selectedPiece || !Array.isArray(g.validMoves)) return false;
    const hit = pickNearest(pt.x, pt.y, g.rows, g.cols);
    return !!(hit && g.validMoves.some((m) => m.toRow === hit.row && m.toCol === hit.col));
  }

  function samePending(pt) {
    if (!pending) return false;
    const hit = pickNearest(pt.x, pt.y, activeGame.rows, activeGame.cols);
    return !!hit && hit.row === pending.row && hit.col === pending.col;
  }

  function showBar(on) {
    const bar = document.getElementById('confirmBar');
    if (bar) bar.hidden = !on;
  }

  function setPending(pt) {
    const hit = pickNearest(pt.x, pt.y, activeGame.rows, activeGame.cols);
    if (!hit) return;
    pending = { row: hit.row, col: hit.col, x: pt.x, y: pt.y };
    drawPending(hit);
    showBar(true);
  }

  function clearPending() {
    if (!pending) return;
    pending = null;
    clearOverlay();
    showBar(false);
  }

  // 统一的「把一次输入变成局面变化」入口
  function commit(pt, isDrag) {
    const g = activeGame;
    if (!g || !g.handleClick) return;
    if (!isDrag && confirmMode() && wouldMove(g, pt)) {
      if (samePending(pt)) {          // 第二次点同一格 → 真正落子
        const p = pending;
        clearPending();
        g.handleClick(p.x, p.y);
        return;
      }
      setPending(pt);                 // 第一次点 → 只预览，等确认
      return;
    }
    clearPending();
    g.handleClick(pt.x, pt.y);
  }

  /* ── 手势 ── */
  function onDown(e) {
    if (!activeGame) return;
    if (e.button !== undefined && e.button > 0) return;   // 只响应主键
    if (blocked()) { clearPending(); return; }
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
    // select 模式按下即响应：选中棋子 / 落子，手感比等 click 更快
    if (st.mode === 'select') commit(pt, false);
  }

  function onMove(e) {
    if (!st || e.pointerId !== st.id) return;
    if (!st.moved && Math.hypot(e.clientX - st.x0, e.clientY - st.y0) < DRAG_THRESHOLD) return;
    st.moved = true;
    if (!activeGame) return;
    const target = liftPoint(boardPoint(e), st.touch);
    drawDrag(target, pickNearest(target.x, target.y, activeGame.rows, activeGame.cols));
  }

  function onUp(e) {
    if (!st || e.pointerId !== st.id) return;
    const s = st;
    st = null;
    if (s.moved) clearOverlay();
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* 同上 */ }
    if (!activeGame || !activeGame.handleClick) return;
    if (blocked()) { clearPending(); return; }
    // place 模式：点击与拖拽都在松手时落子；select 模式：只有真拖拽才补一次落子
    if (s.mode === 'place' || s.moved) {
      commit(liftPoint(boardPoint(e), s.touch && s.moved), s.moved);
    }
  }

  function onCancel() {
    st = null;
    // 这里只放弃手势，不能 clearPending()：pointerup 里 releasePointerCapture 之后
    // 浏览器会补发一次 lostpointercapture，会把刚挂起的「落子确认」直接清掉。
    // 确认状态由「确认落子 / 取消」按钮、下一次点击或切棋种时的 reset() 负责清理。
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);

  // 确认条按钮
  const okBtn = document.getElementById('btnConfirmOk');
  const cancelBtn = document.getElementById('btnConfirmCancel');
  if (okBtn) {
    okBtn.addEventListener('click', () => {
      if (!pending || !activeGame || !activeGame.handleClick) return;
      const p = pending;
      clearPending();
      if (blocked()) return;
      activeGame.handleClick(p.x, p.y);
    });
  }
  if (cancelBtn) cancelBtn.addEventListener('click', clearPending);

  return {
    get dragging() { return !!(st && st.moved); },
    get pending() { return !!pending; },
    reset() { st = null; clearPending(); },
  };
})();
