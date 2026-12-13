/* ===============================================================
   js/games/go.js
   游戏 · 围棋
   自 index.html 第 2618-3321 行原样搬移，逻辑未作任何改动。
   =============================================================== */

// ===================================================================
//  GO (围棋)
// ===================================================================

class GoGame {
  constructor(canvas, ctx) {
    this.canvas = canvas; this.ctx = ctx;
    this.statusDotClass = 'white';
  }

  init() {
    this.boardSize = loadBoardSize(9);
    // 原先从未给 difficulty 赋值（undefined），而面板默认高亮「中等」——
    // 两者不一致，实际按最弱逻辑运行。这里补上并从偏好读取。
    this.difficulty = loadDifficulty('go', 1);
    this.board = Array.from({length: this.boardSize}, () => Array(this.boardSize).fill(0)); // 0 empty, 1 black, 2 white
    this.currentPlayer = 1; // black first
    this.moveHistory = [];
    this.koPoint = null;
    this.passCount = 0;
    this.gameOver = false;
    this.gameResult = '';
    this.aiThinking = false;
    this.lastMove = null;
    this.winnerSide = null;
    this.humanColor = 1; // player is black
    this.blackPrisoners = 0; // captured by black (white stones)
    this.whitePrisoners = 0; // captured by white (black stones)
    this.multiplayer = false;
    this.mySide = null;
    this.opponentSide = null;
    this._calcSizes();
    this.render();
    updateUI();
  }

