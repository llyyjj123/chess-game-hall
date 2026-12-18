/* ===============================================================
   js/games/gomoku.js
   游戏 · 五子棋
   自 index.html 第 1264-1825 行原样搬移，逻辑未作任何改动。
   =============================================================== */

// ===================================================================
//  GOMOKU (五子棋)
// ===================================================================

const GK_SIZE = 19;
const GK_DIRS = [[1,0],[0,1],[1,1],[1,-1]];

class GomokuGame {
  constructor(canvas, ctx) {
    this.canvas = canvas; this.ctx = ctx;
    this.statusDotClass = 'white';
  }

  init() {
    this._reviewLive = null;
    this._reviewPly = null;
    this.spectating = false;
    this.gkSize = GK_SIZE;
    this.board = Array.from({length: this.gkSize}, () => Array(this.gkSize).fill(0));
    this.currentPlayer = 1;
    this.moveHistory = [];
    this.gameOver = false;
    this.gameResult = '';
    this.difficulty = loadDifficulty('gomoku', 2);
    this.aiThinking = false;
    this.lastMove = null;
    this.winningCells = [];
    this.winnerSide = null;
    this.multiplayer = false;
    this.mySide = null;
    this.opponentSide = null;
    this._calcSizes();
    this.render();
    updateUI();
    this.humanColor = 1;
  }

  _calcSizes() {
    const avail = availableBoardSize(620, 660);
    const bs = this.gkSize;
    this.rows = bs; this.cols = bs;
    this.pointerMode = 'place';    // 直接落子（拖拽松手即落）
    this.cellSize = Math.max(16, Math.floor(Math.min(avail.w / (bs + 0.5), avail.h / (bs + 0.5))));
    this.padX = this.cellSize;
    this.padY = this.cellSize;
    this.stoneR = Math.floor(this.cellSize * 0.44);
    const bw = (bs - 1) * this.cellSize + this.padX * 2;
    const bh = (bs - 1) * this.cellSize + this.padY * 2;
    this.boardW = bw; this.boardH = bh;
    setupCanvas(bw, bh);
    const cs = this.cellSize, px = this.padX, py = this.padY;
    getBoardXY = (r, c) => ({ x: px + c * cs, y: py + r * cs });
  }

  handleClick(mx, my) {
    if (this.gameOver || this.aiThinking) return;
    if (this.multiplayer && this.currentPlayer !== (this.mySide === 'black' ? 1 : 2)) return;
    const hit = pickNearest(mx, my, this.rows, this.cols);
    if (!hit || this.board[hit.row][hit.col] !== 0) return;
    const br = hit.row, bc = hit.col;

    this._placeStone(br, bc, this.currentPlayer);
    if (this.multiplayer) {
      this.currentPlayer = 3 - this.currentPlayer;
      mp.sendMove({ row: br, col: bc });
    } else if (!this.gameOver && this.currentPlayer === this.humanColor) {
      this.currentPlayer = 3 - this.currentPlayer;
      this._scheduleAI();
    }
    updateUI();
    this.render();
  }

  _placeStone(r, c, player) {
    this.board[r][c] = player;
    this.lastMove = { row: r, col: c };
    // 历史只存着法与落子方；悔棋 / 复盘直接改棋盘，不再每手克隆整盘
    this.moveHistory.push({ row: r, col: c, player });

    currentRenderFn = () => this.render();
    const from = getBoardXY(r, c);

    animatePulse(from.x, from.y, 'rgba(255,200,80,0.9)', this.stoneR, 500);
    updateMoveLog(player === 1 ? `● (${r+1},${c+1})` : `○ (${r+1},${c+1})`);

    this._checkWin(r, c, player);
    if (!this.gameOver && this._isBoardFull()) {
      this.gameOver = true;
      this.gameResult = '平局！棋盘已满';
    }
    this._soundAfterMove(player);
  }

  // 五子棋无吃子，只在终局播胜负音
  _soundAfterMove(player) {
    if (this._restoring) return;   // 恢复快照重放历史时不播音效
    const r = this.gameResult || '';
    soundForMove({
      gameOver: this.gameOver,
      draw: r.indexOf('平局') >= 0,
      // 联机时按我方视角判定 —— humanColor 恒为黑，联机执白会把胜负音播反
      iWon: this.multiplayer
        ? player === (this.mySide === 'black' ? 1 : 2)
        : player === this.humanColor,
      captured: false,
      check: false,
    });
  }


