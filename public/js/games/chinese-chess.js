/* ===============================================================
   js/games/chinese-chess.js
   游戏 · 中国象棋
   自 index.html 第 688-1263 行原样搬移，逻辑未作任何改动。
   =============================================================== */

// ===================================================================
// ═══════════════════════════════════════════════════════
//  CHINESE CHESS (象棋)
// ═══════════════════════════════════════════════════════

const RED = 0, BLACK = 1;
const CC_KING = 0, CC_ADVISOR = 1, CC_ELEPHANT = 2, CC_HORSE = 3, CC_ROOK = 4, CC_CANNON = 5, CC_PAWN = 6;
const PIECE_NAMES_RED = ['帅','仕','相','馬','車','炮','兵'];
const PIECE_NAMES_BLACK = ['将','士','象','馬','車','砲','卒'];
const PIECE_WORDS_RED = ['帅','仕','相','马','车','炮','兵'];
const PIECE_WORDS_BLACK = ['将','士','象','马','车','炮','卒'];
const CC_VALUES = [10000, 200, 200, 400, 900, 450, 100];
const CC_PAWN_CROSSED = 200;

// 四档难度的时间预算与搜索上限。
// 困难档不启用置换表与 killer / history 启发，大师档全开 —— 两档差的不只是时间。
const CC_HARD_BUDGET_MS = 1500;
const CC_MASTER_BUDGET_MS = 3000;
const CC_HARD_MAX_DEPTH = 4;
const CC_MASTER_MAX_DEPTH = 12;
const CC_MAX_PLY = 64;
const CC_TT_SIZE = 1 << 18;

// Zobrist 键：7 种棋子 × 2 方 × 90 格，外加 1 个「轮到谁走」
const CC_ZOBRIST = AISearch.makeKeys(14 * 90 + 1);
const CC_Z_SIDE = 14 * 90;

const ROOK_BONUS = [[14,14,14,14,14,14,14,14,14],[16,20,18,24,24,24,18,20,16],[10,12,14,16,16,16,14,12,10],[8,10,10,12,12,12,10,10,8],[6,8,8,10,10,10,8,8,6],[4,6,6,8,8,8,6,6,4],[2,4,4,6,6,6,4,4,2],[2,4,4,6,6,6,4,4,2],[0,2,2,4,4,4,2,2,0],[-2,0,0,2,2,2,0,0,-2]];
const HORSE_BONUS = [[0,-2,0,0,0,0,0,-2,0],[0,2,4,4,2,4,4,2,0],[2,4,8,6,8,6,8,4,2],[2,6,6,8,10,8,6,6,2],[0,4,8,10,12,10,8,4,0],[0,4,6,10,12,10,6,4,0],[-2,2,4,8,8,8,4,2,-2],[0,-2,2,4,4,4,2,-2,0],[0,0,-2,2,2,2,-2,0,0],[-4,0,0,0,0,0,0,0,-4]];
const CANNON_BONUS = [[0,0,2,4,4,4,2,0,0],[0,2,4,4,6,4,4,2,0],[2,4,6,6,8,6,6,4,2],[2,4,6,6,8,6,6,4,2],[0,2,4,6,6,6,4,2,0],[0,2,4,4,6,4,4,2,0],[-2,0,2,2,4,2,2,0,-2],[0,0,0,2,2,2,0,0,0],[0,0,-2,0,2,0,-2,0,0],[0,0,0,-2,0,-2,0,0,0]];
const PAWN_BONUS = [[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,-2,0,4,0,-2,0,0],[2,0,4,0,6,0,4,0,2],[6,10,14,16,20,16,14,10,6],[10,16,22,26,30,26,22,16,10],[14,22,28,34,40,34,28,22,14],[18,28,36,40,46,40,36,28,18],[18,34,44,50,56,50,44,34,18]];

function ccPieceChar(type, side, useWord=false) {
  return side === RED ? (useWord ? PIECE_WORDS_RED : PIECE_NAMES_RED)[type]
                      : (useWord ? PIECE_WORDS_BLACK : PIECE_NAMES_BLACK)[type];
}

class ChineseChessGame {
  constructor(canvas, ctx) {
    this.canvas = canvas; this.ctx = ctx;
    this.statusDotClass = 'red';
  }

  init() {
    this._reviewLive = null;
    this._reviewPly = null;
    this.spectating = false;
    this.board = this._createBoard();
    this.currentTurn = RED;
    this.selectedPiece = null;
    this.validMoves = [];
    this.moveHistory = [];
    this._posKeys = [];
    this.capturedByRed = [];
    this.capturedByBlack = [];
    this.gameOver = false;
    this.gameResult = '';
    this.difficulty = loadDifficulty('chinese-chess', 1);
    this.aiThinking = false;
    this.lastMove = null;
    this.winnerSide = null;
    this.multiplayer = false;
    this.mySide = null;
    this.opponentSide = null;
    this._calcSizes();
    this._trackPosition();   // 初始局面也要入表，否则三次重复 / 长将会晚一手才判
    this.render();
    updateUI();
  }

  _calcSizes() {
    const avail = availableBoardSize(540, 600);
    const COLS = 9, ROWS = 10;
    this.rows = ROWS; this.cols = COLS;
    this.pointerMode = 'select';   // 先点棋子再点目标（也支持拖拽）
    this.cellSize = Math.max(20, Math.floor(Math.min(avail.w / (COLS + 1), avail.h / (ROWS + 1))));
    this.padX = Math.floor(this.cellSize * 0.8);
    this.padY = Math.floor(this.cellSize * 0.8);
    this.pieceR = Math.floor(this.cellSize * 0.42);
    const bw = (COLS - 1) * this.cellSize + this.padX * 2;
    const bh = (ROWS - 1) * this.cellSize + this.padY * 2;
    this.boardW = bw; this.boardH = bh;
    setupCanvas(bw, bh);
    const cs = this.cellSize, px = this.padX, py = this.padY;
    const flip = this.multiplayer && this.mySide === 'black';
    getBoardXY = (r, c) => ({ x: px + (flip ? 8 - c : c) * cs, y: py + (flip ? 9 - r : r) * cs });
  }

