/* ===============================================================
   js/core/pointer.js
   棋盘输入层 · pointer events 统一鼠标 / 触摸 / 手写笔，外加键盘操作
   - select 模式（象棋 / 国象）：按下即响应（选中或落子），拖拽时松手再落一次
   - place  模式（五子棋 / 围棋）：松手才落子，拖拽与点击走同一条路径
   - 拖拽超过阈值后在浮层画布上画「跟随指针的半透明棋子 + 吸附目标格高亮」，
     触摸拖拽时目标点整体上移 0.6 格，避免手指挡住目标格
   - 落子确认（小屏防误触）：会真正改变局面的那一下先只预览，
     点「确认落子」或再点一次同一格才落子；拖拽视为有意操作，不走确认
   - 键盘操作：棋盘聚焦后方向键移光标、回车 / 空格选中或落子、Esc 收起光标
   浮层是盖在棋盘画布上的同尺寸透明画布，不改动各棋种自己的 render()。
   =============================================================== */

const BoardInput = (() => {
  const DRAG_THRESHOLD = 8;   // px，指针移动超过它才算拖拽
  const TOUCH_LIFT = 0.6;     // 触摸拖拽时目标点上移多少格

  let st = null;        // 当前手势
  let pending = null;   // 等待二次确认的落点 { row, col, x, y }
  const cursor = { row: 0, col: 0, visible: false };   // 键盘光标
  let keyboardMode = false;   // 最近一次输入是不是键盘（决定聚焦时是否显示光标）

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
    if (!g || g.reviewing || g.gameOver || g.aiThinking || g.spectating) return true;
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

  // 触摸拖拽时的局部放大镜：从主画布裁一块以目标点为中心的放大区域，画在手指上方
  function drawMagnifier(c, sx, sy, r, T, pt, cell) {
    const g = activeGame;
    const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
    if (!cssW || !cssH) return;
    const R = Math.max(42, Math.min(58, cssW * 0.15));
    const zoom = 2;
    let mx = pt.x * sx;
    let my = pt.y * sy - (R + (g.cellSize || 30) * 0.9);
    if (my < R + 4) my = pt.y * sy + R + (g.cellSize || 30) * 0.9;
    mx = Math.max(R + 4, Math.min(cssW - R - 4, mx));
    my = Math.max(R + 4, Math.min(cssH - R - 4, my));

    c.save();
    c.beginPath();
    c.arc(mx, my, R, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = T.boardBg;
    c.fillRect(mx - R, my - R, R * 2, R * 2);
    c.translate(mx, my);
    c.scale(zoom, zoom);
    // drawImage 的源坐标是后备缓冲像素，由浏览器自动缩放到当前用户坐标
    c.drawImage(canvas, 0, 0, canvas.width, canvas.height, -(pt.x * sx), -(pt.y * sy), cssW, cssH);
    if (cell) {
      const p = getBoardXY(cell.row, cell.col);
      c.beginPath();
      c.arc(p.x * sx, p.y * sy, r + 3, 0, Math.PI * 2);
      c.strokeStyle = T.accent;
      c.lineWidth = 2;
      c.stroke();
    }
    c.restore();

    c.beginPath();
    c.arc(mx, my, R, 0, Math.PI * 2);
    c.strokeStyle = T.accent;
    c.lineWidth = 3;
    c.stroke();
    c.beginPath();
    c.arc(mx, my, R + 2.5, 0, Math.PI * 2);
    c.strokeStyle = T.boardFrame || T.boardLine;
    c.lineWidth = 1;
    c.stroke();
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
      // 小屏触屏拖拽时显示放大镜，解决格子太小指尖遮挡看不清落点的问题
      if (st && st.touch && cell && (activeGame.cellSize || 0) < 44) {
        drawMagnifier(c, sx, sy, r, T, pt, cell);
      }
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

  function drawCursor() {
    const g = activeGame;
    if (!g || !cursor.visible || !g.rows) return;
    cursor.row = Math.max(0, Math.min(cursor.row, g.rows - 1));
    cursor.col = Math.max(0, Math.min(cursor.col, g.cols - 1));
    withOverlay((c, sx, sy, r, T) => {
      const p = getBoardXY(cursor.row, cursor.col);
      c.strokeStyle = T.accent;
      c.lineWidth = 3;
      if ((g.pointerMode || 'select') === 'place') {
        c.beginPath();
        c.arc(p.x * sx, p.y * sy, r + 5, 0, Math.PI * 2);
        c.stroke();
      } else {
        const cs = (g.cellSize || 32) * sx;
        c.strokeRect(p.x * sx - cs / 2 + 2, p.y * sy - cs / 2 + 2, cs - 4, cs - 4);
      }
    });
  }

  // 按优先级重画浮层：确认预览 > 键盘光标；都没有就清空
  function redraw() {
    clearOverlay();
    if (pending) { drawPending(pending); return; }
    if (cursor.visible) drawCursor();
  }

  /* ── 落子确认 ── */
  // auto：仅在「触摸输入且格子偏小」时开启；桌面鼠标不弹确认，
  // 避免五子棋 / 19 路围棋（格子约 31px）在电脑上每点一下都要再确认
  function confirmMode(touch) {
    const v = prefGet('confirm:move', 'auto');
    if (v === '1') return true;
    if (v === '0') return false;
    return !!touch && (activeGame.cellSize || 99) < 40;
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
    showBar(true);
    redraw();
  }

  function clearPending() {
    if (!pending) return;
    pending = null;
    showBar(false);
    redraw();
  }

  // 统一的「把一次输入变成局面变化」入口
  function commit(pt, isDrag, touch) {
    const g = activeGame;
    if (!g || !g.handleClick) return;
    if (!isDrag && confirmMode(touch) && wouldMove(g, pt)) {
      if (samePending(pt)) {          // 第二次点同一格 → 真正落子
        const p = pending;
        pending = null;
        showBar(false);
        g.handleClick(p.x, p.y);
        redraw();
        return;
      }
      setPending(pt);                 // 第一次点 → 只预览，等确认
      return;
    }
    if (pending) { pending = null; showBar(false); }
    g.handleClick(pt.x, pt.y);
    redraw();
  }

  /* ── 指针手势 ── */
  function onDown(e) {
    if (!activeGame) return;
    if (e.button !== undefined && e.button > 0) return;   // 只响应主键
    keyboardMode = false;
    if (cursor.visible) cursor.visible = false;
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
    if (st.mode === 'select') commit(pt, false, st.touch);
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
      commit(liftPoint(boardPoint(e), s.touch && s.moved), s.moved, s.touch);
    }
  }

  function onCancel() {
    st = null;
    // 放弃手势并重画浮层（清掉放大镜 / 拖拽残影），但不能 clearPending()：
    // pointerup 里 releasePointerCapture 之后浏览器会补发 lostpointercapture，
    // 若清掉 pending 会把刚挂起的「落子确认」直接清掉；redraw() 会保留确认预览。
    redraw();
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);

  /* ── 键盘操作 ── */
  const KEY_DIRS = {
    ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
  };

  function resetCursor() {
    const g = activeGame;
    if (!g || !g.rows) return;
    cursor.row = Math.floor(g.rows / 2);
    cursor.col = Math.floor((g.cols || g.rows) / 2);
  }

  function onKeyDown(e) {
    const g = activeGame;
    if (!g || !g.rows) return;
    if (document.querySelector('.dlg-layer:not([hidden])')) return;   // 弹层打开时不响应
    if (e.key === 'Escape') {
      if (cursor.visible) {
        e.preventDefault();
        e.stopPropagation();
        cursor.visible = false;
        redraw();
      }
      return;
    }
    const dir = KEY_DIRS[e.key];
    if (dir) {
      e.preventDefault();
      e.stopPropagation();   // 别让 document 上的「← / → 复盘翻页」也响应
      cursor.visible = true;
      cursor.row = Math.max(0, Math.min(g.rows - 1, cursor.row + dir[0]));
      cursor.col = Math.max(0, Math.min(g.cols - 1, cursor.col + dir[1]));
      redraw();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (!cursor.visible) { cursor.visible = true; redraw(); return; }
      if (blocked()) return;
      const p = getBoardXY(cursor.row, cursor.col);
      if (!p) return;
      // 键盘回车视为明确操作，不走「落子确认」
      if (pending) { pending = null; showBar(false); }
      g.handleClick(p.x, p.y);
      redraw();
    }
  }

  canvas.addEventListener('keydown', onKeyDown);
  canvas.addEventListener('focus', () => {
    if (!keyboardMode) return;
    cursor.visible = true;
    redraw();
  });
  canvas.addEventListener('blur', () => {
    if (!cursor.visible) return;
    cursor.visible = false;
    redraw();
  });
  document.addEventListener('keydown', () => { keyboardMode = true; }, true);
  canvas.addEventListener('pointerdown', () => { keyboardMode = false; }, true);

  // 真触屏设备标记：小屏操作提示只在触屏设备显示，避免桌面窄窗口误显示
  try {
    if (typeof navigator !== 'undefined' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window)) {
      document.documentElement.dataset.touch = '1';
    }
  } catch { /* 忽略 */ }

  // 小屏触控提示：可关闭并记住偏好（老用户不用一直看到）
  (function () {
    const hint = document.getElementById('touchHint');
    const closeBtn = document.getElementById('touchHintClose');
    if (!hint) return;
    if (prefGet('magnifier:hint', '1') === '0') hint.hidden = true;
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        hint.hidden = true;
        prefSet('magnifier:hint', '0');
      });
    }
  })();

  // 确认条按钮
  const okBtn = document.getElementById('btnConfirmOk');
  const cancelBtn = document.getElementById('btnConfirmCancel');
  if (okBtn) {
    okBtn.addEventListener('click', () => {
      if (!pending || !activeGame || !activeGame.handleClick) return;
      const p = pending;
      pending = null;
      showBar(false);
      if (blocked()) { redraw(); return; }
      activeGame.handleClick(p.x, p.y);
      redraw();
    });
  }
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      const g = activeGame;
      clearPending();
      // select 模式取消落子确认时一并取消选中，避免棋盘留着"待落子"的假象
      if (g && (g.pointerMode || 'select') === 'select' && g.clearSelection) g.clearSelection();
      redraw();
    });
  }

  return {
    get dragging() { return !!(st && st.moved); },
    get pending() { return !!pending; },
    reset() {
      st = null;
      pending = null;
      cursor.visible = false;
      showBar(false);
      resetCursor();
      clearOverlay();
    },
  };
})();