  _isBoardFull() {
    for (let r = 0; r < this.gkSize; r++)
      for (let c = 0; c < this.gkSize; c++)
        if (this.board[r][c] === 0) return false;
    return true;
  }

  _checkWin(r, c, player) {
    for (let d = 0; d < 4; d++) {
      const dr = GK_DIRS[d][0], dc = GK_DIRS[d][1];
      let count = 1;
      const cells = [{ row: r, col: c }];
      // Forward
      for (let i = 1; i < 5; i++) {
        const nr = r + dr * i, nc = c + dc * i;
        if (nr >= 0 && nr < this.gkSize && nc >= 0 && nc < this.gkSize && this.board[nr][nc] === player) {
          count++; cells.push({ row: nr, col: nc });
        } else break;
      }
      // Backward
      for (let i = 1; i < 5; i++) {
        const nr = r - dr * i, nc = c - dc * i;
        if (nr >= 0 && nr < this.gkSize && nc >= 0 && nc < this.gkSize && this.board[nr][nc] === player) {
          count++; cells.push({ row: nr, col: nc });
        } else break;
      }
      if (count >= 5) {
        this.gameOver = true;
        this.winningCells = cells;
        this.winnerSide = player === 1 ? 'black' : 'white';
        // 联机时按「我方 / 对手」表述；单机时按「你 / AI」。
        // 原实现一律按 humanColor（恒为黑）判断，联机时白方视角会显示反。
        const iWon = this.multiplayer ? (this.winnerSide === this.mySide) : (player === this.humanColor);
        if (this.spectating) {
          this.gameResult = this.winnerSide === 'black' ? '黑方获胜！五子连珠！' : '白方获胜！五子连珠！';
        } else {
          this.gameResult = iWon ? '你赢了！五子连珠！' : (this.multiplayer ? '对手获胜！五子连珠！' : 'AI获胜！五子连珠！');
        }
        if (iWon) this.statusDotClass = 'red';
        else this.statusDotClass = 'black';
        return;
      }
    }
  }

  // ═══════════════════════════════════════════════════════
  //  GOMOKU AI ENGINE - Threat Space Search + Iterative Deepening
  // ═══════════════════════════════════════════════════════