  _createBoard() {
    const b = Array.from({length:10},()=>Array(9).fill(null));
    const p = (r,c,t,s) => { b[r][c]={type:t,side:s}; };
    p(0,0,CC_ROOK,BLACK);p(0,1,CC_HORSE,BLACK);p(0,2,CC_ELEPHANT,BLACK);p(0,3,CC_ADVISOR,BLACK);
    p(0,4,CC_KING,BLACK);p(0,5,CC_ADVISOR,BLACK);p(0,6,CC_ELEPHANT,BLACK);p(0,7,CC_HORSE,BLACK);p(0,8,CC_ROOK,BLACK);
    p(2,1,CC_CANNON,BLACK);p(2,7,CC_CANNON,BLACK);
    p(3,0,CC_PAWN,BLACK);p(3,2,CC_PAWN,BLACK);p(3,4,CC_PAWN,BLACK);p(3,6,CC_PAWN,BLACK);p(3,8,CC_PAWN,BLACK);
    p(9,0,CC_ROOK,RED);p(9,1,CC_HORSE,RED);p(9,2,CC_ELEPHANT,RED);p(9,3,CC_ADVISOR,RED);
    p(9,4,CC_KING,RED);p(9,5,CC_ADVISOR,RED);p(9,6,CC_ELEPHANT,RED);p(9,7,CC_HORSE,RED);p(9,8,CC_ROOK,RED);
    p(7,1,CC_CANNON,RED);p(7,7,CC_CANNON,RED);
    p(6,0,CC_PAWN,RED);p(6,2,CC_PAWN,RED);p(6,4,CC_PAWN,RED);p(6,6,CC_PAWN,RED);p(6,8,CC_PAWN,RED);
    return b;
  }

  _cloneBoard(b) { return b.map(r=>r.map(c=>c?{...c}:null)); }
  _findKing(b, side) {
    for(let r=0;r<10;r++)for(let c=0;c<9;c++){const p=b[r][c];if(p&&p.type===CC_KING&&p.side===side)return{row:r,col:c};}
    return null;
  }
  _inPalace(r,c,side) { return side===RED?r>=7&&r<=9&&c>=3&&c<=5:r>=0&&r<=2&&c>=3&&c<=5; }
  _inBounds(r,c) { return r>=0&&r<10&&c>=0&&c<9; }
  _crossedRiver(r,side) { return side===RED?r<=4:r>=5; }

  _getRawMoves(b, row, col) {
    const piece = b[row][col];
    if(!piece)return[];
    const moves=[], side=piece.side, opp=1-side;
    const addMove=(tr,tc)=>{
      if(!this._inBounds(tr,tc))return;
      if(b[tr][tc]&&b[tr][tc].side===side)return;
      moves.push({fromRow:row,fromCol:col,toRow:tr,toCol:tc});
    };
    const slide=(dr,dc)=>{
      for(let i=1;i<10;i++){const tr=row+dr*i,tc=col+dc*i;if(!this._inBounds(tr,tc))break;const t=b[tr][tc];if(t){if(t.side===opp)addMove(tr,tc);break;}addMove(tr,tc);}
    };
    switch(piece.type){
      case CC_KING:
        for(const[d,r]of[[-1,0],[1,0],[0,-1],[0,1]]){const tr=row+d,tc=col+r;if(this._inPalace(tr,tc,side))addMove(tr,tc);}break;
      case CC_ADVISOR:
        for(const[d,r]of[[-1,-1],[-1,1],[1,-1],[1,1]]){const tr=row+d,tc=col+r;if(this._inPalace(tr,tc,side))addMove(tr,tc);}break;
      case CC_ELEPHANT:
        for(const[d,r,e,f]of[[-2,-2,-1,-1],[-2,2,-1,1],[2,-2,1,-1],[2,2,1,1]]){
          const tr=row+d,tc=col+r;if(!this._inBounds(tr,tc))continue;
          if(side===RED?tr<5:tr>4)continue;
          if(b[row+e][col+f])continue;
          addMove(tr,tc);
        }break;
      case CC_HORSE:
        for(const[d,r,e,f]of[[-2,-1,-1,0],[-2,1,-1,0],[2,-1,1,0],[2,1,1,0],[-1,-2,0,-1],[-1,2,0,1],[1,-2,0,-1],[1,2,0,1]]){
          const tr=row+d,tc=col+r;if(!this._inBounds(tr,tc))continue;
          if(b[row+e][col+f])continue;
          addMove(tr,tc);
        }break;
      case CC_ROOK:for(const[d,r]of[[-1,0],[1,0],[0,-1],[0,1]])slide(d,r);break;
      case CC_CANNON:
        for(const[d,r]of[[-1,0],[1,0],[0,-1],[0,1]]){
          let jumped=false;
          for(let i=1;i<10;i++){const tr=row+d*i,tc=col+r*i;if(!this._inBounds(tr,tc))break;const t=b[tr][tc];if(!jumped){if(t){jumped=true;}else addMove(tr,tc);}else{if(t){if(t.side===opp)addMove(tr,tc);break;}}}
        }break;
      case CC_PAWN: {
        const fwd=side===RED?-1:1;addMove(row+fwd,col);
        if(this._crossedRiver(row,side)){addMove(row,col-1);addMove(row,col+1);}
        break;
      }
    }
    return moves;
  }

  _kingsFacing(b) {
    const rk = this._findKing(b, RED), bk = this._findKing(b, BLACK);
    if (!rk || !bk) return false;
    return this._kingsFacingAt(b, rk.row, rk.col, bk.row, bk.col);
  }

  // 同上，但直接给出双方将/帅坐标（搜索里由 _makeSearchMove 增量维护）
  _kingsFacingAt(b, rkr, rkc, bkr, bkc) {
    if (rkc !== bkc) return false;
    for (let r = Math.min(rkr, bkr) + 1; r < Math.max(rkr, bkr); r++) {
      if (b[r][rkc]) return false;
    }
    return true;
  }

  // 从将/帅向外扫描判断是否被将。
  // 原实现是「扫描全部 90 格 → 为每个敌子生成走法 → 看能否吃到将」，
  // 每次 _getLegalMoves 要对每个候选走法调一次，实测 2.066µs/次、
  // 并连带触发 16 次 _getRawMoves。改为外向扫描后计算量与棋盘大小无关。
  _isInCheck(b, side) {
    const kp = this._findKing(b, side);
    if (!kp) return true;
    return this._isInCheckAt(b, kp.row, kp.col, side);
  }

  // 同上，但直接给出将/帅坐标 —— 搜索里王位由 _makeSearchMove 增量维护，
  // 不必每条候选着法都全盘找一遍王（一个节点要查几十次，是原实现最大的开销）
  _isInCheckAt(b, kr, kc, side) {
    const opp = 1 - side;

    // ── 车 / 炮：沿 4 条直线向外 ──
    // 第一个碰到的子若是敌车 → 将军；越过它（炮架）后碰到的第一个子若是敌炮 → 将军
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      let screened = false;
      for (let i = 1; i < 10; i++) {
        const r = kr + dr * i, c = kc + dc * i;
        if (!this._inBounds(r, c)) break;
        const p = b[r][c];
        if (!p) continue;
        if (!screened) {
          if (p.side === opp && p.type === CC_ROOK) return true;
          screened = true;
        } else {
          if (p.side === opp && p.type === CC_CANNON) return true;
          break;
        }
      }
    }

