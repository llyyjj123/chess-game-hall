/* ===============================================================
   js/core/record.js
   棋谱导入导出 · 文本棋谱与分享链接（P2-3）
   覆盖中国象棋（ICCS 坐标）与国际象棋（UCI 坐标）：
     · exportText(gameId, game)  → 人读记谱 + 括号内坐标，可直接再导入
     · parseText(gameId, text)   → 从导出文本 / 纯坐标串解析出坐标着法列表
     · encodeShare / decodeShare → 分享链接 #replay=<gameId>:<坐标逗号列表>
     · applyImported(...)        → 校验每一手合法性后重放到棋盘，并进入复盘
     · openShare(...)            → 打开分享链接：切棋种 → 重放 → 复盘
   模块加载时顺带绑定面板上的「导出 / 导入 / 分享」按钮；对局数据全程只读不改。
   =============================================================== */

const ReplayIO = (() => {
  const SUPPORTED = ['chinese-chess', 'chess'];
  const NAMES = { 'chinese-chess': '中国象棋', 'chess': '国际象棋' };

  /* ── 坐标编解码 ── */
  // 象棋 ICCS：纵线 a-i（cols 0-8），横线 0-9（row 0 黑方底线 → 9，红方底线 row 9 → 0）
  function tokenToCoord(gameId, token) {
    const t = String(token || '').trim().toLowerCase();
    if (gameId === 'chinese-chess') {
      if (!/^[a-i][0-9][a-i][0-9]$/.test(t)) return null;
      const fromCol = t.charCodeAt(0) - 97;
      const fromRow = 9 - (t.charCodeAt(1) - 48);
      const toCol = t.charCodeAt(2) - 97;
      const toRow = 9 - (t.charCodeAt(3) - 48);
      if (fromRow < 0 || fromRow > 9 || toRow < 0 || toRow > 9) return null;
      if (fromRow === toRow && fromCol === toCol) return null;
      return { fromRow, fromCol, toRow, toCol };
    }
    if (gameId === 'chess') {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(t)) return null;
      const fromCol = t.charCodeAt(0) - 97;
      const fromRow = 8 - (t.charCodeAt(1) - 48);
      const toCol = t.charCodeAt(2) - 97;
      const toRow = 8 - (t.charCodeAt(3) - 48);
      if (fromRow === toRow && fromCol === toCol) return null;
      const promo = t.length > 4 ? t[4].toUpperCase() : null;
      return { fromRow, fromCol, toRow, toCol, promotion: promo };
    }
    return null;
  }

  function moveToToken(gameId, m) {
    if (!m) return '';
    if (gameId === 'chinese-chess') {
      return 'abcdefghi'[m.fromCol] + (9 - m.fromRow) + 'abcdefghi'[m.toCol] + (9 - m.toRow);
    }
    const f = (c) => 'abcdefgh'[c];
    const r = (row) => 8 - row;
    let t = f(m.fromCol) + r(m.fromRow) + f(m.toCol) + r(m.toRow);
    if (m.promotion) t += String(m.promotion).toLowerCase();
    return t;
  }

  /* ── 导出 ── */
  function exportText(gameId, game) {
    if (!SUPPORTED.includes(gameId) || !game || !game.moveHistory) {
      throw new Error('当前棋种暂不支持导出棋谱');
    }
    const moves = game.moveHistory;
    const lines = [`棋类游戏大厅 · ${NAMES[gameId]}棋谱`, `共 ${moves.length} 手`];
    let line = '';
    moves.forEach((e, i) => {
      const token = moveToToken(gameId, e.move);
      const label = e.notation ? `${e.notation}(${token})` : token;
      if (i % 2 === 0) line = `${i / 2 + 1}. ${label}`;
      else { line += ` ${label}`; lines.push(line); line = ''; }
    });
    if (line) lines.push(line);
    return lines.join('\n');
  }

  /* ── 解析导入文本 ── */
  function parseText(gameId, text) {
    if (!SUPPORTED.includes(gameId)) throw new Error('当前棋种暂不支持导入棋谱');
    const src = String(text == null ? '' : text);
    const re = gameId === 'chess'
      ? /\b([a-h][1-8][a-h][1-8][qrbn]?)\b/gi
      : /\b([a-i][0-9][a-i][0-9])\b/gi;
    const coords = [];
    let m;
    while ((m = re.exec(src)) !== null) {
      const tok = m[1].toLowerCase();
      const c = tokenToCoord(gameId, tok);
      if (c) { c.token = tok; coords.push(c); }
    }
    if (coords.length === 0) {
      throw new Error('没有识别到着法坐标。请粘贴导出的棋谱文本，或形如 h7e7 / e2e4 的坐标着法。');
    }
    return coords;
  }

  /* ── 分享链接 ── */
  function encodeShare(gameId, game) {
    if (!SUPPORTED.includes(gameId)) throw new Error('当前棋种暂不支持分享链接');
    const moves = (game && game.moveHistory) || [];
    if (moves.length === 0) throw new Error('当前还没有可分享的棋谱');
    return '#replay=' + gameId + ':' + moves.map((e) => moveToToken(gameId, e.move)).join(',');
  }

  function decodeShare(text) {
    let payload = String(text == null ? '' : text).trim();
    const idx = payload.indexOf('replay=');
    if (idx >= 0) payload = payload.slice(idx + 7);
    const amp = payload.indexOf('&');
    if (amp >= 0) payload = payload.slice(0, amp);
    try { payload = decodeURIComponent(payload); } catch { throw new Error('分享链接编码无效'); }
    const cut = payload.indexOf(':');
    if (cut < 0) throw new Error('分享链接格式不正确');
    const gameId = payload.slice(0, cut);
    if (!SUPPORTED.includes(gameId)) throw new Error('分享链接里的棋种不受支持：' + gameId);
    const raw = payload.slice(cut + 1).trim();
    if (!raw) throw new Error('分享链接里没有棋谱');
    const coords = raw.split(/[,\s]+/).filter(Boolean).map((tok) => {
      const c = tokenToCoord(gameId, tok);
      if (!c) throw new Error('分享链接包含无法识别的着法坐标：' + tok);
      c.token = tok;
      return c;
    });
    return { gameId, coords };
  }

  function buildShareUrl(gameId, game) {
    const hash = encodeShare(gameId, game);
    const base = (typeof location !== 'undefined' && location.origin && location.origin !== 'null')
      ? location.origin + location.pathname
      : '';
    return base + hash;
  }

  // 页面启动时读取 location 上的分享链接；没有则返回 null，格式坏返回 { error }
  function readLocationShare() {
    if (typeof location === 'undefined') return null;
    const hash = location.hash || '';
    const search = location.search || '';
    if (hash.indexOf('replay=') < 0 && search.indexOf('replay=') < 0) return null;
    try {
      return decodeShare(hash.indexOf('replay=') >= 0 ? hash : search);
    } catch (err) {
      return { error: err.message || '分享链接无效' };
    }
  }

  /* ── 落盘重放 ── */
  // 校验每一手合法性后重放到棋局；成功后停在最后一手并进入复盘
  function applyImported(gameId, game, coords) {
    if (!game) throw new Error('棋盘尚未就绪');
    if (!SUPPORTED.includes(gameId)) throw new Error('当前棋种暂不支持导入棋谱');
    if (!Array.isArray(coords) || coords.length === 0) throw new Error('没有可重放的着法');
    game.newGame();   // 清空旧局面 / 棋谱 / 快照 / 计时
    game._restoring = true;   // 重放期间不触发 AI、不播音效、不写快照
    try {
      coords.forEach((c, idx) => {
        const legal = gameId === 'chess'
          ? game._allLegalMoves(game.board, game.currentTurn, game.castlingRights, game.enPassantTarget)
          : game._allLegalMoves(game.board, game.currentTurn);
        const m = legal.find((x) => x.fromRow === c.fromRow && x.fromCol === c.fromCol
          && x.toRow === c.toRow && x.toCol === c.toCol);
        if (!m) throw new Error(`第 ${idx + 1} 手不合法` + (c.token ? `（${c.token}）` : ''));
        if (gameId === 'chess') {
          const piece = game.board[m.fromRow][m.fromCol];
          const promoRow = piece.side === 1 ? 7 : 0;
          if (piece.type === 0 && m.toRow === promoRow) m.promotion = c.promotion || 'Q';
        }
        game._executeMove(m);
      });
    } catch (err) {
      game._restoring = false;
      game.newGame();   // 导入失败时回到干净的新局，不留半截棋谱
      throw err;
    }
    game._restoring = false;
    if (game.moveHistory.length > 0) {
      game.enterReview();
      game.setReviewPly(game.moveHistory.length);
    }
    if (typeof updateUI === 'function') updateUI();
    if (typeof updateReviewUI === 'function') updateReviewUI();
    return coords.length;
  }

  function clearReplayHash() {
    if (typeof location === 'undefined' || typeof history === 'undefined' || !history.replaceState) return;
    if (!location.hash || location.hash.indexOf('replay=') < 0) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* 忽略 */ }
  }

  async function openShare(share) {
    if (!share || share.error) throw new Error((share && share.error) || '分享链接无效');
    // 正在联机 / 观战时打开分享链接：先退出当前房间，避免本地棋盘与房间状态错乱
    if (typeof mp !== 'undefined') {
      if (mp.roomId) mp.leaveRoom();
      else if (mp.spectating) mp.leaveSpectate();
    }
    if (typeof multiplayerMode !== 'undefined' && multiplayerMode) {
      multiplayerMode = false;
      if (typeof updateSidePanel === 'function') updateSidePanel();
    }
    await switchGame(share.gameId);
    applyImported(share.gameId, activeGame, share.coords);
    clearReplayHash();   // 载入后清掉 hash，避免后续新开局 / 刷新又回到旧分享棋谱
    if (typeof Dialog !== 'undefined') Dialog.toast(`已从分享链接载入 ${share.coords.length} 手，进入复盘`);
    return share.coords.length;
  }

  // 已停留在页面里时，把分享链接贴到地址栏（仅 hash 变化、不刷新页面）也能载入
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('hashchange', () => {
      const share = readLocationShare();
      if (!share) return;
      openShare(share).catch((err) => {
        clearReplayHash();
        if (typeof Dialog !== 'undefined') {
          Dialog.alert('分享链接无法载入：' + (err && err.message ? err.message : err), { title: '载入棋谱失败' });
        }
      });
    });
  }

  /* ── 面板按钮 ── */
  function sync() {
    const row = document.getElementById('recordActions');
    if (!row) return;
    const ok = typeof activeGame !== 'undefined' && activeGame && SUPPORTED.includes(activeGameId)
      && !activeGame.spectating
      && !(activeGame.multiplayer && typeof mp !== 'undefined' && (mp.roomId || mp.spectating));
    if (row.hidden === !ok) return;
    row.hidden = !ok;
    if (row.style) row.style.display = ok ? '' : 'none';
  }

  (function bind() {
    const expBtn = document.getElementById('btnExportRecord');
    const impBtn = document.getElementById('btnImportRecord');
    const shareBtn = document.getElementById('btnShareRecord');
    if (!expBtn || !impBtn || !shareBtn) return;

    expBtn.addEventListener('click', async () => {
      if (!activeGame || !SUPPORTED.includes(activeGameId)) return;
      if (!activeGame.moveHistory || activeGame.moveHistory.length === 0) {
        Dialog.toast('当前还没有可导出的棋谱');
        return;
      }
      const text = exportText(activeGameId, activeGame);
      await Dialog.form({
        title: '导出棋谱 · ' + (NAMES[activeGameId] || ''),
        hint: '复制下面的文本即可保存；在「导入棋谱」中粘贴可重新载入复盘。',
        value: text,
        readOnly: true,
        copyable: true,
        okText: '关闭',
        showCancel: false,
        rows: 10,
      });
    });

    impBtn.addEventListener('click', async () => {
      if (!activeGame || !SUPPORTED.includes(activeGameId)) return;
      const text = await Dialog.form({
        title: '导入棋谱 · ' + (NAMES[activeGameId] || ''),
        hint: '粘贴导出的棋谱文本（或纯坐标着法），导入成功后自动进入复盘。',
        placeholder: activeGameId === 'chess'
          ? '1. e4(e2e4) e5(e7e5) 2. Nf3(g1f3) Nc6(b8c6)'
          : '1. 炮二平五(h7e7) 马8进7(h9g7) 2. 马二进三(h7g5) 车9平8(h9g8)',
        okText: '导入并复盘',
        cancelText: '取消',
        rows: 8,
      });
      if (text == null) return;
      let coords;
      try {
        coords = parseText(activeGameId, text);
      } catch (err) {
        await Dialog.alert(err.message, { title: '无法识别棋谱' });
        return;
      }
      try {
        const n = applyImported(activeGameId, activeGame, coords);
        Dialog.toast(`已导入 ${n} 手，进入复盘`);
      } catch (err) {
        await Dialog.alert(err.message, { title: '导入失败' });
      }
    });

    shareBtn.addEventListener('click', async () => {
      if (!activeGame || !SUPPORTED.includes(activeGameId)) return;
      if (!activeGame.moveHistory || activeGame.moveHistory.length === 0) {
        Dialog.toast('当前还没有可分享的棋谱');
        return;
      }
      const url = buildShareUrl(activeGameId, activeGame);
      await Dialog.form({
        title: '分享对局链接',
        hint: '对方打开链接即可载入这份棋谱并进入复盘。',
        value: url,
        readOnly: true,
        copyable: true,
        okText: '关闭',
        showCancel: false,
        rows: 4,
      });
    });
  })();

  return {
    SUPPORTED,
    exportText,
    parseText,
    encodeShare,
    decodeShare,
    buildShareUrl,
    readLocationShare,
    applyImported,
    openShare,
    clearReplayHash,
    sync,
  };
})();