  _countLine(r, c, dr, dc, player, board, size) {
    let count = 0, i = 1;
    while (true) {
      const nr = r + dr * i, nc = c + dc * i;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr][nc] !== player) break;
      count++; i++;
    }
    return count;
  }

  _getLineInfo(r, c, dr, dc, player, board, size) {
    const fwd = this._countLine(r, c, dr, dc, player, board, size);
    const bwd = this._countLine(r, c, -dr, -dc, player, board, size);
    const total = fwd + bwd + 1;
    const fR = r + dr * (fwd + 1), fC = c + dc * (fwd + 1);
    const bR = r - dr * (bwd + 1), bC = c - dc * (bwd + 1);
    const fOpen = fR >= 0 && fR < size && fC >= 0 && fC < size && board[fR][fC] === 0;
    const bOpen = bR >= 0 && bR < size && bC >= 0 && bC < size && board[bR][bC] === 0;
    return { total, openEnds: (fOpen ? 1 : 0) + (bOpen ? 1 : 0) };
  }

  _threatScore(r, c, player, board, size) {
    let score = 0;
    for (let d = 0; d < 4; d++) {
      const dr = GK_DIRS[d][0], dc = GK_DIRS[d][1];
      const { total, openEnds } = this._getLineInfo(r, c, dr, dc, player, board, size);
      if (total >= 5) score += 100000000;
      else if (total === 4) {
        if (openEnds === 2) score += 5000000;
        else if (openEnds === 1) score += 500000;
      } else if (total === 3) {
        if (openEnds === 2) score += 500000;
        else if (openEnds === 1) score += 50000;
      } else if (total === 2) {
        if (openEnds === 2) score += 50000;
        else if (openEnds === 1) score += 5000;
      } else if (total === 1) {
        score += openEnds === 2 ? 500 : 50;
      }
    }
    return score;
  }

  _evaluateBoard(board, aiPlayer, size) {
    const humanPlayer = 3 - aiPlayer;
    let aiScore = 0, humanScore = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const cell = board[r][c];
        if (cell === aiPlayer) aiScore += this._threatScore(r, c, aiPlayer, board, size);
        else if (cell === humanPlayer) humanScore += this._threatScore(r, c, humanPlayer, board, size);
      }
    }
    return aiScore - humanScore * 1.1;
  }

  _getCandidates(board, size, range) {
    const candidates = new Set();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (board[r][c] !== 0) {
          for (let dr = -range; dr <= range; dr++) {
            for (let dc = -range; dc <= range; dc++) {
              const nr = r + dr, nc = c + dc;
              if (nr >= 0 && nr < size && nc >= 0 && nc < size && board[nr][nc] === 0) {
                candidates.add(nr * size + nc);
              }
            }
          }
        }
      }
    }
    if (candidates.size === 0) return [{ row: Math.floor(size/2), col: Math.floor(size/2) }];
    return [...candidates].map(k => ({ row: Math.floor(k / size), col: k % size }));
  }

  _getOrderedMoves(board, aiPlayer, size, range, maxMoves) {
    const humanPlayer = 3 - aiPlayer;
    const candidates = this._getCandidates(board, size, range);
    const scored = candidates.map(m => {
      board[m.row][m.col] = aiPlayer;
      const aScore = this._threatScore(m.row, m.col, aiPlayer, board, size);
      board[m.row][m.col] = humanPlayer;
      const hScore = this._threatScore(m.row, m.col, humanPlayer, board, size);
      board[m.row][m.col] = 0;
      return { ...m, score: aScore + hScore * 0.95 };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, maxMoves);
  }

  _makesFive(board, r, c, player, size) {
    for (let d = 0; d < 4; d++) {
      if (this._getLineInfo(r, c, GK_DIRS[d][0], GK_DIRS[d][1], player, board, size).total >= 5) return true;
    }
    return false;
  }

  // 找一个能让 player 直接连五的点
  _findFive(board, player, candidates, size) {
    for (const m of candidates) {
      board[m.row][m.col] = player;
      const five = this._makesFive(board, m.row, m.col, player, size);
      board[m.row][m.col] = 0;
      if (five) return m;
    }
    return null;
  }

  // 找一个能让 player 造出活四的点
  _findOpenFour(board, player, candidates, size) {
    for (const m of candidates) {
      board[m.row][m.col] = player;
      let four = false;
      for (let d = 0; d < 4; d++) {
        const info = this._getLineInfo(m.row, m.col, GK_DIRS[d][0], GK_DIRS[d][1], player, board, size);
        if (info.total === 4 && info.openEnds === 2) { four = true; break; }
      }
      board[m.row][m.col] = 0;
      if (four) return m;
    }
    return null;
  }

  // 简单档：只按「这一步自己的威胁分」挑，加大幅噪声 —— 会漏防、会走无意义的棋
  _greedyMove(board, player, candidates, size, noise) {
    let best = null, bs = -Infinity;
    for (const m of candidates) {
      board[m.row][m.col] = player;
      const s = this._threatScore(m.row, m.col, player, board, size) + Math.random() * noise;
      board[m.row][m.col] = 0;
      if (s > bs) { bs = s; best = m; }
    }
    return best || candidates[0];
  }

  // 在 (r,c) 落下 player 后，这一方向上的连子数与两端坐标（VCF 找冲四的堵点要用）
  _lineEnds(r, c, dr, dc, player, board, size) {
    let fwd = 0;
    while (true) {
      const nr = r + dr * (fwd + 1), nc = c + dc * (fwd + 1);
      if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr][nc] !== player) break;
      fwd++;
    }
    let bwd = 0;
    while (true) {
      const nr = r - dr * (bwd + 1), nc = c - dc * (bwd + 1);
      if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr][nc] !== player) break;
      bwd++;
    }
    const fR = r + dr * (fwd + 1), fC = c + dc * (fwd + 1);
    const bR = r - dr * (bwd + 1), bC = c - dc * (bwd + 1);
    const fOpen = fR >= 0 && fR < size && fC >= 0 && fC < size && board[fR][fC] === 0;
    const bOpen = bR >= 0 && bR < size && bC >= 0 && bC < size && board[bR][bC] === 0;
    return { total: fwd + bwd + 1, fOpen, fR, fC, bOpen, bR, bC };
  }

  // 连续冲四（VCF）：每一步都造出「对方只能堵」的冲四，一路逼到连五。
  // 五子棋里最强的战术手段，原实现完全没有 —— 大师档与困难档的主要差距就在这里。
  _vcf(board, player, size, plyLeft, deadline, counter) {
    if (plyLeft <= 0 || counter.n <= 0 || Date.now() > deadline) return null;
    const opp = 3 - player;
    const cands = this._getCandidates(board, size, 2);
    for (const m of cands) {
      if (counter.n <= 0 || Date.now() > deadline) break;
      counter.n--;
      board[m.row][m.col] = player;
      let win = false;
      const fours = [];
      for (let d = 0; d < 4; d++) {
        const e = this._lineEnds(m.row, m.col, GK_DIRS[d][0], GK_DIRS[d][1], player, board, size);
        if (e.total >= 5) { win = true; break; }
        if (e.total === 4) {
          if (e.fOpen && e.bOpen) { win = true; break; }   // 活四：两端都能成五，堵不住
          if (e.fOpen) fours.push({ row: e.fR, col: e.fC });
          else if (e.bOpen) fours.push({ row: e.bR, col: e.bC });
        }
      }
      if (win || fours.length >= 2) {   // 双冲四同样堵不住
        board[m.row][m.col] = 0;
        return m;
      }
      if (fours.length === 1) {
        const blk = fours[0];
        board[blk.row][blk.col] = opp;
        // 对方这一手若直接连五、或反过来造出冲四，这条线就断了
        let broken = false;
        for (let d = 0; d < 4; d++) {
          const e = this._lineEnds(blk.row, blk.col, GK_DIRS[d][0], GK_DIRS[d][1], opp, board, size);
          if (e.total >= 5 || (e.total === 4 && (e.fOpen || e.bOpen))) { broken = true; break; }
        }
        const res = broken ? null : this._vcf(board, player, size, plyLeft - 1, deadline, counter);
        board[blk.row][blk.col] = 0;
        if (res) {
          board[m.row][m.col] = 0;
          return m;
        }
      }
      board[m.row][m.col] = 0;
    }
    return null;
  }

  _minimax(board, depth, alpha, beta, isMax, aiPlayer, size, maxMoves, deadline) {
    this._nodes = (this._nodes || 0) + 1;
    // 每 64 个节点检查一次时间。
    // 原实现把 nodeCount 按值传递、每层只 +1，于是 (nodeCount & 63) === 0
    // 仅在「深度为 64 的倍数」时成立 —— 而深度上限只有 4，
    // 等于搜索中途的时间检查永远不会触发，3 秒预算形同虚设。
    if ((this._nodes & 63) === 0 && Date.now() > deadline) return this._evaluateBoard(board, aiPlayer, size);
    if (depth <= 0) return this._evaluateBoard(board, aiPlayer, size);

    const curPlayer = isMax ? aiPlayer : 3 - aiPlayer;
    const moves = this._getOrderedMoves(board, curPlayer, size, 2, maxMoves);
    if (moves.length === 0) return this._evaluateBoard(board, aiPlayer, size);

    // 连五是终局：必须立刻返回，否则搜索会继续往下算「对方也连五」，
    // 把一个已经赢下的局面评估成劣势（原实现没有终局判定，这是个真实的选错棋缺陷）
    if (isMax) {
      let best = -Infinity;
      for (const m of moves) {
        board[m.row][m.col] = curPlayer;
        const val = this._makesFive(board, m.row, m.col, curPlayer, size)
          ? 100000000 - depth
          : this._minimax(board, depth - 1, alpha, beta, false, aiPlayer, size, maxMoves, deadline);
        board[m.row][m.col] = 0;
        if (val > best) best = val;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    }
    let best = Infinity;
    for (const m of moves) {
      board[m.row][m.col] = curPlayer;
      const val = this._makesFive(board, m.row, m.col, curPlayer, size)
        ? -100000000 + depth
        : this._minimax(board, depth - 1, alpha, beta, true, aiPlayer, size, maxMoves, deadline);
      board[m.row][m.col] = 0;
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (beta <= alpha) break;
    }
    return best;
  }

  _openingBook(board, size) {
    const stones = board.flat().filter(x => x !== 0).length;
    if (stones === 0) return { row: Math.floor(size/2), col: Math.floor(size/2) };
    if (stones === 1) {
      const cx = Math.floor(size/2), cy = Math.floor(size/2);
      const offsets = [[1,1],[1,-1],[-1,1],[-1,-1],[0,1],[1,0],[0,-1],[-1,0]];
      for (const [dr, dc] of offsets) {
        const r = cx + dr, c = cy + dc;
        if (r >= 0 && r < size && c >= 0 && c < size && board[r][c] === 0) return { row: r, col: c };
      }
    }
    return null;
  }

  _getAIMove() {
    this._nodes = 0;
    const size = this.gkSize;
    const aiPlayer = 3 - this.humanColor;
    const humanPlayer = this.humanColor;
    const board = this.board;
    const startTime = Date.now();
    const diff = this.difficulty;

    const candidates = this._getCandidates(board, size, 2);
    if (candidates.length === 0) return { row: Math.floor(size/2), col: Math.floor(size/2) };

    // Opening book
    const opening = this._openingBook(board, size);
    if (opening) return opening;

    // 自己能连五就下 —— 任何难度都不会放过
    const win = this._findFive(board, aiPlayer, candidates, size);
    if (win) return win;

    // 简单：三成概率漏掉对方的连五，也不会造 / 堵活四，威胁分还带大幅噪声。
    // 原实现把「必胜 / 必防 / 堵活四 / 造活四」四步全放在所有难度前面，
    // 结果简单档的防守能力和大师档一样，只是搜索浅一点。
    if (diff === 0) {
      if (Math.random() < 0.7) {
        const block = this._findFive(board, humanPlayer, candidates, size);
        if (block) return block;
      }
      return this._greedyMove(board, aiPlayer, candidates, size, 200000);
    }

    // 中等及以上：对方的连五必须堵，活四必须堵，能造活四就造
    const block = this._findFive(board, humanPlayer, candidates, size);
    if (block) return block;
    const blockFour = this._findOpenFour(board, humanPlayer, candidates, size);
    if (blockFour) return blockFour;
    const makeFour = this._findOpenFour(board, aiPlayer, candidates, size);
    if (makeFour) return makeFour;

    // 四档的时间预算 / 候选数 / 深度上限
    const timeLimits = [200, 500, 1200, 3000];
    const maxMovesList = [6, 10, 12, 16];
    const maxDepthList = [2, 3, 5, 8];
    const deadline = startTime + (timeLimits[diff] || 300);
    const maxMoves = maxMovesList[diff] || 10;
    const maxDepth = maxDepthList[diff] || 3;

    if (diff === 3) {
      // 大师：先找自己的连续冲四杀；找不到再看对方有没有，有就找一手能破掉的
      const vcf = this._vcf(board, aiPlayer, size, 12, deadline, { n: 20000 });
      if (vcf) return vcf;
      const oppVcf = this._vcf(board, humanPlayer, size, 10, deadline, { n: 8000 });
      if (oppVcf) {
        for (const m of candidates.slice(0, 24)) {
          if (Date.now() > deadline) break;
          board[m.row][m.col] = aiPlayer;
          const still = this._vcf(board, humanPlayer, size, 10, deadline, { n: 4000 });
          board[m.row][m.col] = 0;
          if (!still) return m;
        }
      }
    }

    // 迭代加深：只有整层搜完才采纳（被超时截断的那层返回的是静态评估，覆盖上层会选出坏棋）
    let bestMove = candidates[0];
    let prevBest = null;
    for (let depth = 1; depth <= maxDepth; depth++) {
      if (Date.now() > deadline) break;
      const moves = this._getOrderedMoves(board, aiPlayer, size, 2, maxMoves);
      if (moves.length === 0) break;
      // 上一层的最佳着法排到首位，提高 α-β 剪枝率（按坐标匹配，_getOrderedMoves 返回新对象）
      if (prevBest) {
        const i = moves.findIndex((m) => m.row === prevBest.row && m.col === prevBest.col);
        if (i > 0) { const [x] = moves.splice(i, 1); moves.unshift(x); }
      }
      let curBest = moves[0], curScore = -Infinity, searched = 0, alpha = -Infinity;
      for (const m of moves) {
        if (Date.now() > deadline) break;
        board[m.row][m.col] = aiPlayer;
        const score = this._minimax(board, depth - 1, -Infinity, Infinity, false, aiPlayer, size, maxMoves, deadline);
        board[m.row][m.col] = 0;
        searched++;
        if (score > curScore) { curScore = score; curBest = m; }
        if (score > alpha) alpha = score;
      }
      if (searched < moves.length && depth > 1) break;
      bestMove = curBest;
      prevBest = curBest;
      if (curScore >= 90000000) break;   // 已经算到连五，再加深没有意义
    }

    return bestMove;
  }

  _scheduleAI() {
    if (this._restoring) return;   // 恢复快照重放历史时不触发 AI
    this.aiThinking = true;
    updateUI();

    const token = (this._aiToken = (this._aiToken || 0) + 1);
    const delay = this.difficulty >= 2 ? 300 : 150;
    setTimeout(() => {
      if (this.gameOver || token !== this._aiToken) return;
      const done = (move) => {
        if (token !== this._aiToken || this.gameOver) return;
        this._applyAIMove(move);
      };
      // 搜索放进 Worker，主线程不阻塞；失败时回退同步搜索
      AIEngine.search('gomoku', {
        board: this.board, gkSize: this.gkSize,
        humanColor: this.humanColor, difficulty: this.difficulty,
      })
        .then(done)
        .catch((err) => {
          if (AIEngine.isCancelled(err) || token !== this._aiToken || this.gameOver) return;
          console.warn('[GK] Worker 搜索失败，回退同步搜索：', err && err.message);
          let move;
          try { move = this._getAIMove(); }
          catch (e) {
            // 异常兜底：aiThinking 若不复位，handleClick 会一直 return，棋盘彻底卡死
            console.error('[GK] AI 思考异常，已放弃本步：', e);
            this.aiThinking = false;
            this.currentPlayer = this.humanColor;   // 把回合还给玩家
            updateUI();
            this.render();
            return;
          }
          done(move);
        });
    }, delay + Math.random() * 100);
  }

  // 把搜索结果落到棋盘上（原 _scheduleAI 的后半段）
  _applyAIMove(move) {
    if (move && move.row >= 0) {
      this._placeStone(move.row, move.col, 3 - this.humanColor);
      this.currentPlayer = this.humanColor;
    }
    this.aiThinking = false;
    updateUI();
    this.render();
  }

  applyOpponentMove(data, side) {
    if (this.gameOver) return;
    if (data.row < 0 || data.row >= this.gkSize || data.col < 0 || data.col >= this.gkSize) return;
    if (this.board[data.row][data.col] !== 0) return;
    // 观战 / 服务端下发带 side 时按真实落子方落子；否则按「我方对面」推算
    const myNum = this.mySide === 'black' ? 1 : 2;
    const mover = side ? (side === 'black' ? 1 : 2) : (3 - myNum);
    this._placeStone(data.row, data.col, mover);
    this.currentPlayer = 3 - mover;
    this.render();
    updateUI();
  }

  newGame() {
    clearMoveLog();   // 切难度 / 重赛 / 离开房间都会走到这里，棋谱必须一起清
    this._reviewLive = null;   // 复盘状态必须一并清掉，否则 _reviewLive 还指着旧局面
    this._reviewPly = null;
    this.board = Array.from({length: this.gkSize}, () => Array(this.gkSize).fill(0));
    this.currentPlayer = 1; this.moveHistory = []; this.gameOver = false; this.gameResult = '';
    this.aiThinking = false; this.lastMove = null; this.winningCells = []; this.statusDotClass = 'white';
    this.winnerSide = null;
    this._aiToken = (this._aiToken || 0) + 1;   // 作废任何在途的搜索结果
    AIEngine.cancel();
    this.multiplayer = false; this.mySide = null; this.opponentSide = null;
    currentRenderFn = () => this.render();
    this.render();
    updateUI();
  }

  undo() {
    if (this.gameOver || this.aiThinking || this.moveHistory.length < 2) return 0;
    if (this.reviewing) this.exitReview();   // 复盘中悔棋会污染实时棋盘
    // Undo AI move + player move
    for (let i = 0; i < 2; i++) {
      const entry = this.moveHistory.pop();
      this.board[entry.row][entry.col] = 0;
    }
    this.lastMove = this.moveHistory.length > 0
      ? { row: this.moveHistory[this.moveHistory.length - 1].row, col: this.moveHistory[this.moveHistory.length - 1].col }
      : null;
    this.currentPlayer = this.humanColor;
    updateUI();
    this.render();
    return 2;
  }

  render() {
    const ctx = this.ctx, w = this.boardW, h = this.boardH;
    const T = themeColors();
    ctx.clearRect(0, 0, w, h);
    // 扁平棋盘：纯色底 + 1px 描边，去掉渐变与粗边框
    ctx.fillStyle = T.boardBg; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = T.boardLine; ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

    const cs = this.cellSize, px = this.padX, py = this.padY;
    const tx = c => px + c * cs, ty = r => py + r * cs;

    // Grid
    ctx.strokeStyle = T.boardLine; ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let i = 0; i < this.gkSize; i++) {
      ctx.moveTo(tx(0), ty(i)); ctx.lineTo(tx(this.gkSize - 1), ty(i));
      ctx.moveTo(tx(i), ty(0)); ctx.lineTo(tx(i), ty(this.gkSize - 1));
    }
    ctx.stroke();

    // Star points (dynamic based on board size)
    const stars = this._getStarPoints(this.gkSize);
    for (const [r, c] of stars) {
      ctx.beginPath(); ctx.arc(tx(c), ty(r), cs * 0.1, 0, Math.PI * 2);
      ctx.fillStyle = T.boardLine; ctx.fill();
    }

    // Winning cells
    for (const cell of this.winningCells) {
      ctx.beginPath(); ctx.arc(tx(cell.col), ty(cell.row), this.stoneR + 4, 0, Math.PI * 2);
      ctx.fillStyle = T.hlMark; ctx.fill();
      ctx.beginPath(); ctx.arc(tx(cell.col), ty(cell.row), this.stoneR + 4, 0, Math.PI * 2);
      ctx.strokeStyle = T.hlMarkStrong; ctx.lineWidth = 2;
      ctx.setLineDash([3,3]); ctx.stroke(); ctx.setLineDash([]);
    }

    // Last move marker
    if (this.lastMove && this.winningCells.length === 0) {
      ctx.beginPath(); ctx.arc(tx(this.lastMove.col), ty(this.lastMove.row), this.stoneR + 3, 0, Math.PI * 2);
      ctx.fillStyle = T.hlLast; ctx.fill();
    }

    // Draw stones
    for (let r = 0; r < this.gkSize; r++) {
      for (let c = 0; c < this.gkSize; c++) {
        if (this.board[r][c] !== 0) this._drawStone(r, c, this.board[r][c]);
      }
    }
  }

  _getStarPoints(size) {
    if (size < 9) return [];
    const edges = [3, Math.floor(size / 2), size - 4];
    const pts = [];
    for (const r of edges) { for (const c of edges) { pts.push([r, c]); } }
    return pts;
  }

  _drawStone(row, col, player) {
    const ctx = this.ctx, x = this.padX + col * this.cellSize, y = this.padY + row * this.cellSize;
    const r = this.stoneR;
    const T = themeColors();
    // 扁平棋子：实心 + 细描边，去掉投影与径向渐变
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = player === 1 ? T.stoneBlack : T.stoneWhite; ctx.fill();
    ctx.strokeStyle = T.stoneEdge;
    ctx.lineWidth = 1; ctx.stroke();
  }

  // ── 复盘浏览 ──
  // 进入复盘时把实时局面存起来，临时把 this.board 指向历史局面渲染；
  // 期间棋盘点击被禁用（见 events.js），退出时还原。
  get reviewing() { return !!this._reviewLive; }

  enterReview() {
    if (this._reviewLive) return;
    this._reviewLive = { board: this.board, turn: this.currentTurn };
    this.setReviewPly(this.moveHistory.length);
  }

  setReviewPly(k) {
    if (!this._reviewLive) return;
    const n = Math.max(0, Math.min(k, this.moveHistory.length));
    this._reviewPly = n;
    this.board = this._boardAt(n);
    this.render();
  }

  // 从实时盘面出发，把第 n-1 手到第 k 手逐手拿掉，得到第 k 手后的局面
  _boardAt(k) {
    const n = this.moveHistory.length;
    if (k >= n) return this._reviewLive.board;
    const b = this._reviewLive.board.map((row) => row.slice());
    for (let i = n - 1; i >= k; i--) {
      const e = this.moveHistory[i];
      b[e.row][e.col] = 0;
    }
    return b;
  }

  exitReview() {
    if (!this._reviewLive) return;
    this.board = this._reviewLive.board;
    this.currentTurn = this._reviewLive.turn;
    this._reviewLive = null;
    this._reviewPly = null;
    this.render();
    updateUI();
  }

  // 认输：单机与联机通用。联机时通知对手
  resign() {
    if (this.gameOver) return;
    this.gameOver = true;
    this.winnerSide = this.multiplayer ? this.opponentSide : 'white';   // 单机时电脑执白
    this.gameResult = this.multiplayer ? '你认输了' : '你认输了 · 电脑获胜';
    this.statusDotClass = 'none';
    Sound.lose();
    if (this.multiplayer) mp.sendResign();
    this.render();
    updateUI();
  }

  getPanelHTML() {
    return `<div>
      <div class="section-title">难度 · Difficulty</div>
      <div class="diff-group" id="gkDiffGroup">
        ${diffButtonsHTML(this.difficulty)}
      </div></div>`;
  }

  bindPanelEvents() {
    const self = this;
    document.getElementById('gkDiffGroup').addEventListener('click', async function(e) {
      const btn = e.target.closest('.diff-btn');
      if (!btn) return;
      if (self.multiplayer) return;   // 联机中换难度会重开本地棋盘，破坏房间状态
      const next = parseInt(btn.dataset.diff);
      if (next === self.difficulty) return;   // 点当前已选难度不应清空对局
      if (self.moveHistory.length > 0 && !self.gameOver) {
        const ok = await Dialog.confirm('切换难度会重新开始对局，确定吗？', {
          title: '切换难度', okText: '重新开始', cancelText: '继续对局',
        });
        if (!ok) return;
      }
      this.querySelectorAll('.diff-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      self.difficulty = next;
      saveDifficulty('gomoku', next);
      if (self.moveHistory.length > 0) self.newGame();
    });
  }

  getStatusText() {
    if (this.gameOver) return this.gameResult;
    if (this.aiThinking) return '电脑思考中…';
    if (this.spectating) return this.currentPlayer === 1 ? '黑方落子' : '白方落子';
    if (this.multiplayer) {
      const isMyTurn = this.currentPlayer === (this.mySide === 'black' ? 1 : 2);
      const sideName = this.currentPlayer === 1 ? '黑方' : '白方';
      return `${sideName}落子${isMyTurn ? ' (你)' : ' (对手)'}`;
    }
    return this.currentPlayer === 1 ? '黑方落子 (你)' : '白方落子 (AI)';
  }
  getHintText() { return '点击交叉点落子 · 黑先 · 五子连珠胜'; }

  // 服务端拒绝走子时回滚本地刚落的那一手（联机是「先落子再发」）
  revertLastMove() {
    if (this.moveHistory.length === 0) return;
    const entry = this.moveHistory.pop();
    this.board[entry.row][entry.col] = 0;
    this.lastMove = this.moveHistory.length > 0
      ? { row: this.moveHistory[this.moveHistory.length - 1].row, col: this.moveHistory[this.moveHistory.length - 1].col }
      : null;
    this.currentPlayer = entry.player;
    // 落子可能已触发终局判定，一并撤销
    this.gameOver = false;
    this.gameResult = '';
    this.winningCells = [];
    this.winnerSide = null;
    updateUI();
    this.render();
  }
  getCapturedHTML() { return ''; }
  // 胜方（'black' / 'white' / null）。原先靠解析 gameResult 文案推断，
  // 而文案在联机时对白方是反的，推断出的胜方自然也是错的。
  getWinnerSide() {
    if (!this.gameOver) return null;
    return this.winnerSide || null;
  }
  // 切走棋种时必须取消在途搜索：否则结果回来会画到新棋种的画布上
  cleanup() {
    this._aiToken = (this._aiToken || 0) + 1;
    AIEngine.cancel();
    this.aiThinking = false;
  }
}

// ── 自注册 ──
// 棋种脚本按需加载（见 core/platform.js 的 loadGameScript），加载完自己登记进注册表。
// 主线程用 registerGame，Worker 用 registerWorkerGame，两边互不可见，用 typeof 判断。
if (typeof registerGame === 'function') registerGame('gomoku', GomokuGame);
if (typeof registerWorkerGame === 'function') registerWorkerGame('gomoku', GomokuGame);