    // ── 马：由 4 个对角反推「马腿」与两个可能的马位 ──
    // 马腿恒为将/帅的斜邻格；腿空时，(2dr,dc) 与 (dr,2dc) 两处若有敌马则将军
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
      const lr = kr + dr, lc = kc + dc;
      if (!this._inBounds(lr, lc) || b[lr][lc]) continue;
      const h1r = kr + 2 * dr, h1c = kc + dc;
      if (this._inBounds(h1r, h1c)) {
        const p = b[h1r][h1c];
        if (p && p.side === opp && p.type === CC_HORSE) return true;
      }
      const h2r = kr + dr, h2c = kc + 2 * dc;
      if (this._inBounds(h2r, h2c)) {
        const p = b[h2r][h2c];
        if (p && p.side === opp && p.type === CC_HORSE) return true;
      }
    }

    // ── 兵 / 卒 ──
    // 正向：敌兵在「将的前一格反向」处即可攻击；过河后还可横向攻击
    const fwd = opp === RED ? -1 : 1;
    const pr = kr - fwd;
    if (this._inBounds(pr, kc)) {
      const p = b[pr][kc];
      if (p && p.side === opp && p.type === CC_PAWN) return true;
    }
    if (this._crossedRiver(kr, opp)) {
      for (const dc of [-1, 1]) {
        const c = kc + dc;
        if (!this._inBounds(kr, c)) continue;
        const p = b[kr][c];
        if (p && p.side === opp && p.type === CC_PAWN) return true;
      }
    }

    // 士/象 走不出己方九宫与半场，将帅照面由 _kingsFacing 单独判定
    return false;
  }

  _getLegalMoves(b, row, col) {
    const piece=b[row][col];if(!piece)return[];
    const raw=this._getRawMoves(b,row,col),legal=[];
    for(const m of raw){
      const sim=this._cloneBoard(b);
      sim[m.toRow][m.toCol]=sim[m.fromRow][m.fromCol];sim[m.fromRow][m.fromCol]=null;
      if(this._isInCheck(sim,piece.side))continue;
      if(this._kingsFacing(sim))continue;
      legal.push(m);
    }
    return legal;
  }

  _allLegalMoves(b, side) {
    const all=[];
    for(let r=0;r<10;r++)for(let c=0;c<9;c++){if(b[r][c]&&b[r][c].side===side){for(const m of this._getLegalMoves(b,r,c))all.push(m);}}
    return all;
  }

  _makeMove(b, m) {
    const nb=this._cloneBoard(b);
    const cap=nb[m.toRow][m.toCol];
    nb[m.toRow][m.toCol]=nb[m.fromRow][m.fromCol];nb[m.fromRow][m.fromCol]=null;
    return {board:nb,captured:cap};
  }

  // 把一手棋在盘面上倒推回去（复盘 / 悔棋共用）：历史里只存着法与吃子，不再整盘克隆
  _undoEntryOnBoard(b, e) {
    const m = e.move;
    const moved = b[m.toRow][m.toCol];
    b[m.fromRow][m.fromCol] = moved;
    b[m.toRow][m.toCol] = e.captured ? { ...e.captured } : null;
  }

  _getMoveNotation(move, board) {
    const piece = board[move.fromRow][move.fromCol];
    if (!piece) return '';
    const side = piece.side;
    const name = ccPieceChar(piece.type, side, true);
    const CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const num = (n) => (side === RED ? CN[n] : String(n));   // 红方用中文数字，黑方用阿拉伯数字
    // 红方纵线从右到左记一到九；黑方从左到右记 1~9
    const fromCol = side === RED ? 9 - move.fromCol : move.fromCol + 1;
    const toCol = side === RED ? 9 - move.toCol : move.toCol + 1;
    const dRow = move.toRow - move.fromRow;
    const dCol = move.toCol - move.fromCol;
    const forward = side === RED ? dRow < 0 : dRow > 0;
    // 原实现一律按「dCol !== 0 就是平」处理，导致：
    //   纵走把目标纵线当成步数（车 9 进 9，应为 车九进四）、
    //   马/象/士的斜走被记成平走（马 7 平 8，应为 马七进八）。
    if (dRow === 0) return `${name}${num(fromCol)}平${num(toCol)}`;               // 横走：平 + 目标纵线
    const dir = forward ? '进' : '退';
    if (dCol === 0) return `${name}${num(fromCol)}${dir}${num(Math.abs(dRow))}`; // 纵走：进/退 + 步数
    return `${name}${num(fromCol)}${dir}${num(toCol)}`;                          // 斜走（马/象/士）：进/退 + 目标纵线
  }

  _evaluate(b, side) {
    let score = 0;
    let guards = 0, oppGuards = 0;
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const p = b[r][c];
        if (!p) continue;
        let v = CC_VALUES[p.type];
        if (p.type === CC_PAWN && this._crossedRiver(r, p.side)) v = CC_PAWN_CROSSED;
        const rowIdx = p.side === BLACK ? r : 9 - r;
        switch (p.type) {
          case CC_ROOK: v += ROOK_BONUS[rowIdx][c]; break;
          case CC_HORSE: v += HORSE_BONUS[rowIdx][c]; break;
          case CC_CANNON: v += CANNON_BONUS[rowIdx][c]; break;
          case CC_PAWN: v += PAWN_BONUS[rowIdx][c]; break;
          case CC_ADVISOR: case CC_ELEPHANT:
            if (p.side === side) guards++; else oppGuards++;
            break;
        }
        score += p.side === side ? v : -v;
      }
    }
    // 缺士象则老将门户大开：士象全丢的一方扣分（满编 4 个，单个折 12 分）
    score += (Math.min(guards, 4) - Math.min(oppGuards, 4)) * 12;
    return score;
  }

  // ── 搜索 ──
  // 搜索全程「原地走子 + 撤销」，不再每个节点整盘克隆：
  // 原实现一个节点克隆 1 次整盘，_allLegalMoves 还要为每条候选着法再克隆一次做合法性判定，
  // 深度 4 时单节点开销是现在的几十倍 —— 这就是 3 秒只能搜到 3~4 层的根本原因。

  // 初始化搜索状态：缓存将/帅坐标 + 重建 Zobrist 键 + 清空启发式表
  _initSearch(b) {
    this._kingR = [0, 0];
    this._kingC = [0, 0];
    this._hasKing = [false, false];
    this._heavy = [0, 0];   // 各方「将 / 兵以外」的子数，空着裁剪用它判断是否值得试
    this._zLo = 0;
    this._zHi = 0;
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const p = b[r][c];
        if (!p) continue;
        const k = (p.type * 2 + p.side) * 90 + r * 9 + c;
        this._zLo ^= CC_ZOBRIST.lo[k];
        this._zHi ^= CC_ZOBRIST.hi[k];
        if (p.type === CC_KING) {
          this._kingR[p.side] = r;
          this._kingC[p.side] = c;
          this._hasKing[p.side] = true;
        } else if (p.type !== CC_PAWN) {
          this._heavy[p.side]++;
        }
      }
    }
    if (!this._killer1) {
      this._killer1 = new Int32Array(CC_MAX_PLY);
      this._killer2 = new Int32Array(CC_MAX_PLY);
      this._hist = new Int32Array(90 * 90);
    }
    this._killer1.fill(-1);
    this._killer2.fill(-1);
    this._hist.fill(0);
    this._nodes = 0;
    this._stop = false;
    this._tt = null;
    this._useNull = false;
  }

  // 走子并同步维护将/帅坐标、子力计数与 Zobrist 键，返回被吃掉的子（撤销时原样传回）
  _makeSearchMove(b, m) {
    const piece = b[m.fromRow][m.fromCol];
    const cap = b[m.toRow][m.toCol];
    const from = m.fromRow * 9 + m.fromCol, to = m.toRow * 9 + m.toCol;
    b[m.toRow][m.toCol] = piece;
    b[m.fromRow][m.fromCol] = null;
    if (piece.type === CC_KING) { this._kingR[piece.side] = m.toRow; this._kingC[piece.side] = m.toCol; }
    else if (piece.type !== CC_PAWN) this._heavy[piece.side]++;
    const pk = (piece.type * 2 + piece.side) * 90;
    this._zLo ^= CC_ZOBRIST.lo[pk + from] ^ CC_ZOBRIST.lo[pk + to];
    this._zHi ^= CC_ZOBRIST.hi[pk + from] ^ CC_ZOBRIST.hi[pk + to];
    if (cap) {
      if (cap.type !== CC_KING && cap.type !== CC_PAWN) this._heavy[cap.side]--;
      const ck = (cap.type * 2 + cap.side) * 90 + to;
      this._zLo ^= CC_ZOBRIST.lo[ck];
      this._zHi ^= CC_ZOBRIST.hi[ck];
    }
    return cap;
  }

  _unmakeSearchMove(b, m, cap) {
    const piece = b[m.toRow][m.toCol];
    const from = m.fromRow * 9 + m.fromCol, to = m.toRow * 9 + m.toCol;
    b[m.fromRow][m.fromCol] = piece;
    b[m.toRow][m.toCol] = cap;
    if (piece.type === CC_KING) { this._kingR[piece.side] = m.fromRow; this._kingC[piece.side] = m.fromCol; }
    else if (piece.type !== CC_PAWN) this._heavy[piece.side]--;
    const pk = (piece.type * 2 + piece.side) * 90;
    this._zLo ^= CC_ZOBRIST.lo[pk + from] ^ CC_ZOBRIST.lo[pk + to];
    this._zHi ^= CC_ZOBRIST.hi[pk + from] ^ CC_ZOBRIST.hi[pk + to];
    if (cap) {
      if (cap.type !== CC_KING && cap.type !== CC_PAWN) this._heavy[cap.side]++;
      const ck = (cap.type * 2 + cap.side) * 90 + to;
      this._zLo ^= CC_ZOBRIST.lo[ck];
      this._zHi ^= CC_ZOBRIST.hi[ck];
    }
  }

  // 生成 side 的全部合法着法
  _searchMoves(b, side) {
    const all = [];
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const p = b[r][c];
        if (!p || p.side !== side) continue;
        const raw = this._getRawMoves(b, r, c);
        for (const m of raw) {
          const cap = this._makeSearchMove(b, m);
          if (!this._inCheckCached(b, side) && !this._kingsFacingCached(b)) all.push(m);
          this._unmakeSearchMove(b, m, cap);
        }
      }
    }
    return all;
  }

  // 只生成吃子着法（静态搜索用）
  _searchCaptures(b, side) {
    const caps = [];
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const p = b[r][c];
        if (!p || p.side !== side) continue;
        const raw = this._getRawMoves(b, r, c);
        for (const m of raw) {
          if (!b[m.toRow][m.toCol]) continue;
          const cap = this._makeSearchMove(b, m);
          if (!this._inCheckCached(b, side) && !this._kingsFacingCached(b)) caps.push(m);
          this._unmakeSearchMove(b, m, cap);
        }
      }
    }
    return caps;
  }

  _moveCode(m) { return (m.fromRow * 9 + m.fromCol) * 90 + (m.toRow * 9 + m.toCol); }

  // 用缓存的将/帅坐标判将。搜索里王不可能被吃掉（吃掉就是将死，上一层已经返回杀棋分），
  // 只有王自己走才变，所以由 _makeSearchMove / _unmakeSearchMove 增量维护即可；
  // 王不在盘面属于退化局面，按「被将军」处理，与 _isInCheck 的约定一致。
  _inCheckCached(b, side) {
    if (!this._hasKing[side]) return true;
    return this._isInCheckAt(b, this._kingR[side], this._kingC[side], side);
  }

  _kingsFacingCached(b) {
    if (!this._hasKing[RED] || !this._hasKing[BLACK]) return false;
    return this._kingsFacingAt(b, this._kingR[RED], this._kingC[RED], this._kingR[BLACK], this._kingC[BLACK]);
  }

  // 着法排序：置换表着法 > 吃子（MVV-LVA）> killer > history。
  // 排序质量直接决定 α-β 剪枝率 —— 只按吃子价值排是原实现搜不深的主因之一。
  _orderSearchMoves(b, moves, ttMove, ply) {
    const k1 = this._killer1[ply], k2 = this._killer2[ply];
    const hist = this._hist;
    for (const m of moves) {
      const code = this._moveCode(m);
      const cap = b[m.toRow][m.toCol];
      let s;
      if (code === ttMove) s = 2000000;
      else if (cap) s = 1000000 + CC_VALUES[cap.type] * 16 - CC_VALUES[b[m.fromRow][m.fromCol].type];
      else if (code === k1) s = 900000;
      else if (code === k2) s = 800000;
      else s = hist[code];
      m._s = s;
    }
    moves.sort((x, y) => y._s - x._s);
  }

  // 负极大值搜索。分数始终从「轮到走的一方」视角计算，side 即轮到走的一方。
  _negamax(b, depth, alpha, beta, side, ply, deadline) {
    if (ply >= CC_MAX_PLY - 1) return this._evaluate(b, side);
    this._nodes++;
    if ((this._nodes & 255) === 0 && Date.now() > deadline) { this._stop = true; return 0; }

    const alpha0 = alpha;
    const tt = this._tt;
    const lo = this._zLo ^ (side === BLACK ? CC_ZOBRIST.lo[CC_Z_SIDE] : 0);
    const hi = this._zHi ^ (side === BLACK ? CC_ZOBRIST.hi[CC_Z_SIDE] : 0);
    let ttMove = -1;
    if (tt && tt.probe(hi, lo)) {
      ttMove = tt.hitMove;
      if (tt.hitDepth >= depth) {
        const s = AISearch.scoreFromTT(tt.hitScore, ply);
        if (tt.hitFlag === AISearch.TT_EXACT) return s;
        if (tt.hitFlag === AISearch.TT_LOWER) { if (s > alpha) alpha = s; }
        else if (s < beta) beta = s;
        if (alpha >= beta) return s;
      }
    }

    if (depth <= 0) return this._quiesce(b, alpha, beta, side, ply, deadline, 4);

    // 空着裁剪：让对手白走一步我方仍然占优，说明这个局面已经足够好，直接剪掉整棵子树。
    // 被将军时不能空着（等于送将）；只剩将 / 兵时容易出现「走哪步都亏」的被动局面，也不试。
    if (this._useNull && depth >= 3 && ply > 0 && this._heavy[side] > 0 && !this._inCheckCached(b, side)) {
      const R = depth >= 6 ? 3 : 2;
      const sc = -this._negamax(b, depth - 1 - R, -beta, -beta + 1, 1 - side, ply + 1, deadline);
      if (this._stop) return 0;
      if (sc >= beta) return sc;
    }

    const moves = this._searchMoves(b, side);
    // 无子可动 = 被将死或困毙，象棋规则下都判负
    if (moves.length === 0) return -(AISearch.MATE - ply);
    this._orderSearchMoves(b, moves, ttMove, ply);

    let best = -Infinity, bestCode = -1;
    for (const m of moves) {
      const code = this._moveCode(m);
      const cap = this._makeSearchMove(b, m);
      const sc = -this._negamax(b, depth - 1, -beta, -alpha, 1 - side, ply + 1, deadline);
      this._unmakeSearchMove(b, m, cap);
      if (this._stop) return 0;
      if (sc > best) { best = sc; bestCode = code; }
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) {
        if (!cap) {
          this._killer2[ply] = this._killer1[ply];
          this._killer1[ply] = code;
          this._hist[code] += depth * depth;
        }
        break;
      }
    }

    if (tt) {
      const flag = best <= alpha0 ? AISearch.TT_UPPER : (best >= beta ? AISearch.TT_LOWER : AISearch.TT_EXACT);
      tt.store(hi, lo, depth, flag, AISearch.scoreToTT(best, ply), bestCode);
    }
    return best;
  }

  // 静态搜索：只展开吃子着法，直到局面「平静」或达到层数上限，消除地平线效应。
  // 被将军时不能「站着不动」，必须把全部着法展开 —— 否则会在地平线上漏掉杀棋与解杀。
  _quiesce(b, alpha, beta, side, ply, deadline, qdepth) {
    this._nodes++;
    if ((this._nodes & 255) === 0 && Date.now() > deadline) { this._stop = true; return 0; }

    const inCheck = this._inCheckCached(b, side);
    let moves;
    if (inCheck && qdepth > 1) {
      moves = this._searchMoves(b, side);
      if (moves.length === 0) return -(AISearch.MATE - ply);
    } else {
      const stand = this._evaluate(b, side);
      if (qdepth <= 0) return stand;
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      moves = this._searchCaptures(b, side);
      if (moves.length === 0) return stand;
    }
    this._orderSearchMoves(b, moves, -1, Math.min(ply, CC_MAX_PLY - 1));

    for (const m of moves) {
      const cap = this._makeSearchMove(b, m);
      const sc = -this._quiesce(b, -beta, -alpha, 1 - side, ply + 1, deadline, qdepth - 1);
      this._unmakeSearchMove(b, m, cap);
      if (this._stop) return 0;
      if (sc >= beta) return sc;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }

  // 迭代加深：只有整层搜完才采纳。超时截断的那一层直接丢弃 ——
  // 被截断的子树返回的是静态评估，等于「白吃子不还手」的乐观值，覆盖上一层会选出坏棋。
  _searchRoot(b, all, maxDepth, budgetMs, useTT) {
    const deadline = Date.now() + budgetMs;
    if (useTT) {
      if (!this._tt) this._tt = new AISearch.TranspositionTable(CC_TT_SIZE);
      this._tt.clear();
      this._useNull = true;
    }

    let bestMove = all[0], prevBest = null;
    for (let depth = 1; depth <= maxDepth; depth++) {
      if (Date.now() > deadline) break;
      this._stop = false;
      const ordered = prevBest ? [prevBest, ...all.filter((m) => m !== prevBest)] : all.slice();
      let curBest = ordered[0], curScore = -Infinity, searched = 0, alpha = -Infinity;
      for (const m of ordered) {
        if (Date.now() > deadline) break;
        const cap = this._makeSearchMove(b, m);
        const sc = -this._negamax(b, depth - 1, -Infinity, -alpha, RED, 1, deadline);
        this._unmakeSearchMove(b, m, cap);
        if (this._stop) break;
        searched++;
        if (sc > curScore) { curScore = sc; curBest = m; }
        if (sc > alpha) alpha = sc;
      }
      if (this._stop || (searched < ordered.length && depth > 1)) break;
      bestMove = curBest;
      prevBest = curBest;
      if (curScore > AISearch.MATE_BOUND) break;   // 已经算到杀棋，再加深没有意义
    }
    return bestMove;
  }

  _getAIMove() {
    const all = this._allLegalMoves(this.board, BLACK);
    if (all.length === 0) return null;

    if (this.difficulty === 0) {
      // 简单：三成完全随机，七成 1 层贪心 + 大噪声 —— 会漏防、会白送子
      if (Math.random() < 0.3) return all[Math.floor(Math.random() * all.length)];
      let bm = all[0], bs = -Infinity;
      for (const m of all) {
        const s = this._cloneBoard(this.board);
        s[m.toRow][m.toCol] = s[m.fromRow][m.fromCol];
        s[m.fromRow][m.fromCol] = null;
        const sc = this._evaluate(s, BLACK) + Math.random() * 150;
        if (sc > bs) { bs = sc; bm = m; }
      }
      return bm;
    }

    const b = this._cloneBoard(this.board);
    this._initSearch(b);

    if (this.difficulty === 1) {
      // 中等：2 层搜索，能看到「吃了会被反吃」；带少量噪声，避免每局走法完全一样
      let bm = all[0], bs = -Infinity;
      for (const m of all) {
        const cap = this._makeSearchMove(b, m);
        const sc = -this._negamax(b, 1, -Infinity, Infinity, RED, 1, Date.now() + 3000) + (Math.random() - 0.5) * 24;
        this._unmakeSearchMove(b, m, cap);
        if (sc > bs) { bs = sc; bm = m; }
      }
      return bm;
    }

    if (this.difficulty === 2) return this._searchRoot(b, all, CC_HARD_MAX_DEPTH, CC_HARD_BUDGET_MS, false);
    return this._searchRoot(b, all, CC_MASTER_MAX_DEPTH, CC_MASTER_BUDGET_MS, true);
  }

  handleClick(mx, my) {
    if (this.gameOver || this.aiThinking) return;
    if (this.multiplayer) {
      const mySideNum = this.mySide === 'red' ? RED : BLACK;
      if (this.currentTurn !== mySideNum) return;
    }
    const hit = pickNearest(mx, my, this.rows, this.cols);
    if (!hit) return;
    const br = hit.row, bc = hit.col;
    if (this.selectedPiece) {
      const match = this.validMoves.find(m => m.toRow === br && m.toCol === bc);
      if (match) { this._executeMove(match); return; }
    }
    const clicked = this.board[br][bc];
    if (clicked && clicked.side === this.currentTurn) {
      this.selectedPiece = { row: br, col: bc };
      this.validMoves = this._getLegalMoves(this.board, br, bc);
      this.render();
      updateUI();
    } else { this.clearSelection(); }
  }

  _executeMove(move) {
    // ★ 模仿五子棋的简单模式：更新棋盘 → 脉冲动画 → 换回合 → 调度AI
    const piece = this.board[move.fromRow][move.fromCol];
    if (!piece) return;
    const notation = this._getMoveNotation(move, this.board);
    const { board: nb, captured } = this._makeMove(this.board, move);
    this.board = nb;
    if (captured) { (this.currentTurn === RED ? this.capturedByRed : this.capturedByBlack).push(captured); }
    this.moveHistory.push({ move, captured, notation });
    this.lastMove = move;
    this.selectedPiece = null;
    this.validMoves = [];
    updateMoveLog(notation);

    // Simple pulse animation at destination (like Gomoku)
    const to = getBoardXY(move.toRow, move.toCol);
    animatePulse(to.x, to.y, 'rgba(255,200,80,0.9)', this.pieceR, 500);

    const prevTurn = this.currentTurn;
    this.currentTurn = 1 - this.currentTurn;
    this._checkGameEnd(prevTurn);
    this._soundAfterMove(captured, prevTurn);
    this.render();
    updateUI();

    if (this.multiplayer) {
      mp.sendMove({ fromRow: move.fromRow, fromCol: move.fromCol, toRow: move.toRow, toCol: move.toCol });
    } else if (!this.gameOver && this.currentTurn === BLACK) {
      this._scheduleAI();
    }
  }

  _scheduleAI() {
    if (this._restoring) return;   // 恢复快照重放历史时不触发 AI
    this.aiThinking = true;
    updateUI();

    const token = (this._aiToken = (this._aiToken || 0) + 1);
    setTimeout(() => {
      if (this.gameOver || token !== this._aiToken) return;
      const done = (move) => {
        if (token !== this._aiToken || this.gameOver) return;   // 已被新局 / 取消接管
        this._applyAIMove(move);
      };
      // 搜索放进 Worker，主线程不阻塞；失败时回退同步搜索
      AIEngine.search('chinese-chess', { board: this.board, difficulty: this.difficulty })
        .then(done)
        .catch((err) => {
          if (AIEngine.isCancelled(err) || token !== this._aiToken || this.gameOver) return;
          console.warn('[CC] Worker 搜索失败，回退同步搜索：', err && err.message);
          let move;
          try { move = this._getAIMove(); }
          catch (e) {
            // 异常兜底：aiThinking 若不复位，handleClick 会一直 return，棋盘彻底卡死
            console.error('[CC] AI 思考异常，已放弃本步：', e);
            this.aiThinking = false;
            this.currentTurn = RED;      // 把回合还给玩家
            updateUI();
            this.render();
            return;
          }
          done(move);
        });
    }, 250 + Math.random() * 150);
  }

  // 把搜索结果落到棋盘上（原 _scheduleAI 的后半段）
  _applyAIMove(move) {
    if (move) {
      // 校验 Worker 返回的着法（token 已防过期结果，这里是防御性兜底）
      const legal = this._allLegalMoves(this.board, BLACK);
      const match = legal.find((m) => m.fromRow === move.fromRow && m.fromCol === move.fromCol
                                     && m.toRow === move.toRow && m.toCol === move.toCol);
      if (!match) {
        console.warn('[CC] AI 返回非法着法，已放弃本步：', move);
        this.aiThinking = false;
        this.currentTurn = RED;
        updateUI();
        this.render();
        return;
      }
      move = match;
    }
    if (!move) {
      this.aiThinking = false;
      const allMoves = this._allLegalMoves(this.board, BLACK);
      if (allMoves.length === 0) {
        this.gameOver = true;
        this.winnerSide = 'red';
        this.gameResult = this._isInCheck(this.board, BLACK) ? '红方获胜！将死！' : '红方获胜！困毙黑方';
      }
      updateUI();
      return;
    }
    const notation = this._getMoveNotation(move, this.board);
    const from = getBoardXY(move.fromRow, move.fromCol);
    const to = getBoardXY(move.toRow, move.toCol);
    animatePulse(from.x, from.y, 'rgba(120,200,255,0.8)', this.pieceR, 400);
    setTimeout(() => animatePulse(to.x, to.y, 'rgba(120,200,255,0.9)', this.pieceR, 500), 400);
    const { board: nb, captured } = this._makeMove(this.board, move);
    this.board = nb;
    if (captured) this.capturedByBlack.push(captured);
    this.moveHistory.push({ move, captured, notation });
    this.lastMove = move;
    this.currentTurn = RED;
    this.aiThinking = false;
    updateMoveLog(notation);
    this._checkGameEnd(BLACK);
    this._soundAfterMove(captured, BLACK);
    this.render();
    updateUI();
  }

  _checkGameEnd(justMoved) {
    // 记录局面指纹，供长将 / 重复局面判定
    this._trackPosition();

    const next = 1 - justMoved;
    const inCheck = this._isInCheck(this.board, next);
    const noMoves = this._allLegalMoves(this.board, next).length === 0;
    if (noMoves) {
      this.gameOver = true;
      this.winnerSide = justMoved === RED ? 'red' : 'black';
      this.gameResult = justMoved === RED ? '红方获胜！将死！' : '黑方获胜！将死！';
      if (!inCheck) this.gameResult = justMoved === RED ? '红方获胜！困毙黑方' : '黑方获胜！困毙红方';
      return;
    }
    // 自然限着：连续 60 回合（120 个半回合）无吃子判和
    if (this._noCapturePlies() >= 120) {
      this.gameOver = true;
      this.gameResult = '和棋！连续 60 回合无吃子（自然限着）';
      return;
    }
    // 长将判负 / 三次重复局面判和
    const rep = this._repetitionResult();
    if (rep) { this.gameOver = true; this.gameResult = rep.text; this.winnerSide = rep.winner; }
  }

  // 距上次吃子过了多少个半回合
  _noCapturePlies() {
    let n = 0;
    for (let i = this.moveHistory.length - 1; i >= 0; i--) {
      if (this.moveHistory[i].captured) break;
      n++;
    }
    return n;
  }

  // 局面指纹：64 位 Zobrist 哈希（lo / hi 两个 32 位整数，与搜索共用键表），
  // 替代原先每步拼 90 格字符串 —— 每条历史只存两个小整数，长局内存不再线性膨胀
  _positionHash() {
    let lo = 0, hi = 0;
    for (let r = 0; r < 10; r++) for (let c = 0; c < 9; c++) {
      const p = this.board[r][c];
      if (!p) continue;
      const k = (p.type * 2 + p.side) * 90 + r * 9 + c;
      lo ^= CC_ZOBRIST.lo[k]; hi ^= CC_ZOBRIST.hi[k];
    }
    if (this.currentTurn === BLACK) { lo ^= CC_ZOBRIST.lo[CC_Z_SIDE]; hi ^= CC_ZOBRIST.hi[CC_Z_SIDE]; }
    return { lo, hi };
  }

  _trackPosition() {
    if (!this._posKeys) this._posKeys = [];
    const h = this._positionHash();
    this._posKeys.push({ lo: h.lo, hi: h.hi, checked: this._isInCheck(this.board, this.currentTurn) });
  }

  // 三次重复局面：若三次都是「轮到走子的一方被将」→ 判长将，长将方负；否则判和
  _repetitionResult() {
    const h = this._posKeys || [];
    if (h.length < 3) return null;
    const last = h[h.length - 1];
    let same = 0, allChecked = true;
    for (const x of h) {
      if (x.lo === last.lo && x.hi === last.hi) { same++; if (!x.checked) allChecked = false; }
    }
    if (same < 3) return null;
    const checker = 1 - this.currentTurn;
    if (allChecked) {
      return checker === RED
        ? { text: '黑方获胜！红方长将判负', winner: 'black' }
        : { text: '红方获胜！黑方长将判负', winner: 'red' };
    }
    return { text: '和棋！三次重复局面', winner: null };
  }

  // 音效：终局播胜负音，否则落子/吃子音，被将时追加提示音
  _soundAfterMove(captured, justMoved) {
    if (this._restoring) return;   // 恢复快照重放历史时不播音效
    const r = this.gameResult || '';
    const mySide = this.multiplayer ? (this.mySide === 'red' ? RED : BLACK) : RED;
    soundForMove({
      gameOver: this.gameOver,
      draw: r.indexOf('和棋') >= 0 || r.indexOf('平局') >= 0,
      iWon: justMoved === mySide,
      captured: !!captured,
      check: !this.gameOver && this._isInCheck(this.board, 1 - justMoved),
    });
  }


  applyOpponentMove(data) {
    if (this.gameOver) return;
    const legalMoves = this._allLegalMoves(this.board, this.currentTurn);
    const match = legalMoves.find(m =>
      m.fromRow === data.fromRow && m.fromCol === data.fromCol &&
      m.toRow === data.toRow && m.toCol === data.toCol
    );
    if (!match) { console.warn('[CC] Invalid opponent move', data); return; }
    const notation = this._getMoveNotation(match, this.board);
    const { board: nb, captured } = this._makeMove(this.board, match);
    this.board = nb;
    if (captured) {
      if (this.currentTurn === RED) this.capturedByRed.push(captured);
      else this.capturedByBlack.push(captured);
    }
    this.moveHistory.push({ move: match, captured, notation });
    this.lastMove = match;
    const to = getBoardXY(match.toRow, match.toCol);
    animatePulse(to.x, to.y, 'rgba(120,200,255,0.9)', this.pieceR, 500);
    this.currentTurn = 1 - this.currentTurn;
    this._checkGameEnd(1 - this.currentTurn);
    this._soundAfterMove(captured, 1 - this.currentTurn);
    updateMoveLog(notation);
    this.render();
    updateUI();
  }

  clearSelection() { this.selectedPiece = null; this.validMoves = []; this.render(); updateUI(); }

  newGame() {
    clearMoveLog();   // 切难度 / 重赛 / 离开房间都会走到这里，棋谱必须一起清
    this._reviewLive = null;   // 复盘状态必须一并清掉，否则 _reviewLive 还指着旧局面
    this._reviewPly = null;
    this.board = this._createBoard();
    this.currentTurn = RED; this.selectedPiece = null; this.validMoves = [];
    this.moveHistory = []; this._posKeys = []; this.capturedByRed = []; this.capturedByBlack = [];
    this.gameOver = false; this.gameResult = ''; this.aiThinking = false; this.lastMove = null;
    this.winnerSide = null;
    this._aiToken = (this._aiToken || 0) + 1;   // 作废任何在途的搜索结果
    AIEngine.cancel();
    this.multiplayer = false; this.mySide = null; this.opponentSide = null;
    this._calcSizes();
    this._trackPosition();   // 初始局面也要入表（见 init）
    currentRenderFn = () => this.render();
    this.render();
    updateUI();
  }

  undo() {
    if (this.gameOver || this.aiThinking) return 0;
    if (this.moveHistory.length === 0) return 0;
    if (this.reviewing) this.exitReview();   // 复盘中悔棋会污染实时棋盘
    const steps = this.currentTurn === RED ? Math.min(2, this.moveHistory.length) : 1;
    for (let i = 0; i < steps; i++) {
      const e = this.moveHistory.pop();
      this._undoEntryOnBoard(this.board, e);
      if (e.captured) { (e.captured.side === RED ? this.capturedByBlack : this.capturedByRed).pop(); }
    }
    // 局面指纹与着法历史一一对应（初始局面占 1 条），必须一起回滚 ——
    // 否则会误判长将 / 三次重复
    if (this._posKeys) this._posKeys.length = Math.min(this._posKeys.length, this.moveHistory.length + 1);
    this.lastMove = this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1].move : null;
    this.currentTurn = this.moveHistory.length % 2 === 0 ? RED : BLACK;
    this.clearSelection();
    updateUI();
    this.render();
    return steps;
  }

  render() {
    const ctx = this.ctx, w = this.boardW, h = this.boardH;
    ctx.clearRect(0, 0, w, h);
    const T = themeColors();
    ctx.fillStyle = T.boardBg; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = T.boardLine; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    const cs = this.cellSize, px = this.padX, py = this.padY;
    const flip = this.multiplayer && this.mySide === 'black';
    const tx = c => px + (flip ? 8 - c : c) * cs;
    const ty = r => py + (flip ? 9 - r : r) * cs;
    ctx.strokeStyle = T.boardLine; ctx.lineWidth = 1; ctx.beginPath();
    for (let r = 0; r < 10; r++) { const y = ty(r); ctx.moveTo(tx(0), y); ctx.lineTo(tx(8), y); }
    for (let c = 0; c < 9; c++) { const x = tx(c); ctx.moveTo(x, ty(0)); ctx.lineTo(x, ty(4)); ctx.moveTo(x, ty(5)); ctx.lineTo(x, ty(9)); }
    ctx.moveTo(tx(0), ty(0)); ctx.lineTo(tx(0), ty(9)); ctx.moveTo(tx(8), ty(0)); ctx.lineTo(tx(8), ty(9));
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tx(3), ty(0)); ctx.lineTo(tx(5), ty(2)); ctx.moveTo(tx(5), ty(0)); ctx.lineTo(tx(3), ty(2));
    ctx.moveTo(tx(3), ty(7)); ctx.lineTo(tx(5), ty(9)); ctx.moveTo(tx(5), ty(7)); ctx.lineTo(tx(3), ty(9));
    ctx.stroke();
    const ry = (ty(4) + ty(5)) / 2;
    // 楚河汉界：原实现给「汉界」加了 scale(-1,1)，导致字被镜像成「界汉」，
    // 这里改为正常绘制。
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = T.boardLine;
    ctx.font = `${cs * 0.46}px "KaiTi","STKaiti","Noto Serif SC",serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('楚  河', tx(2), ry);
    ctx.fillText('汉  界', tx(6), ry);
    ctx.restore();

    if (this.lastMove) {
      ctx.strokeStyle = T.accent; ctx.globalAlpha = .55; ctx.lineWidth = 2;
      for (const [r, c] of [[this.lastMove.fromRow, this.lastMove.fromCol], [this.lastMove.toRow, this.lastMove.toCol]]) {
        ctx.beginPath(); ctx.arc(tx(c), ty(r), this.pieceR + 2, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    if (this.selectedPiece) {
      ctx.beginPath(); ctx.arc(tx(this.selectedPiece.col), ty(this.selectedPiece.row), this.pieceR + 3, 0, Math.PI * 2);
      ctx.strokeStyle = T.accent; ctx.lineWidth = 2; ctx.stroke();
    }
    if (showMoveHints()) for (const m of this.validMoves) {
      const x = tx(m.toCol), y = ty(m.toRow);
      if (this.board[m.toRow][m.toCol]) {
        ctx.beginPath(); ctx.arc(x, y, this.pieceR + 3, 0, Math.PI * 2);
        ctx.strokeStyle = T.pieceRed; ctx.lineWidth = 2; ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(x, y, Math.max(2.5, this.pieceR * 0.17), 0, Math.PI * 2);
        ctx.fillStyle = T.accent; ctx.globalAlpha = .8; ctx.fill(); ctx.globalAlpha = 1;
      }
    }

    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const piece = this.board[r][c];
        if (piece) this._drawPiece(r, c, piece);
      }
    }
  }

  _drawPiece(row, col, piece) {
    const flip = this.multiplayer && this.mySide === 'black';
    const ctx = this.ctx, x = this.padX + (flip ? 8 - col : col) * this.cellSize, y = this.padY + (flip ? 9 - row : row) * this.cellSize;
    const r = this.pieceR, T = themeColors();
    const ring = piece.side === RED ? T.pieceRed : T.pieceBlack;
    // 扁平棋子：实心面 + 单圈描边，去掉原先的径向渐变与投影
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = T.pieceFace; ctx.fill();
    ctx.strokeStyle = ring; ctx.lineWidth = Math.max(1.5, r * 0.11); ctx.stroke();
    ctx.fillStyle = ring;
    ctx.font = `${r * 1.02}px "KaiTi","STKaiti","Noto Serif SC",serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(ccPieceChar(piece.type, piece.side), x, y + r * 0.03);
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

  // 从实时盘面出发，把第 n-1 手到第 k 手逐手倒推回去，得到第 k 手后的局面
  _boardAt(k) {
    const n = this.moveHistory.length;
    if (k >= n) return this._reviewLive.board;
    const b = this._cloneBoard(this._reviewLive.board);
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
    this.winnerSide = this.multiplayer ? this.opponentSide : 'black';   // 单机时电脑执黑
    this.gameResult = this.multiplayer ? '你认输了' : '你认输了 · 电脑获胜';
    this.statusDotClass = 'none';
    Sound.lose();
    if (this.multiplayer) mp.sendResign();
    this.render();
    updateUI();
  }

  getPanelHTML() {
    return `<div><div class="section-title">难度 · Difficulty</div>
      <div class="diff-group" id="ccDiffGroup">
        ${diffButtonsHTML(this.difficulty)}
      </div></div>`;
  }

  bindPanelEvents() {
    const self = this;
    document.getElementById('ccDiffGroup').addEventListener('click', async function(e) {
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
      saveDifficulty('chinese-chess', next);
      if (self.moveHistory.length > 0) self.newGame();
    });
  }

  getCapturedHTML() {
    const sortP = p => [...p].sort((a,b)=>CC_VALUES[b.type]-CC_VALUES[a.type]);
    const sum = (arr) => arr.reduce((s, p) => s + (p.type === CC_KING ? 0 : CC_VALUES[p.type]), 0);
    const diff = sum(this.capturedByRed) - sum(this.capturedByBlack);
    const diffText = diff === 0 ? '均势' : (diff > 0 ? `红方 +${diff}` : `黑方 +${-diff}`);
    return `<div class="captured-group"><div class="captured-label"><span class="dot red-dot"></span> 红方吃子</div>
      <div class="captured-pieces">${sortP(this.capturedByRed).map(p=>`<span class="captured-piece black-piece">${ccPieceChar(p.type,p.side)}</span>`).join('')||'<span class="empty-hint">暂无</span>'}</div></div>
      <div class="captured-group"><div class="captured-label"><span class="dot black-dot"></span> 黑方吃子</div>
      <div class="captured-pieces">${sortP(this.capturedByBlack).map(p=>`<span class="captured-piece red-piece">${ccPieceChar(p.type,p.side)}</span>`).join('')||'<span class="empty-hint">暂无</span>'}</div></div>
      <div class="material-diff" aria-live="polite">子力差：${diffText}</div>`;
  }

  getStatusText() {
    if (this.gameOver) return this.gameResult;
    if (this.aiThinking) return '电脑思考中…';
    if (this.selectedPiece) return '请点击目标位置走棋';
    if (this.spectating) return this.currentTurn === RED ? '红方走棋' : '黑方走棋';
    if (this.multiplayer) {
      const mySideNum = this.mySide === 'red' ? RED : BLACK;
      const isMyTurn = this.currentTurn === mySideNum;
      return this.currentTurn === RED ? `红方走棋${isMyTurn ? ' (你)' : ' (对手)'}` : `黑方走棋${isMyTurn ? ' (你)' : ' (对手)'}`;
    }
    return this.currentTurn === RED ? '红方走棋' : '黑方走棋';
  }
  getHintText() { return '点击己方棋子选中 · 点击目标位置走棋 · Esc取消'; }

  // 服务端拒绝走子时回滚本地刚落的那一手（联机是「先落子再发」）——
  // 不回滚的话棋盘永久多一手，下一次 hash-check 必然判不一致终止对局。
  revertLastMove() {
    if (this.moveHistory.length === 0) return;
    const e = this.moveHistory.pop();
    this._undoEntryOnBoard(this.board, e);
    if (e.captured) { (e.captured.side === RED ? this.capturedByBlack : this.capturedByRed).pop(); }
    if (this._posKeys) this._posKeys.length = Math.min(this._posKeys.length, this.moveHistory.length + 1);
    this.lastMove = this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1].move : null;
    this.currentTurn = this.moveHistory.length % 2 === 0 ? RED : BLACK;
    this.selectedPiece = null;
    this.validMoves = [];
    updateUI();
    this.render();
  }
  // 胜方（'red' / 'black' / null），供再来一局时服务端判定谁先手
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
if (typeof registerGame === 'function') registerGame('chinese-chess', ChineseChessGame);
if (typeof registerWorkerGame === 'function') registerWorkerGame('chinese-chess', ChineseChessGame);

