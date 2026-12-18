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
    this._reviewLive = null;
    this._reviewPly = null;
    this.spectating = false;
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
    this.rows = bs; this.cols = bs;
    this.pointerMode = 'place';    // 直接落子（拖拽松手即落）
    this.cellSize = Math.max(16, Math.floor(Math.min(avail.w / (bs + 0.5), avail.h / (bs + 0.5))));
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
    const hit = pickNearest(mx, my, this.rows, this.cols);
    if (!hit || this.board[hit.row][hit.col] !== 0) return;
    const br = hit.row, bc = hit.col;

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
    // 记录落子前的最少状态（悔棋还原用），不再整盘克隆：
    // 被提的子逐颗记进 captured，棋盘倒推即可还原
    const koBefore = this.koPoint ? { ...this.koPoint } : null;
    const blackBefore = this.blackPrisoners;
    const whiteBefore = this.whitePrisoners;
    const passBefore = this.passCount;
    const sim = this.board.map(row => [...row]);
    sim[r][c] = this.currentPlayer;
    const opp = 3 - this.currentPlayer;
    let captures = 0;
    const captured = [];

    // Remove captured opponent groups
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < this.boardSize && nc >= 0 && nc < this.boardSize) {
        if (sim[nr][nc] === opp && !this._groupHasLiberty(sim, nr, nc, opp)) {
          captures += this._removeGroup(sim, nr, nc, opp, captured);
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
    // 历史只存着法、被提子列表与落子前的计数状态：悔棋逐颗还原被提的子，
    // 不再整盘克隆（原实现每手存 19×19 整盘数组）
    this.moveHistory.push({
      row: r, col: c, player: this.currentPlayer, captured,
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

  _removeGroup(b, r, c, player, out) {
    const visited = new Set();
    const stack = [{r, c}];
    let count = 0;
    while (stack.length > 0) {
      const {r: cr, c: cc} = stack.pop();
      const key = cr * this.boardSize + cc;
      if (visited.has(key)) continue;
      visited.add(key);
      b[cr][cc] = 0;
      if (out) out.push({ row: cr, col: cc, player });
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
  // 收集离已有棋子 range 格以内的空点
  _collectCandidates(bs, range) {
    const seen = new Set();
    const positions = [];
    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        if (this.board[r][c] === 0) continue;
        for (let dr = -range; dr <= range; dr++) {
          for (let dc = -range; dc <= range; dc++) {
            const nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= bs || nc < 0 || nc >= bs || this.board[nr][nc] !== 0) continue;
            const key = nr * bs + nc;
            if (seen.has(key)) continue;
            seen.add(key);
            positions.push({ r: nr, c: nc });
          }
        }
      }
    }
    return positions;
  }

  // 在棋盘副本上落子并提掉无气的对方块；自杀或劫点返回 null
  _goApply(b, r, c, player, ko) {
    if (b[r][c] !== 0) return null;
    if (ko && ko.row === r && ko.col === c) return null;
    const bs = this.boardSize;
    const nb = b.map((row) => row.slice());
    nb[r][c] = player;
    const opp = 3 - player;
    let captured = 0;
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
      if (nb[nr][nc] === opp && !this._groupHasLiberty(nb, nr, nc, opp)) {
        captured += this._removeGroup(nb, nr, nc, opp);
      }
    }
    // 提了子就不算自杀（提掉的子空出来的就是气）
    if (captured === 0 && !this._groupHasLiberty(nb, r, c, player)) return null;
    return nb;
  }

  // 统计双方各块的气数分布：只剩 1 气的块基本是死子，2 气的块正在被攻。
  // 返回 [我方 1 气子数, 我方 2 气子数, 对方 1 气子数, 对方 2 气子数]
  _groupLibertyStats(b, player) {
    const bs = this.boardSize;
    const opp = 3 - player;
    if (!this._seen || this._seen.length !== bs * bs) this._seen = new Uint8Array(bs * bs);
    const seen = this._seen;
    seen.fill(0);
    let my1 = 0, my2 = 0, opp1 = 0, opp2 = 0;
    const libs = new Set();
    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        const v = b[r][c];
        if (v === 0 || seen[r * bs + c]) continue;
        const stack = [r * bs + c];
        seen[r * bs + c] = 1;
        let size = 0;
        libs.clear();
        while (stack.length > 0) {
          const sq = stack.pop();
          const cr = (sq / bs) | 0, cc = sq % bs;
          size++;
          for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
            const nr = cr + dr, nc = cc + dc;
            if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
            const nv = b[nr][nc];
            if (nv === 0) libs.add(nr * bs + nc);
            else if (nv === v && !seen[nr * bs + nc]) { seen[nr * bs + nc] = 1; stack.push(nr * bs + nc); }
          }
        }
        if (v === player) {
          if (libs.size <= 1) my1 += size; else if (libs.size === 2) my2 += size;
        } else if (v === opp) {
          if (libs.size <= 1) opp1 += size; else if (libs.size === 2) opp2 += size;
        }
      }
    }
    return [my1, my2, opp1, opp2];
  }

  // 局面评估（从 player 视角）：势力归属 + 子力差 + 被打吃惩罚。
  // 势力用「2 格内按距离衰减」近似 —— 半径太大时一颗中腹子能"占领"几十个点，
  // 会把提子、救子这类战术价值完全淹没，所以这里刻意收窄。
  _evalGo(b, player) {
    const bs = this.boardSize;
    const opp = 3 - player;
    let myStones = 0, oppStones = 0, myTerritory = 0, oppTerritory = 0;
    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        const v = b[r][c];
        if (v === player) { myStones++; continue; }
        if (v === opp) { oppStones++; continue; }
        let m = 0, o = 0;
        const r0 = Math.max(0, r - 2), r1 = Math.min(bs - 1, r + 2);
        const c0 = Math.max(0, c - 2), c1 = Math.min(bs - 1, c + 2);
        for (let rr = r0; rr <= r1; rr++) {
          for (let cc = c0; cc <= c1; cc++) {
            const s = b[rr][cc];
            if (s === 0) continue;
            const d = Math.abs(r - rr) + Math.abs(c - cc);
            if (d === 0) continue;
            if (s === player) m += 1 / d; else o += 1 / d;
          }
        }
        if (m > o + 0.05) myTerritory++;
        else if (o > m + 0.05) oppTerritory++;
      }
    }
    const [my1, my2, opp1, opp2] = this._groupLibertyStats(b, player);
    return (myTerritory - oppTerritory) * 6
      + (myStones - oppStones) * 15
      - my1 * 30 - my2 * 10
      + opp1 * 30 + opp2 * 10;
  }

  // 排序用的廉价打分：只看八邻 + 中心偏好，不克隆棋盘（搜索每个节点都要调）
  _cheapScore(b, r, c, player) {
    const bs = this.boardSize;
    const opp = 3 - player;
    let s = 0;
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
      const v = b[nr][nc];
      if (v === player) s += 10; else if (v === opp) s -= 5; else s += 2;
    }
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
      const v = b[nr][nc];
      if (v === player) s += 5; else if (v === opp) s -= 3;
    }
    const mid = (bs - 1) / 2;
    return s + (bs - Math.abs(r - mid) - Math.abs(c - mid)) * 0.5;
  }

  // 战术着法：能提掉对方 1 气块的点、能救回自己 1 气块的点。
  // 只靠廉价分排序会把这些关键点挤出候选集，导致搜索看不见「对方下一步就把棋救活」。
  _tacticalMoves(b, player) {
    const bs = this.boardSize;
    const opp = 3 - player;
    if (!this._seen2 || this._seen2.length !== bs * bs) this._seen2 = new Uint8Array(bs * bs);
    const seen = this._seen2;
    seen.fill(0);
    const out = [];
    const libs = new Set();
    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        const v = b[r][c];
        if (v === 0 || seen[r * bs + c]) continue;
        const stack = [r * bs + c];
        seen[r * bs + c] = 1;
        let size = 0;
        libs.clear();
        while (stack.length > 0) {
          const sq = stack.pop();
          const cr = (sq / bs) | 0, cc = sq % bs;
          size++;
          for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
            const nr = cr + dr, nc = cc + dc;
            if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
            const nv = b[nr][nc];
            if (nv === 0) libs.add(nr * bs + nc);
            else if (nv === v && !seen[nr * bs + nc]) { seen[nr * bs + nc] = 1; stack.push(nr * bs + nc); }
          }
        }
        if (libs.size === 1) {
          const sq = libs.values().next().value;
          // 提子比救子更优先（提掉就是净收益），块越大越优先
          out.push({ r: (sq / bs) | 0, c: sq % bs, s: v === opp ? 1000 + size * 50 : 800 + size * 40 });
        }
      }
    }
    return out;
  }

  // 搜索用的候选着法：战术着法 + 离棋子 2 格以内的点，按分取前 K 个
  _goTopMoves(b, player, K) {
    const bs = this.boardSize;
    const map = new Map();
    for (const m of this._tacticalMoves(b, player)) map.set(m.r * bs + m.c, m);
    for (let r = 0; r < bs; r++) {
      for (let c = 0; c < bs; c++) {
        if (b[r][c] !== 0) continue;
        const key = r * bs + c;
        if (map.has(key)) continue;
        let near = false;
        for (let dr = -2; dr <= 2 && !near; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
            if (b[nr][nc] !== 0) { near = true; break; }
          }
        }
        if (!near) continue;
        map.set(key, { r, c, s: this._cheapScore(b, r, c, player) });
      }
    }
    const scored = [...map.values()];
    scored.sort((x, y) => y.s - x.s);
    return scored.slice(0, K);
  }

  // 极小极大前瞻。分数始终从「轮到走的一方」视角计算。
  _goSearch(b, depth, alpha, beta, player, deadline, counter) {
    counter.n++;
    if (depth <= 0 || Date.now() > deadline) return this._evalGo(b, player);
    const cands = this._goTopMoves(b, player, 8);
    let best = -Infinity;
    for (const m of cands) {
      if (Date.now() > deadline) break;
      const nb = this._goApply(b, m.r, m.c, player, null);
      if (!nb) continue;
      const sc = -this._goSearch(nb, depth - 1, -beta, -alpha, 3 - player, deadline, counter);
      if (sc > best) best = sc;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best === -Infinity ? this._evalGo(b, player) : best;
  }

  _getAIMove() {
    const player = 3 - this.humanColor;
    const bs = this.boardSize;
    const diff = this.difficulty;

    // 简单档只看紧邻的一圈，中等及以上看两圈
    const positions = this._collectCandidates(bs, diff === 0 ? 1 : 2);
    if (positions.length === 0) {
      const center = Math.floor(bs / 2);
      return { row: center, col: center };
    }

    // 过滤劫点与自杀点，并按静态启发打分
    const scored = [];
    for (const { r, c } of positions) {
      if (this.koPoint && this.koPoint.row === r && this.koPoint.col === c) continue;
      if (this._isSuicide(r, c, player)) continue;
      scored.push({ r, c, s: this._staticScore(r, c, player) });
    }
    // 全部候选都被过滤（全是劫点或自杀点）时返回 null，让 AI 停着 ——
    // 原实现返回未校验的 positions[0]，可能正好是劫点或越界点
    if (scored.length === 0) return null;
    scored.sort((a, b) => b.s - a.s);

    if (diff === 0) {
      // 简单：从前 40% 里随机挑。原先简单与中等只差候选范围和噪声，
      // 实际防守能力几乎一样 —— 这里直接让它经常走出次优手。
      const topN = Math.max(2, Math.floor(scored.length * 0.4));
      const pick = scored[Math.floor(Math.random() * topN)];
      return { row: pick.r, col: pick.c };
    }
    if (diff === 1) return { row: scored[0].r, col: scored[0].c };

    // 困难 / 大师：静态分挑出前 K 个，再做极小极大前瞻。
    // 围棋分支极大，必须先靠静态分收窄，否则 3 秒只够看一层。
    // 迭代加深：每层搜完才采纳，超时截断的那层直接丢弃。
    const maxDepth = diff === 2 ? 1 : 4;
    const budgetMs = diff === 2 ? 1200 : 3000;
    const K = 10;
    const limit = Math.min(K, scored.length);
    const deadline = Date.now() + budgetMs;
    const counter = { n: 0 };
    let best = scored[0];
    for (let depth = 1; depth <= maxDepth; depth++) {
      if (Date.now() > deadline) break;
      let curBest = null, curScore = -Infinity, searched = 0;
      for (let i = 0; i < limit; i++) {
        if (Date.now() > deadline) break;
        const m = scored[i];
        const nb = this._goApply(this.board, m.r, m.c, player, this.koPoint);
        if (!nb) continue;
        const sc = -this._goSearch(nb, depth, -Infinity, Infinity, 3 - player, deadline, counter);
        searched++;
        if (sc > curScore) { curScore = sc; curBest = m; }
      }
      if (searched < limit || !curBest) break;
      best = curBest;
    }
    return { row: best.r, col: best.c };
  }

  // 单点静态启发：落子本身的收益（提子 / 气 / 连接 / 势力）。
  // 简单档只算最基础的几项，中等起逐步叠加。
  _staticScore(r, c, player) {
    const bs = this.boardSize;
    const opp = 3 - player;
    const diff = this.difficulty;
    let score = 0;

    // 基础势力：四邻
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
      const v = this.board[nr][nc];
      if (v === player) score += 10;
      else if (v === opp) score -= 5;
      else score += 2;
    }

    // 中心偏好
    const cx = Math.floor(bs / 2), cy = Math.floor(bs / 2);
    score += (bs - Math.abs(r - cx) - Math.abs(c - cy)) * 0.5;

    // 提子收益 —— 各个难度都算，但简单档的噪声比它大，所以只是「有时能提」
    const sim = this.board.map((row) => [...row]);
    sim[r][c] = player;
    let captures = 0;
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
      if (sim[nr][nc] === opp && !this._groupHasLiberty(sim, nr, nc, opp)) {
        captures += this._countGroup(sim, nr, nc, opp);
      }
    }
    score += captures * 20;

    if (diff >= 1) {
      // 落子后自己这块的气
      score += this._countLiberties(sim, r, c, player) * 3;
    }

    if (diff >= 2) {
      // 对角影响
      for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
        const v = this.board[nr][nc];
        if (v === player) score += 5;
        else if (v === opp) score -= 3;
      }
    }

    if (diff >= 3) {
      let connections = 0;
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nr >= bs || nc < 0 || nc >= bs) continue;
        if (this.board[nr][nc] === player) connections++;
      }
      score += connections * 4;
      // 开局阶段孤子要扣分
      if (this.moveHistory.length < 10 && connections === 0) score -= 15;

      // 2 步前瞻：落子后这块会不会被对方立刻提掉
      const sim2 = this.board.map((row) => [...row]);
      sim2[r][c] = player;
      for (const [dr2, dc2] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]) {
        const nr2 = r + dr2, nc2 = c + dc2;
        if (nr2 < 0 || nr2 >= bs || nc2 < 0 || nc2 >= bs) continue;
        if (sim2[nr2][nc2] !== 0) continue;
        sim2[nr2][nc2] = opp;
        for (const [dr3, dc3] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          const nr3 = nr2 + dr3, nc3 = nc2 + dc3;
          if (nr3 < 0 || nr3 >= bs || nc3 < 0 || nc3 >= bs) continue;
          if (sim2[nr3][nc3] === player && !this._groupHasLiberty(sim2, nr3, nc3, player)) {
            score -= this._countGroup(sim2, nr3, nc3, player) * 15;
          }
        }
        sim2[nr2][nc2] = 0;
      }
    }

    // 简单档噪声最大（比单子提子收益还大），大师档几乎确定性
    score += Math.random() * (diff === 0 ? 60 : diff === 1 ? 6 : 0.05);
    return score;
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
    if (this._restoring) return;   // 恢复快照重放历史时不触发 AI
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

  // 把一手棋在盘面上倒推回去（复盘 / 悔棋共用）
  _undoEntryOnBoard(b, e) {
    if (e.pass) return;
    b[e.row][e.col] = 0;
    if (e.captured) for (const s of e.captured) b[s.row][s.col] = s.player;
  }

  undo() {
    if (this.gameOver || this.aiThinking || this.moveHistory.length < 2) return 0;
    if (this.reviewing) this.exitReview();   // 复盘中悔棋会污染实时棋盘
    for (let i = 0; i < 2; i++) {
      const entry = this.moveHistory.pop();
      // 还原落子前的状态：倒推棋盘并恢复被提的子、提子数、劫点、passCount
      this._undoEntryOnBoard(this.board, entry);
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

  applyOpponentMove(data, side) {
    if (this.gameOver) return;
    if (data.row < 0 || data.row >= this.boardSize || data.col < 0 || data.col >= this.boardSize) return;
    if (this.board[data.row][data.col] !== 0) return;
    if (this.koPoint && this.koPoint.row === data.row && this.koPoint.col === data.col) return;
    // 观战 / 服务端下发带 side 时按真实落子方落子；否则按「我方对面」推算
    const myNum = this.mySide === 'black' ? 1 : 2;
    const mover = side ? (side === 'black' ? 1 : 2) : (3 - myNum);
    if (this._isSuicide(data.row, data.col, mover)) return;   // 与 handleClick 的校验保持一致
    this.currentPlayer = mover;
    this._placeStone(data.row, data.col);
    // 必须把回合交还己方（与 applyOpponentPass 一致）。
    // 原实现落完子就结束，currentPlayer 停在对手颜色上，
    // handleClick 的 `currentPlayer !== 我方` 永远成立 → 联机围棋对手走第一手后直接死锁。
    this.currentPlayer = 3 - mover;
    this.render();
    updateUI();
  }

  applyOpponentPass(side) {
    if (this.gameOver) return;
    const myNum = this.mySide === 'black' ? 1 : 2;
    const mover = side ? (side === 'black' ? 1 : 2) : (3 - myNum);
    this.currentPlayer = mover;
    this._recordPass();
    if (this.passCount >= 2) {
      this._endGame();
      return;
    }
    this.currentPlayer = 3 - mover;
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
      ctx.fillStyle = T.hlMarkStrong; ctx.fill();
    }

    // Last move
    if (this.lastMove) {
      ctx.beginPath(); ctx.arc(tx(this.lastMove.col), ty(this.lastMove.row), this.stoneR + 3, 0, Math.PI * 2);
      ctx.fillStyle = T.hlLast; ctx.fill();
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
    if (this._restoring) return;   // 恢复快照重放历史时不播音效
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

  // 从实时盘面出发，把第 n-1 手到第 k 手逐手倒推回去（含提子还原），得到第 k 手后的局面
  _boardAt(k) {
    const n = this.moveHistory.length;
    if (k >= n) return this._reviewLive.board;
    const b = this._reviewLive.board.map((row) => row.slice());
    for (let i = n - 1; i >= k; i--) this._undoEntryOnBoard(b, this.moveHistory[i]);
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
    document.getElementById('goSizeGroup').addEventListener('click', async function(e) {
      const btn = e.target.closest('.size-btn');
      if (!btn) return;
      if (self.multiplayer) return;   // 联机中换棋盘尺寸会重开本地棋盘，破坏房间状态
      const sz = parseInt(btn.dataset.size);
      if (sz === self.boardSize) return;   // 点当前已选尺寸不应清空对局
      if (self.moveHistory.length > 0 && !self.gameOver) {
        const ok = await Dialog.confirm('切换棋盘尺寸会重新开始对局，确定吗？', {
          title: '切换棋盘大小', okText: '重新开始', cancelText: '继续对局',
        });
        if (!ok) return;
      }
      this.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      saveBoardSize(sz);
      self.setBoardSize(sz);
    });
    document.getElementById('goDiffGroup').addEventListener('click', async function(e) {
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
      saveDifficulty('go', next);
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
    if (this.spectating) return this.currentPlayer === 1 ? '黑方落子' : '白方落子';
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
    this._undoEntryOnBoard(this.board, entry);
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

// ── 自注册 ──
// 棋种脚本按需加载（见 core/platform.js 的 loadGameScript），加载完自己登记进注册表。
// 主线程用 registerGame，Worker 用 registerWorkerGame，两边互不可见，用 typeof 判断。
if (typeof registerGame === 'function') registerGame('go', GoGame);
if (typeof registerWorkerGame === 'function') registerWorkerGame('go', GoGame);