  _calcSizes() {
    // Give Go more canvas real estate
    const avail = availableBoardSize(620, 660);
    const bs = this.boardSize;
    this.cellSize = Math.max(12, Math.floor(Math.min(avail.w / (bs + 0.5), avail.h / (bs + 0.5))));
    this.padX = this.cellSize;
    this.padY = this.cellSize;
    this.stoneR = Math.floor(this.cellSize * 0.46);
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
    const cs = this.cellSize, px = this.padX, py = this.padY, bs = this.boardSize;
    let br = -1, bc = -1, bd = Infinity;
    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        const dx = mx - (px + c * cs), dy = my - (py + r * cs);
        const d = Math.sqrt(dx*dx+dy*dy);
        if (d < bd && d < cs * 0.48) { bd = d; br = r; bc = c; }
      }
    }
    if (br < 0 || this.board[br][bc] !== 0) return;

    // Check ko
    if (this.koPoint && this.koPoint.row === br && this.koPoint.col === bc) return;

    // Check suicide
    if (this._isSuicide(br, bc, this.currentPlayer)) {
      updateUI();
      return;
    }

    this._placeStone(br, bc);
    this.currentPlayer = 3 - this.currentPlayer;
    if (this.multiplayer) {
      mp.sendMove({ row: br, col: bc });
    }
    updateUI();
    this.render();

    if (!this.multiplayer && !this.gameOver && this.currentPlayer !== this.humanColor) this._scheduleAI();
  }

  _isSuicide(r, c, player) {
    const sim = this.board.map(row => [...row]);
    sim[r][c] = player;
    const opp = 3 - player;
    // Check if this group has liberties after placement
    const hasLiberties = this._groupHasLiberty(sim, r, c, player);
    if (hasLiberties) return false;
    // Check if any adjacent opponent stones are captured (that gives liberties)
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < this.boardSize && nc >= 0 && nc < this.boardSize) {
        if (sim[nr][nc] === opp) {
          if (!this._groupHasLiberty(sim, nr, nc, opp)) return false; // opponent group is captured
        }
      }
    }
    return true;
  }

  _groupHasLiberty(b, r, c, player) {
    const visited = new Set();
    const stack = [{r, c}];
    while (stack.length > 0) {
      const {r: cr, c: cc} = stack.pop();
      const key = cr * this.boardSize + cc;
      if (visited.has(key)) continue;
      visited.add(key);
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cr + dr, nc = cc + dc;
        if (nr < 0 || nr >= this.boardSize || nc < 0 || nc >= this.boardSize) continue;
        if (b[nr][nc] === 0) return true; // Found liberty
        if (b[nr][nc] === player && !visited.has(nr * this.boardSize + nc)) {
          stack.push({r: nr, c: nc});
        }
      }
    }
    return false;
  }

  _placeStone(r, c) {
    const boardBefore = this.board.map(row => row.slice());
    // 记录落子前的完整状态，悔棋时直接还原
    const koBefore = this.koPoint ? { ...this.koPoint } : null;
    const blackBefore = this.blackPrisoners;
    const whiteBefore = this.whitePrisoners;
    const passBefore = this.passCount;
    const sim = this.board.map(row => [...row]);
    sim[r][c] = this.currentPlayer;
    const opp = 3 - this.currentPlayer;
    let captures = 0;

    // Remove captured opponent groups
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < this.boardSize && nc >= 0 && nc < this.boardSize) {
        if (sim[nr][nc] === opp && !this._groupHasLiberty(sim, nr, nc, opp)) {
          captures += this._removeGroup(sim, nr, nc, opp);
        }
      }
    }

    // 简单劫：提且仅提一子，且提子方这一块落子后只剩一口气（就是被提掉的那一点），
    // 对方不能立刻回提 —— 否则局面立刻回到上一手之前。
    // 原实现只要提一子就把被提点设为劫点，没校验提子方自身气数，会误禁合法着法。
    this.koPoint = null;
    if (captures === 1) {
      let capR = -1, capC = -1;
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nr >= this.boardSize || nc < 0 || nc >= this.boardSize) continue;
        // sim 里已清空、而落子前的 board 里是对方子 → 这就是被提掉的那一子
        if (sim[nr][nc] === 0 && this.board[nr][nc] === opp) { capR = nr; capC = nc; break; }
      }
      // 还要求提子方是**单子**：若是一块多子只剩一气，对方回提会提掉整块，
      // 局面并不重复，属于合法着法，不能禁
      if (capR >= 0
          && this._countLiberties(sim, r, c, this.currentPlayer) === 1
          && this._countGroup(sim, r, c, this.currentPlayer) === 1) {
        this.koPoint = { row: capR, col: capC };
      }
    }

    this.board = sim;
    if (this.currentPlayer === 1) this.blackPrisoners += captures;
    else this.whitePrisoners += captures;
    this._updatePrisonerDisplay();

    this.lastMove = { row: r, col: c };
    // 历史里存「落子前」的完整状态：悔棋直接还原。
    // 原实现只把落子点清零，被提的子、提子数、passCount、劫点全部丢失。
    this.moveHistory.push({
      row: r, col: c, player: this.currentPlayer, boardBefore,
      koPointBefore: koBefore,
      blackPrisonersBefore: blackBefore,
      whitePrisonersBefore: whiteBefore,
      passCountBefore: passBefore,
    });
    this.passCount = 0;

    currentRenderFn = () => this.render();
    const from = getBoardXY(r, c);
    animatePulse(from.x, from.y, 'rgba(255,200,80,0.9)', this.stoneR, 500);
    updateMoveLog(this.currentPlayer === 1 ? `● (${r+1},${c+1})` : `○ (${r+1},${c+1})`);
    this._soundAfterMove(this.currentPlayer, captures);
  }

  _removeGroup(b, r, c, player) {
    const visited = new Set();
    const stack = [{r, c}];
    let count = 0;
    while (stack.length > 0) {
      const {r: cr, c: cc} = stack.pop();
      const key = cr * this.boardSize + cc;
      if (visited.has(key)) continue;
      visited.add(key);
      b[cr][cc] = 0;
      count++;
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cr + dr, nc = cc + dc;
        if (nr >= 0 && nr < this.boardSize && nc >= 0 && nc < this.boardSize && b[nr][nc] === player) {
          stack.push({r: nr, c: nc});
        }
      }
    }
    return count;
  }

  // 停着入历史 + 计数 + 记棋谱。
  // 必须入历史：悔棋固定弹 2 条，不记录的话会弹错条目（把对手的两手都撤掉，
  // 自己的停着被遗忘）→ 棋盘、棋谱与对手认知全部错位。
  _recordPass() {
    this.moveHistory.push({
      pass: true, row: -1, col: -1, player: this.currentPlayer,
      boardBefore: this.board.map((row) => row.slice()),
      koPointBefore: this.koPoint ? { ...this.koPoint } : null,
      blackPrisonersBefore: this.blackPrisoners,
      whitePrisonersBefore: this.whitePrisoners,
      passCountBefore: this.passCount,
    });
    this.passCount++;
    updateMoveLog(this.currentPlayer === 1 ? '● 停着' : '○ 停着');
  }

  pass() {
    if (this.gameOver || this.aiThinking) return;
    if (this.multiplayer && this.currentPlayer !== (this.mySide === 'black' ? 1 : 2)) return;
    this._recordPass();

    // 必须先通知对手再判终局：原实现 sendPass 在下面的分支之后，
    // 「我这一手造成终局」时对手收不到停着，会永远停在「白方落子」
    if (this.multiplayer) mp.sendPass();

    if (this.passCount >= 2) {
      this._endGame();
      return;
    }

    this.currentPlayer = 3 - this.currentPlayer;
    updateUI();
    this.render();

    if (!this.multiplayer && !this.gameOver && this.currentPlayer !== this.humanColor) this._scheduleAI();
  }

  _endGame() {
    this.gameOver = true;
    // Count territory + prisoners
    let blackTerritory = this.blackPrisoners;
    let whiteTerritory = this.whitePrisoners;

    // Simple territory counting: flood fill from each empty point
    const visited = Array.from({length: this.boardSize}, () => Array(this.boardSize).fill(false));
    for (let r = 0; r < this.boardSize; r++) {
      for (let c = 0; c < this.boardSize; c++) {
        if (this.board[r][c] === 0 && !visited[r][c]) {
          const territory = this._floodFillTerritory(visited, r, c);
          if (territory.owner === 1) blackTerritory += territory.count;
          else if (territory.owner === 2) whiteTerritory += territory.count;
          // If owner === 0, it's neutral (dame)
        }
      }
    }

    // Komi: 6.5 points for white
    whiteTerritory += 6.5;

    if (blackTerritory > whiteTerritory) {
      this.winnerSide = 'black';
      this.gameResult = `黑胜 ${blackTerritory.toFixed(1)} vs ${whiteTerritory.toFixed(1)}`;
      this.statusDotClass = 'black';
    } else if (whiteTerritory > blackTerritory) {
      this.winnerSide = 'white';
      this.gameResult = `白胜 ${whiteTerritory.toFixed(1)} vs ${blackTerritory.toFixed(1)}`;
      this.statusDotClass = 'none';
    } else {
      this.winnerSide = null;
      this.gameResult = '平局！';
    }
    updateUI();
  }

  _floodFillTerritory(visited, startR, startC) {
    const stack = [{r: startR, c: startC}];
    let count = 0;
    let owner; // 0 = none/neutral, 1 = black, 2 = white, 3 = both (dame)
    let foundBlack = false, foundWhite = false;

    while (stack.length > 0) {
      const {r, c} = stack.pop();
      if (visited[r][c]) continue;
      visited[r][c] = true;
      count++;

      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nr >= this.boardSize || nc < 0 || nc >= this.boardSize) continue;
        if (this.board[nr][nc] === 0 && !visited[nr][nc]) {
          stack.push({r: nr, c: nc});
        } else if (this.board[nr][nc] === 1) {
          foundBlack = true;
        } else if (this.board[nr][nc] === 2) {
          foundWhite = true;
        }
      }
    }

    if (foundBlack && !foundWhite) owner = 1;
    else if (foundWhite && !foundBlack) owner = 2;
    else owner = 0; // both or neither (dame)

    return { count, owner };
  }

  // ── AI ──
  _getAIMove() {
    const player = 3 - this.humanColor;
    const bs = this.boardSize;

    // Collect candidate positions (near existing stones)
    const candidates = new Set();
    const positions = [];

    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        if (this.board[r][c] !== 0) {
          const range = this.difficulty >= 3 ? 3 : (this.difficulty >= 2 ? 2 : 1);
          for (let dr = -range; dr <= range; dr++) {
            for (let dc = -range; dc <= range; dc++) {
              const nr = r + dr, nc = c + dc;
              if (nr >= 0 && nr < bs && nc >= 0 && nc < bs && this.board[nr][nc] === 0) {
                const key = nr * bs + nc;
                if (!candidates.has(key)) {
                  candidates.add(key);
                  positions.push({r: nr, c: nc});
                }
              }
            }
          }
        }
      }
    }

    if (positions.length === 0) {
      const center = Math.floor(bs / 2);
      return { row: center, col: center };
    }

    // Score each position
    let bestScore = -Infinity, bestMove = null;
    for (const {r, c} of positions) {
      // Skip ko
      if (this.koPoint && this.koPoint.row === r && this.koPoint.col === c) continue;
      // Skip suicide
      if (this._isSuicide(r, c, player)) continue;

      let score = 0;

      // Basic territory influence
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < bs && nc >= 0 && nc < bs) {
          if (this.board[nr][nc] === player) score += 10;
          else if (this.board[nr][nc] === this.humanColor) score -= 5;
          else if (this.board[nr][nc] === 0) score += 2;
        }
      }

      // Center preference
      const cx = Math.floor(bs/2), cy = Math.floor(bs/2);
      score += (bs - Math.abs(r - cx) - Math.abs(c - cy)) * 0.5;

      // Capture bonus
      const sim = this.board.map(row => [...row]);
      sim[r][c] = player;
      let captures = 0;
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < bs && nc >= 0 && nc < bs) {
          if (sim[nr][nc] === this.humanColor && !this._groupHasLiberty(sim, nr, nc, this.humanColor)) {
            captures += this._countGroup(sim, nr, nc, this.humanColor);
          }
        }
      }
      score += captures * 20;

      // Higher difficulty: look at diagonal influence and connections
      if (this.difficulty >= 2) {
        for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < bs && nc >= 0 && nc < bs) {
            if (this.board[nr][nc] === player) score += 5;
            else if (this.board[nr][nc] === this.humanColor) score -= 3;
          }
        }
        // Liberty count for the group if we place here
        const libCount = this._countLiberties(sim, r, c, player);
        score += libCount * 3;
      }

      // Expert: evaluate connections, shape, and influence
      if (this.difficulty >= 3) {
        let connections = 0;
        for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < bs && nc >= 0 && nc < bs && this.board[nr][nc] === player) {
            connections++;
          }
        }
        score += connections * 4;
        // Penalize isolated stones early
        if (this.moveHistory.length < 10 && connections === 0) score -= 15;

        // Distance-weighted influence from all stones on board
        let friendlyInfluence = 0, enemyInfluence = 0;
        for (let rr = 0; rr < bs; rr++) {
          for (let cc = 0; cc < bs; cc++) {
            if (this.board[rr][cc] === 0) continue;
            const dist = Math.abs(r - rr) + Math.abs(c - cc);
            if (dist === 0) continue;
            const influence = 1.0 / dist;
            if (this.board[rr][cc] === player) friendlyInfluence += influence;
            else enemyInfluence += influence;
          }
        }
        score += (friendlyInfluence - enemyInfluence) * 3;

        // 2-step lookahead: check if placing here leaves a group capturable
        const sim2 = this.board.map(row => [...row]);
        sim2[r][c] = player;
        for (const [dr2, dc2] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]) {
          const nr2 = r + dr2, nc2 = c + dc2;
          if (nr2 >= 0 && nr2 < bs && nc2 >= 0 && nc2 < bs && sim2[nr2][nc2] === 0) {
            sim2[nr2][nc2] = this.humanColor;
            for (const [dr3, dc3] of [[-1,0],[1,0],[0,-1],[0,1]]) {
              const nr3 = nr2 + dr3, nc3 = nc2 + dc3;
              if (nr3 >= 0 && nr3 < bs && nc3 >= 0 && nc3 < bs &&
                  sim2[nr3][nc3] === player &&
                  !this._groupHasLiberty(sim2, nr3, nc3, player)) {
                score -= this._countGroup(sim2, nr3, nc3, player) * 15;
              }
            }
            sim2[nr2][nc2] = 0;
          }
        }
      }

      // Add slight randomness (reduced for higher difficulty)
      score += Math.random() * (this.difficulty >= 2 ? 0.05 : 0.5);

      if (score > bestScore) {
        bestScore = score;
        bestMove = {r, c};
      }
    }

    // 全部候选都被过滤（全是劫点或自杀点）时返回 null，让 AI 停着 ——
    // 原实现返回未校验的 positions[0]，可能正好是劫点或越界点
    return bestMove ? { row: bestMove.r, col: bestMove.c } : null;
  }

  _countLiberties(b, r, c, player) {
    const visited = new Set();
    const liberties = new Set();   // 按气点去重：一口气可能同时邻接块内多颗子
    const stack = [{r, c}];
    while (stack.length > 0) {
      const {r: cr, c: cc} = stack.pop();
      const key = cr * this.boardSize + cc;
      if (visited.has(key)) continue;
      visited.add(key);
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cr + dr, nc = cc + dc;
        if (nr < 0 || nr >= this.boardSize || nc < 0 || nc >= this.boardSize) continue;
        if (b[nr][nc] === 0) liberties.add(nr * this.boardSize + nc);
        else if (b[nr][nc] === player && !visited.has(nr * this.boardSize + nc)) {
          stack.push({r: nr, c: nc});
        }
      }
    }
    return liberties.size;
  }

  _countGroup(b, r, c, player) {
    const visited = new Set();
    const stack = [{r, c}];
    let count = 0;
    while (stack.length > 0) {
      const {r: cr, c: cc} = stack.pop();
      const key = cr * this.boardSize + cc;
      if (visited.has(key)) continue;
      visited.add(key);
      count++;
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cr + dr, nc = cc + dc;
        if (nr >= 0 && nr < this.boardSize && nc >= 0 && nc < this.boardSize && b[nr][nc] === player) {
          stack.push({r: nr, c: nc});
        }
      }
    }
    return count;
  }

  _scheduleAI() {
    this.aiThinking = true;
    updateUI();

    const token = (this._aiToken = (this._aiToken || 0) + 1);
    setTimeout(() => {
      if (this.gameOver || token !== this._aiToken) return;
      const done = (move) => {
        if (token !== this._aiToken || this.gameOver) return;
        this._applyAIMove(move);
      };
      // 搜索放进 Worker，主线程不阻塞；失败时回退同步搜索
      AIEngine.search('go', {
        board: this.board, boardSize: this.boardSize, koPoint: this.koPoint,
        humanColor: this.humanColor, difficulty: this.difficulty,
        historyLen: this.moveHistory.length,
      })
        .then(done)
        .catch((err) => {
          if (AIEngine.isCancelled(err) || token !== this._aiToken || this.gameOver) return;
          console.warn('[GO] Worker 搜索失败，回退同步搜索：', err && err.message);
          let move;
          try { move = this._getAIMove(); }
          catch (e) {
            // 异常兜底：aiThinking 若不复位，handleClick 会一直 return，棋盘彻底卡死
            console.error('[GO] AI 思考异常，已放弃本步：', e);
            this.aiThinking = false;
            this.currentPlayer = this.humanColor;   // 把回合还给玩家
            updateUI();
            this.render();
            return;
          }
          done(move);
        });
    }, 200 + Math.random() * 200);
  }

  // 把搜索结果落到棋盘上（原 _scheduleAI 的后半段）
  _applyAIMove(move) {
    // 校验 Worker 返回的着法：越界 / 占位 / 劫点 / 自杀一律不落，改为停着。
    // 原实现只校验 row>=0 与自杀，col 越界会静默写数组属性（历史多一步而棋盘不变）。
    const bs = this.boardSize;
    const ok = !!move
      && move.row >= 0 && move.row < bs && move.col >= 0 && move.col < bs
      && this.board[move.row][move.col] === 0
      && !(this.koPoint && this.koPoint.row === move.row && this.koPoint.col === move.col)
      && !this._isSuicide(move.row, move.col, 3 - this.humanColor);
    if (ok) {
      this._placeStone(move.row, move.col);
    } else {
      this.passCount++;
      updateMoveLog(this.currentPlayer === 1 ? '● 停着' : '○ 停着');
      if (this.passCount >= 2) {
        this._endGame();
        updateUI();
      }
    }
    this.currentPlayer = this.humanColor;
    this.aiThinking = false;
    updateUI();
    this.render();
  }

  newGame() {
    clearMoveLog();   // 切难度 / 换棋盘尺寸 / 重赛 / 离开房间都会走到这里，棋谱必须一起清
    this._reviewLive = null;   // 复盘状态必须一并清掉，否则 _reviewLive 还指着旧局面
    this._reviewPly = null;
    const bs = this.boardSize;
    this.board = Array.from({length: bs}, () => Array(bs).fill(0));
    this.currentPlayer = 1; this.moveHistory = []; this.koPoint = null;
    this.passCount = 0; this.gameOver = false; this.gameResult = '';
    this.aiThinking = false; this.lastMove = null;
    this.winnerSide = null;
    this._aiToken = (this._aiToken || 0) + 1;   // 作废任何在途的搜索结果
    AIEngine.cancel();
    this.blackPrisoners = 0; this.whitePrisoners = 0;
    this.multiplayer = false; this.mySide = null; this.opponentSide = null;
    this.statusDotClass = 'white';
    currentRenderFn = () => this.render();
    this._updatePrisonerDisplay();
    this.render();
    updateUI();
  }

  undo() {
    if (this.gameOver || this.aiThinking || this.moveHistory.length < 2) return 0;
    if (this.reviewing) this.exitReview();   // 复盘中悔棋会污染实时棋盘
    for (let i = 0; i < 2; i++) {
      const entry = this.moveHistory.pop();
      // 还原落子前的完整局面：棋盘、被提的子、提子数、劫点、passCount 一起还原
      this.board = entry.boardBefore;
      this.koPoint = entry.koPointBefore;
      this.blackPrisoners = entry.blackPrisonersBefore;
      this.whitePrisoners = entry.whitePrisonersBefore;
      this.passCount = entry.passCountBefore;
    }
    this.lastMove = this._lastMoveOf();
    this.currentPlayer = this.humanColor;
    this._updatePrisonerDisplay();
    updateUI();
    this.render();
    return 2;
  }

  // 最后一手非停着的落子（停着没有落点，不能拿来渲染 lastMove）
  _lastMoveOf() {
    for (let i = this.moveHistory.length - 1; i >= 0; i--) {
      const e = this.moveHistory[i];
      if (!e.pass) return { row: e.row, col: e.col };
    }
    return null;
  }

  applyOpponentMove(data) {
    if (this.gameOver) return;
    if (data.row < 0 || data.row >= this.boardSize || data.col < 0 || data.col >= this.boardSize) return;
    if (this.board[data.row][data.col] !== 0) return;
    if (this.koPoint && this.koPoint.row === data.row && this.koPoint.col === data.col) return;
    const oppNum = this.mySide === 'black' ? 2 : 1;
    if (this._isSuicide(data.row, data.col, oppNum)) return;   // 与 handleClick 的校验保持一致
    this.currentPlayer = oppNum;
    this._placeStone(data.row, data.col);
    // 必须把回合交还己方（与 applyOpponentPass 一致）。
    // 原实现落完子就结束，currentPlayer 停在对手颜色上，
    // handleClick 的 `currentPlayer !== 我方` 永远成立 → 联机围棋对手走第一手后直接死锁。
    this.currentPlayer = this.mySide === 'black' ? 1 : 2;
    this.render();
    updateUI();
  }

  applyOpponentPass() {
    if (this.gameOver) return;
    const oppNum = this.mySide === 'black' ? 2 : 1;
    this.currentPlayer = oppNum;
    this._recordPass();
    if (this.passCount >= 2) {
      this._endGame();
      return;
    }
    this.currentPlayer = this.mySide === 'black' ? 1 : 2;
    updateUI();
    this.render();
  }

  setBoardSize(size) {
    this.boardSize = size;
    this._calcSizes();
    this.newGame();
    updateSidePanel();
  }

  render() {
    const ctx = this.ctx, w = this.boardW, h = this.boardH, bs = this.boardSize;
    const T = themeColors();
    ctx.clearRect(0, 0, w, h);
    // 扁平棋盘：纯色底 + 1px 描边
    ctx.fillStyle = T.boardBg; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = T.boardLine; ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

    const cs = this.cellSize, px = this.padX, py = this.padY;
    const tx = c => px + c * cs, ty = r => py + r * cs;

    // Grid
    ctx.strokeStyle = T.boardLine; ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let i = 0; i < bs; i++) {
      ctx.moveTo(tx(0), ty(i)); ctx.lineTo(tx(bs - 1), ty(i));
      ctx.moveTo(tx(i), ty(0)); ctx.lineTo(tx(i), ty(bs - 1));
    }
    ctx.stroke();

    // Star points
    let stars;
    if (bs === 9) stars = [[2,2],[2,6],[4,4],[6,2],[6,6]];
    else if (bs === 13) stars = [[3,3],[3,6],[3,9],[6,3],[6,6],[6,9],[9,3],[9,6],[9,9]];
    else stars = [[3,3],[3,9],[3,15],[9,3],[9,9],[9,15],[15,3],[15,9],[15,15]];

    for (const [r, c] of stars) {
      ctx.beginPath(); ctx.arc(tx(c), ty(r), cs * 0.1, 0, Math.PI * 2);
      ctx.fillStyle = T.boardLine; ctx.fill();
    }

    // Ko point
    if (this.koPoint) {
      ctx.beginPath(); ctx.arc(tx(this.koPoint.col), ty(this.koPoint.row), this.stoneR * 0.35, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,100,50,0.7)'; ctx.fill();
    }

    // Last move
    if (this.lastMove) {
      ctx.beginPath(); ctx.arc(tx(this.lastMove.col), ty(this.lastMove.row), this.stoneR + 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,200,80,0.4)'; ctx.fill();
    }

    // Draw stones
    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        if (this.board[r][c] !== 0) this._drawStone(r, c, this.board[r][c]);
      }
    }
  }

// 围棋无「将军」，只在吃子时换音、终局播胜负音
  _soundAfterMove(justPlaced, captures) {
    const r = this.gameResult || '';
    const myNum = this.multiplayer ? (this.mySide === 'black' ? 1 : 2) : this.humanColor;
    const blackWon = r.indexOf('黑胜') >= 0;
    soundForMove({
      gameOver: this.gameOver,
      draw: r.indexOf('平局') >= 0,
      iWon: blackWon ? myNum === 1 : myNum === 2,
      captured: (captures || 0) > 0,
      check: false,
    });
  }

  _drawStone(row, col, player) {
    const ctx = this.ctx, x = this.padX + col * this.cellSize, y = this.padY + row * this.cellSize;
    const r = this.stoneR;
    // 扁平棋子：实心 + 细描边，去掉投影与径向渐变
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = player === 1 ? '#1f1f1f' : '#fbfbf8'; ctx.fill();
    ctx.strokeStyle = player === 1 ? '#000' : 'rgba(0,0,0,.22)';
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
    this.board = (n < this.moveHistory.length && this.moveHistory[n].boardBefore)
      ? this.moveHistory[n].boardBefore
      : this._reviewLive.board;
    this.render();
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
      <div class="section-title">棋盘大小</div>
      <div class="size-group" id="goSizeGroup">
        ${sizeButtonsHTML(this.boardSize)}
      </div>
      <div class="section-title" style="margin-top:12px;">难度 · Difficulty</div>
      <div class="diff-group" id="goDiffGroup">
        ${diffButtonsHTML(this.difficulty)}
      </div></div>`;
  }

  bindPanelEvents() {
    const self = this;
    document.getElementById('goSizeGroup').addEventListener('click', function(e) {
      const btn = e.target.closest('.size-btn');
      if (!btn) return;
      if (self.multiplayer) return;   // 联机中换棋盘尺寸会重开本地棋盘，破坏房间状态
      this.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const sz = parseInt(btn.dataset.size);
      saveBoardSize(sz);
      self.setBoardSize(sz);
    });
    document.getElementById('goDiffGroup').addEventListener('click', function(e) {
      const btn = e.target.closest('.diff-btn');
      if (!btn) return;
      if (self.multiplayer) return;   // 联机中换难度会重开本地棋盘，破坏房间状态
      this.querySelectorAll('.diff-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      self.difficulty = parseInt(btn.dataset.diff);
      saveDifficulty('go', self.difficulty);
      if (self.moveHistory.length > 0) self.newGame();
    });
  }

  getExtraActionsHTML() {
    return `<button class="small-btn" id="btnPass">停着 (Pass)</button>
      <div style="font-size:0.7em;color:var(--text-2);margin-top:4px;" id="goPrisonerInfo">
        提子: 黑${this.blackPrisoners} | 白${this.whitePrisoners}
      </div>`;
  }

  _updatePrisonerDisplay() {
    const el = document.getElementById('goPrisonerInfo');
    if (el) el.innerHTML = `提子: 黑${this.blackPrisoners} | 白${this.whitePrisoners}`;
  }

  getStatusText() {
    if (this.gameOver) return this.gameResult;
    if (this.aiThinking) return '电脑思考中…';
    if (this.multiplayer) {
      const isMyTurn = this.currentPlayer === (this.mySide === 'black' ? 1 : 2);
      const sideName = this.currentPlayer === 1 ? '黑方' : '白方';
      return `${sideName}落子${isMyTurn ? ' (你)' : ' (对手)'}`;
    }
    return this.currentPlayer === 1 ? '黑方落子' : '白方落子 (AI)';
  }
  getHintText() { return `点击交叉点落子 · 黑先 · 两次停着终局 · 白贴6.5目`; }

  // 服务端拒绝走子时回滚本地刚落的那一手（联机是「先落子再发」）
  revertLastMove() {
    if (this.moveHistory.length === 0) return;
    const entry = this.moveHistory.pop();
    this.board = entry.boardBefore;
    this.koPoint = entry.koPointBefore;
    this.blackPrisoners = entry.blackPrisonersBefore;
    this.whitePrisoners = entry.whitePrisonersBefore;
    this.passCount = entry.passCountBefore;
    this.lastMove = this._lastMoveOf();
    this.currentPlayer = entry.player;
    this.gameOver = false;
    this.gameResult = '';
    this.winnerSide = null;
    this._updatePrisonerDisplay();
    updateUI();
    this.render();
  }
  getCapturedHTML() { return ''; }
  // 胜方（'black' / 'white' / null），供再来一局时服务端判定谁先手
  getWinnerSide() { return this.gameOver ? (this.winnerSide || null) : null; }
  // 切走棋种时必须取消在途搜索：否则结果回来会画到新棋种的画布上
  cleanup() {
    this._aiToken = (this._aiToken || 0) + 1;
    AIEngine.cancel();
    this.aiThinking = false;
  }
}

