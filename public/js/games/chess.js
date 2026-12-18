/* ===============================================================
   js/games/chess.js
   游戏 · 国际象棋
   自 index.html 第 1826-2617 行原样搬移，逻辑未作任何改动。
   =============================================================== */

// ===================================================================
//  INTERNATIONAL CHESS (国际象棋)
// ===================================================================

const IC_PAWN = 0, IC_KNIGHT = 1, IC_BISHOP = 2, IC_ROOK = 3, IC_QUEEN = 4, IC_KING = 5;
const IC_WHITE = 0, IC_BLACK = 1;
const IC_CHARS = ['♙♟','♘♞','♗♝','♖♜','♕♛','♔♚'];
const IC_VALUES = [100, 320, 330, 500, 900, 20000];

// 四档难度的时间预算与搜索上限。
// 困难档不启用置换表与 killer / history 启发，大师档全开 —— 两档差的不只是时间。
const IC_HARD_BUDGET_MS = 1500;
const IC_MASTER_BUDGET_MS = 3000;
const IC_HARD_MAX_DEPTH = 4;
const IC_MASTER_MAX_DEPTH = 12;
const IC_MAX_PLY = 64;
const IC_TT_SIZE = 1 << 18;

// Zobrist 键：6 种棋子 × 2 方 × 64 格，外加 4 个易位权、64 个吃过路兵目标格、1 个「轮到谁走」
const IC_Z_PIECE = 0;
const IC_Z_CR = 6 * 2 * 64;          // 768
const IC_Z_EP = IC_Z_CR + 4;         // 772
const IC_Z_SIDE = IC_Z_EP + 64;      // 836
const IC_ZOBRIST = AISearch.makeKeys(IC_Z_SIDE + 1);

// Piece-square tables (White perspective: row 0 = rank 8, row 7 = rank 1)
const IC_KNIGHT_PST = [[-50,-40,-30,-30,-30,-30,-40,-50],[-40,-20,0,0,0,0,-20,-40],[-30,0,10,15,15,10,0,-30],[-30,5,15,20,20,15,5,-30],[-30,0,15,20,20,15,0,-30],[-30,5,10,15,15,10,5,-30],[-40,-20,0,5,5,0,-20,-40],[-50,-40,-30,-30,-30,-30,-40,-50]];
const IC_BISHOP_PST = [[-20,-10,-10,-10,-10,-10,-10,-20],[-10,0,0,0,0,0,0,-10],[-10,0,10,10,10,10,0,-10],[-10,5,5,10,10,5,5,-10],[-10,0,10,10,10,10,0,-10],[-10,10,10,10,10,10,10,-10],[-10,5,0,0,0,0,5,-10],[-20,-10,-10,-10,-10,-10,-10,-20]];
const IC_ROOK_PST = [[0,0,0,0,0,0,0,0],[5,10,10,10,10,10,10,5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[0,0,0,5,5,0,0,0]];
const IC_QUEEN_PST = [[-20,-10,-10,-5,-5,-10,-10,-20],[-10,0,0,0,0,0,0,-10],[-10,0,5,5,5,5,0,-10],[-5,0,5,5,5,5,0,-5],[0,0,5,5,5,5,0,-5],[-10,5,5,5,5,5,0,-10],[-10,0,5,0,0,0,0,-10],[-20,-10,-10,-5,-5,-10,-10,-20]];
const IC_KING_MID_PST = [[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-20,-30,-30,-40,-40,-30,-30,-20],[-10,-20,-20,-20,-20,-20,-20,-10],[20,20,0,0,0,0,20,20],[20,30,10,0,0,10,30,20]];
const IC_PAWN_PST = [[0,0,0,0,0,0,0,0],[50,50,50,50,50,50,50,50],[10,10,20,30,30,20,10,10],[5,5,10,25,25,10,5,5],[0,0,0,20,20,0,0,0],[5,-5,-10,0,0,-10,-5,5],[5,10,10,-20,-20,10,10,5],[0,0,0,0,0,0,0,0]];
// 残局王位置表：王应该往中心走而不是躲在角落（原实现只有中局表，残局会白白放走胜局）
const IC_KING_END_PST = [[-50,-40,-30,-20,-20,-30,-40,-50],[-30,-20,-10,0,0,-10,-20,-30],[-30,-10,20,30,30,20,-10,-30],[-30,-10,30,40,40,30,-10,-30],[-30,-10,30,40,40,30,-10,-30],[-30,-10,20,30,30,20,-10,-30],[-30,-20,-10,0,0,-10,-20,-30],[-50,-40,-30,-20,-20,-30,-40,-50]];

class ChessGame {
  constructor(canvas, ctx) {
    this.canvas = canvas; this.ctx = ctx;
    this.statusDotClass = 'white';
  }

  init() {
    this._reviewLive = null;
    this._reviewPly = null;
    this.spectating = false;
    this.board = this._createBoard();
    this.currentTurn = IC_WHITE;
    this.selectedPiece = null;
    this.validMoves = [];
    this.moveHistory = [];
    this.capturedByWhite = []; // pieces captured BY white (were black)
    this.capturedByBlack = []; // pieces captured BY black (were white)
    this.gameOver = false;
    this.gameResult = '';
    this.difficulty = loadDifficulty('chess', 1);
    this.aiThinking = false;
    this.lastMove = null;
    this.winnerSide = null;
    this.castlingRights = { wK: true, wQ: true, bK: true, bQ: true };
    this.enPassantTarget = null;
    this.promotionPending = null;
    this._posKeys = [];
    this.multiplayer = false;
    this.mySide = null;
    this.opponentSide = null;
    this._calcSizes();
    this._trackPosition();   // 初始局面入表，否则三次重复会晚一手才判
    this.render();
    updateUI();
  }

  _calcSizes() {
    const avail = availableBoardSize(520, 580);
    this.rows = 8; this.cols = 8;
    this.pointerMode = 'select';   // 先点棋子再点目标（也支持拖拽）
    this.cellSize = Math.max(20, Math.floor(Math.min(avail.w / 8.5, avail.h / 8.5)));
    this.padX = Math.floor(this.cellSize * 0.5);
    this.padY = Math.floor(this.cellSize * 0.5);
    this.pieceR = Math.floor(this.cellSize * 0.42);
    const bw = 8 * this.cellSize + this.padX * 2;
    const bh = 8 * this.cellSize + this.padY * 2;
    this.boardW = bw; this.boardH = bh;
    setupCanvas(bw, bh);
    const cs = this.cellSize, px = this.padX, py = this.padY;
    getBoardXY = (r, c) => ({ x: px + c * cs + cs/2, y: py + r * cs + cs/2 });
  }

  _createBoard() {
    const b = Array.from({length:8},()=>Array(8).fill(null));
    const p = (r,c,t,s) => { b[r][c]={type:t,side:s}; };
    // Black pieces (top, rows 0-1)
    p(0,0,IC_ROOK,IC_BLACK);p(0,1,IC_KNIGHT,IC_BLACK);p(0,2,IC_BISHOP,IC_BLACK);p(0,3,IC_QUEEN,IC_BLACK);
    p(0,4,IC_KING,IC_BLACK);p(0,5,IC_BISHOP,IC_BLACK);p(0,6,IC_KNIGHT,IC_BLACK);p(0,7,IC_ROOK,IC_BLACK);
    for(let c=0;c<8;c++)p(1,c,IC_PAWN,IC_BLACK);
    // White pieces (bottom, rows 6-7)
    for(let c=0;c<8;c++)p(6,c,IC_PAWN,IC_WHITE);
    p(7,0,IC_ROOK,IC_WHITE);p(7,1,IC_KNIGHT,IC_WHITE);p(7,2,IC_BISHOP,IC_WHITE);p(7,3,IC_QUEEN,IC_WHITE);
    p(7,4,IC_KING,IC_WHITE);p(7,5,IC_BISHOP,IC_WHITE);p(7,6,IC_KNIGHT,IC_WHITE);p(7,7,IC_ROOK,IC_WHITE);
    return b;
  }

  _cloneBoard(b) { return b.map(r=>r.map(c=>c?{...c}:null)); }
  _inBounds(r,c) { return r>=0&&r<8&&c>=0&&c<8; }

  _getPieceChar(type, side) {
    return IC_CHARS[type][side];
  }

  _getRawMoves(b, row, col, castlingRights, enPassant) {
    const piece=b[row][col];
    if(!piece)return[];
    const moves=[], side=piece.side, opp=1-side;

    const addMove=(tr,tc,extra={})=>{
      if(!this._inBounds(tr,tc))return;
      const t=b[tr][tc];
      if(t&&t.side===side)return;
      moves.push({fromRow:row,fromCol:col,toRow:tr,toCol:tc,...extra});
    };

    const slide=(drs,dcs)=>{
      for(const[dr,dc]of [[drs,dcs],[-drs,-dcs],[drs,-dcs],[-drs,dcs]]){
        for(let i=1;i<8;i++){const tr=row+dr*i,tc=col+dc*i;if(!this._inBounds(tr,tc))break;const t=b[tr][tc];if(t){if(t.side===opp)addMove(tr,tc);break;}addMove(tr,tc);}
      }
    };

    switch(piece.type){
      case IC_KING:
        for(const[dr,dc]of[[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]])addMove(row+dr,col+dc);
        // Castling
        if(castlingRights){
          if(side===IC_WHITE){
            if(castlingRights.wK&&!b[7][5]&&!b[7][6]&&b[7][7]&&b[7][7].type===IC_ROOK&&b[7][7].side===IC_WHITE)addMove(7,6,{castle:'K'});
            if(castlingRights.wQ&&!b[7][3]&&!b[7][2]&&!b[7][1]&&b[7][0]&&b[7][0].type===IC_ROOK&&b[7][0].side===IC_WHITE)addMove(7,2,{castle:'Q'});
          }else{
            if(castlingRights.bK&&!b[0][5]&&!b[0][6]&&b[0][7]&&b[0][7].type===IC_ROOK&&b[0][7].side===IC_BLACK)addMove(0,6,{castle:'K'});
            if(castlingRights.bQ&&!b[0][3]&&!b[0][2]&&!b[0][1]&&b[0][0]&&b[0][0].type===IC_ROOK&&b[0][0].side===IC_BLACK)addMove(0,2,{castle:'Q'});
          }
        }
        break;
      case IC_QUEEN:
        slide(1,1);slide(1,0);slide(0,1);break;
      case IC_ROOK:
        for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){
          for(let i=1;i<8;i++){const tr=row+dr*i,tc=col+dc*i;if(!this._inBounds(tr,tc))break;const t=b[tr][tc];if(t){if(t.side===opp)addMove(tr,tc);break;}addMove(tr,tc);}
        }break;
      case IC_BISHOP:
        for(const[dr,dc]of[[-1,-1],[-1,1],[1,-1],[1,1]]){
          for(let i=1;i<8;i++){const tr=row+dr*i,tc=col+dc*i;if(!this._inBounds(tr,tc))break;const t=b[tr][tc];if(t){if(t.side===opp)addMove(tr,tc);break;}addMove(tr,tc);}
        }break;
      case IC_KNIGHT:
        for(const[dr,dc]of[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]])addMove(row+dr,col+dc);
        break;
      case IC_PAWN: {
        const fwd=side===IC_WHITE?-1:1;
        const startRow=side===IC_WHITE?6:1;
        // 兵若出现在底线（仅搜索中可能出现），不生成前进着法，避免越界读取
        if(row+fwd<0||row+fwd>7)break;
        // Forward
        if(!b[row+fwd][col]){addMove(row+fwd,col,{pawnMove:true});if(row===startRow&&!b[row+fwd*2][col])addMove(row+fwd*2,col);}
        // Captures
        for(const dc of[-1,1]){
          const tc=col+dc;
          if(this._inBounds(row+fwd,tc)){
            if(b[row+fwd][tc]&&b[row+fwd][tc].side===opp)addMove(row+fwd,tc);
            // 吃过路兵必须确认被吃的确实是敌兵 —— 搜索里空着裁剪会保留吃过路兵权，
            // 不校验的话刚走双步兵的一方会生成「吃自己兵」的非法着法
            const epCap=b[row][tc];
            if(enPassant&&enPassant.row===row+fwd&&enPassant.col===tc
               &&epCap&&epCap.side===opp&&epCap.type===IC_PAWN)addMove(row+fwd,tc,{enPassant:true});
          }
        }
        break;
      }
    }
    return moves;
  }

  _findKing(b, side) {
    for(let r=0;r<8;r++)for(let c=0;c<8;c++){const p=b[r][c];if(p&&p.type===IC_KING&&p.side===side)return{row:r,col:c};}
    return null;
  }

  // 从王的位置向外扫描判断是否被将（原实现为全盘扫描 + 为每个敌子生成走法）
  _isInCheck(b, side) {
    const kp = this._findKing(b, side);
    if (!kp) return true;
    return this._isInCheckAt(b, kp.row, kp.col, side);
  }

  // 同上，但直接给出王坐标 —— 搜索里王位由 _makeSearchMove 增量维护，
  // 不必每条候选着法都全盘找一遍王（一个节点要查几十次，是原实现最大的开销）
  _isInCheckAt(b, kr, kc, side) {
    const opp = 1 - side;

    // 车 / 后：4 条直线，取第一个阻挡子
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      for (let i = 1; i < 8; i++) {
        const r = kr + dr * i, c = kc + dc * i;
        if (!this._inBounds(r, c)) break;
        const p = b[r][c];
        if (!p) continue;
        if (p.side === opp && (p.type === IC_ROOK || p.type === IC_QUEEN)) return true;
        break;
      }
    }
    // 象 / 后：4 条斜线
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
      for (let i = 1; i < 8; i++) {
        const r = kr + dr * i, c = kc + dc * i;
        if (!this._inBounds(r, c)) break;
        const p = b[r][c];
        if (!p) continue;
        if (p.side === opp && (p.type === IC_BISHOP || p.type === IC_QUEEN)) return true;
        break;
      }
    }
    // 马：8 个位置，无蹩腿
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
      const r = kr + dr, c = kc + dc;
      if (!this._inBounds(r, c)) continue;
      const p = b[r][c];
      if (p && p.side === opp && p.type === IC_KNIGHT) return true;
    }
    // 兵：白兵向行号减小方向走，故敌兵位于王的「后一横行」的左右斜格
    const fwd = opp === IC_WHITE ? -1 : 1;
    const pr = kr - fwd;
    if (this._inBounds(pr, kc - 1) && b[pr][kc - 1] && b[pr][kc - 1].side === opp && b[pr][kc - 1].type === IC_PAWN) return true;
    if (this._inBounds(pr, kc + 1) && b[pr][kc + 1] && b[pr][kc + 1].side === opp && b[pr][kc + 1].type === IC_PAWN) return true;
    // 王：相邻（合法局面不会出现，但保持与原实现一致的判定）
    for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) {
      const r = kr + dr, c = kc + dc;
      if (!this._inBounds(r, c)) continue;
      const p = b[r][c];
      if (p && p.side === opp && p.type === IC_KING) return true;
    }
    return false;
  }

  // 搜索用走子：克隆棋盘 → 落子 → 吃过路兵 → 兵升变。
  // 搜索树里必须补升变：否则兵走到底线后仍是兵，下一层为它生成着法时
  // row+fwd 越界（b[8] / b[-1] 为 undefined），_getRawMoves 直接抛 TypeError；
  // 而 _scheduleAI 的回调没有兜底，异常逃逸后 aiThinking 永远为 true，棋盘卡死。
  _applySearchMove(b, m) {
    const s = this._cloneBoard(b);
    const piece = s[m.fromRow][m.fromCol];
    s[m.toRow][m.toCol] = piece;
    s[m.fromRow][m.fromCol] = null;
    if (m.enPassant) s[m.fromRow][m.toCol] = null;
    if (piece && piece.type === IC_PAWN) {
      const promoRow = piece.side === IC_BLACK ? 7 : 0;
      if (m.toRow === promoRow) s[m.toRow][m.toCol].type = IC_QUEEN;
    }
    // 易位时车必须跟着挪 —— 原实现漏了这步，搜索以为车还留在 h1/a1，
    // 王的安全与车的出动都被误判（困难/大师档可能因此拒绝或误选易位）
    if (m.castle) {
      const rkRow = m.toRow;
      if (m.castle === 'K') { s[rkRow][5] = s[rkRow][7]; s[rkRow][7] = null; }
      else { s[rkRow][3] = s[rkRow][0]; s[rkRow][0] = null; }
    }
    return s;
  }

  // 唯一的走子落地实现：克隆棋盘 → 吃过路兵 → 移动 → 升变 → 易位，
  // 并同步更新易位权与吃过路兵目标格。
  // 人类走子 / AI 走子 / 联机对手走子三条路径必须共用 ——
  // 此前 AI 分支既不更新易位权（走王或车后仍可非法二次易位），
  // 也不移动易位时的车（盘面直接错乱），历史记录里还缺 oldCastling 导致悔棋无法还原。
  _applyMove(move, piece) {
    // 原地走子：不再每手克隆整盘（复盘 / 悔棋靠 _undoEntryOnBoard 倒推），
    // 只把倒推所需的最少信息回传存进 moveHistory
    const oldCastling = { ...this.castlingRights };
    const oldEnPassant = this.enPassantTarget;
    const movedType = piece.type;
    const b = this.board;

    this.enPassantTarget = null;
    if (piece.type === IC_PAWN && Math.abs(move.toRow - move.fromRow) === 2) {
      this.enPassantTarget = { row: (move.fromRow + move.toRow) / 2, col: move.fromCol };
    }
    if (piece.type === IC_KING) {
      if (piece.side === IC_WHITE) { this.castlingRights.wK = false; this.castlingRights.wQ = false; }
      else { this.castlingRights.bK = false; this.castlingRights.bQ = false; }
    }
    if (piece.type === IC_ROOK) {
      if (piece.side === IC_WHITE && move.fromRow === 7) {
        if (move.fromCol === 0) this.castlingRights.wQ = false;
        if (move.fromCol === 7) this.castlingRights.wK = false;
      }
      if (piece.side === IC_BLACK && move.fromRow === 0) {
        if (move.fromCol === 0) this.castlingRights.bQ = false;
        if (move.fromCol === 7) this.castlingRights.bK = false;
      }
    }

    let captured = b[move.toRow][move.toCol];
    if (move.enPassant) {
      captured = b[move.fromRow][move.toCol];
      b[move.fromRow][move.toCol] = null;
    }
    // 车在原位被吃掉 → 对应方向的易位权失效（原实现只在自己走车时清权利）
    if (captured && captured.type === IC_ROOK) {
      if (move.toRow === 7) {
        if (move.toCol === 0) this.castlingRights.wQ = false;
        if (move.toCol === 7) this.castlingRights.wK = false;
      } else if (move.toRow === 0) {
        if (move.toCol === 0) this.castlingRights.bQ = false;
        if (move.toCol === 7) this.castlingRights.bK = false;
      }
    }
    b[move.toRow][move.toCol] = piece;
    b[move.fromRow][move.fromCol] = null;
    if (move.promotion) {
      const promoMap = { Q: IC_QUEEN, R: IC_ROOK, B: IC_BISHOP, N: IC_KNIGHT };
      piece.type = promoMap[move.promotion] || IC_QUEEN;   // 未知值兜底为后
    } else if (piece.type === IC_PAWN) {
      const promoRow = piece.side === IC_BLACK ? 7 : 0;
      if (move.toRow === promoRow) piece.type = IC_QUEEN;
    }
    if (move.castle) {
      const rkRow = move.toRow;
      if (move.castle === 'K') { b[rkRow][5] = b[rkRow][7]; b[rkRow][7] = null; }
      else { b[rkRow][3] = b[rkRow][0]; b[rkRow][0] = null; }
    }

    return { captured, oldCastling, oldEnPassant, movedType };
  }

  // 把一手棋在盘面上倒推回去（复盘 / 悔棋共用）：还原升变、易位、吃过路兵与被吃子
  _undoEntryOnBoard(b, e) {
    const m = e.move;
    if (m.castle) {
      const rkRow = m.toRow;
      if (m.castle === 'K') { b[rkRow][7] = b[rkRow][5]; b[rkRow][5] = null; }
      else { b[rkRow][0] = b[rkRow][3]; b[rkRow][3] = null; }
    }
    const moved = b[m.toRow][m.toCol];
    if (moved && e.movedType !== undefined) moved.type = e.movedType;
    b[m.fromRow][m.fromCol] = moved;
    b[m.toRow][m.toCol] = null;
    if (e.captured) {
      const cap = { ...e.captured };
      if (m.enPassant) b[m.fromRow][m.toCol] = cap;
      else b[m.toRow][m.toCol] = cap;
    }
  }

  _getLegalMoves(b, row, col, castlingRights, enPassant) {
    const piece=b[row][col];if(!piece)return[];
    const raw=this._getRawMoves(b,row,col,castlingRights,enPassant),legal=[];
    for(const m of raw){
      const sim=this._cloneBoard(b);
      sim[m.toRow][m.toCol]=sim[m.fromRow][m.fromCol];sim[m.fromRow][m.fromCol]=null;
      // 吃过路兵必须把被吃的兵也提掉，否则横向闪将判不出来（原实现漏了这步）
      if(m.enPassant)sim[m.fromRow][m.toCol]=null;
      if(m.castle){
        // 王被将军时不能易位（原实现只校验落点与途经格，漏了「走之前是否已被将」）
        if(this._isInCheck(b,piece.side))continue;
        // Move rook for castling simulation
        const rkRow=m.toRow;
        if(m.castle==='K'){sim[rkRow][5]=sim[rkRow][7];sim[rkRow][7]=null;}
        else{sim[rkRow][3]=sim[rkRow][0];sim[rkRow][0]=null;}
        // King can't castle through check
        if(this._isInCheck(sim,piece.side))continue;
        // Check intermediate square
        const sim2=this._cloneBoard(b);
        if(m.castle==='K'){sim2[rkRow][5]=sim2[rkRow][4];sim2[rkRow][4]=null;}
        else{sim2[rkRow][3]=sim2[rkRow][4];sim2[rkRow][4]=null;}
        if(this._isInCheck(sim2,piece.side))continue;
      }
      if(this._isInCheck(sim,piece.side))continue;
      legal.push(m);
    }
    return legal;
  }

  _allLegalMoves(b, side, castlingRights, enPassant) {
    const all=[];
    for(let r=0;r<8;r++)for(let c=0;c<8;c++){if(b[r][c]&&b[r][c].side===side){for(const m of this._getLegalMoves(b,r,c,castlingRights,enPassant))all.push(m);}}
    return all;
  }

  _notation(move, board) {
    const piece=board[move.fromRow][move.fromCol];
    if(!piece)return '';
    const tCol=String.fromCharCode(97+move.toCol);
    const tRow=8-move.toRow;
    const name=piece.type===IC_PAWN?'':['N','B','R','Q','K'][piece.type-1];
    // 吃过路兵的终点是空格，必须单独算吃子；兵吃子要带上起始纵线（exd5）
    const cap=(board[move.toRow][move.toCol]||move.enPassant)?'x':'';
    const fromFile=(piece.type===IC_PAWN&&cap)?String.fromCharCode(97+move.fromCol):'';
    let extra='';
    if(move.castle)extra=move.castle==='K'?'O-O':'O-O-O';
    if(move.promotion)extra='='+move.promotion;
    if(move.enPassant)extra=' e.p.';
    if(move.castle)return extra;
    return `${name}${fromFile}${cap}${tCol}${tRow}${extra}`;
  }

  // ── AI ──
  // 评估函数：子力 + 位置表 + 兵型 + 车线 + 王安全 + 残局王位置。
  // score 始终从「轮到走的一方」视角计算。
  _evaluate(b, side) {
    if (!this._evBishops) {
      this._evBishops = [0, 0];
      this._evRooks = new Int32Array(8);
      this._evRookCnt = [0, 0];
      this._evPawnFiles = [new Int32Array(8), new Int32Array(8)];
      this._evEnemyAdv = [new Int32Array(8), new Int32Array(8)];
      this._evKingR = [0, 0];
      this._evKingC = [0, 0];
      this._evPawns = new Int32Array(32);
    }
    const bishops = this._evBishops, rooks = this._evRooks, rookCnt = this._evRookCnt;
    const pawnFiles = this._evPawnFiles, enemyAdv = this._evEnemyAdv;
    const kingR = this._evKingR, kingC = this._evKingC, pawns = this._evPawns;
    bishops[0] = bishops[1] = 0;
    rookCnt[0] = rookCnt[1] = 0;
    pawnFiles[0].fill(0); pawnFiles[1].fill(0);
    enemyAdv[0].fill(-1); enemyAdv[1].fill(-1);
    let score = 0, matSum = 0, nPawns = 0;

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p) continue;
        const s = p.side;
        const rowIdx = s === IC_WHITE ? r : 7 - r;
        let v = IC_VALUES[p.type];
        switch (p.type) {
          case IC_PAWN: {
            v += IC_PAWN_PST[rowIdx][c];
            pawnFiles[s][c]++;
            pawns[nPawns++] = s * 64 + r * 8 + c;
            // 记录「这一列上敌兵最靠前到什么程度」，通路兵判断要用
            const adv = s === IC_WHITE ? 6 - r : r - 1;
            if (adv > enemyAdv[1 - s][c]) enemyAdv[1 - s][c] = adv;
            break;
          }
          case IC_KNIGHT: v += IC_KNIGHT_PST[rowIdx][c]; matSum += 320; break;
          case IC_BISHOP: v += IC_BISHOP_PST[rowIdx][c]; bishops[s]++; matSum += 330; break;
          case IC_ROOK:
            v += IC_ROOK_PST[rowIdx][c];
            matSum += 500;
            if (rookCnt[s] < 4) rooks[s * 4 + rookCnt[s]++] = r * 8 + c;
            break;
          case IC_QUEEN: v += IC_QUEEN_PST[rowIdx][c]; matSum += 900; break;
          // 王的子力价值对双方恒等，计进去只会撑大数值；这里只记位置
          case IC_KING: kingR[s] = r; kingC[s] = c; v = 0; break;
        }
        score += s === side ? v : -v;
      }
    }

    // 残局阶段（0 = 纯残局，1 = 中局）：子力越少，王越应该往中心走
    const ph = Math.min(1, matSum / 5200);
    for (let s = 0; s < 2; s++) {
      const rowIdx = s === IC_WHITE ? kingR[s] : 7 - kingR[s];
      const kv = IC_KING_MID_PST[rowIdx][kingC[s]] * ph + IC_KING_END_PST[rowIdx][kingC[s]] * (1 - ph);
      score += s === side ? kv : -kv;
      if (bishops[s] >= 2) score += s === side ? 30 : -30;   // 双象优势
    }

    // 兵型：叠兵 / 孤兵扣分，通路兵加分
    for (let i = 0; i < nPawns; i++) {
      const code = pawns[i];
      const s = code >> 6, sq = code & 63;
      const c = sq & 7, r = sq >> 3;
      let v = 0;
      if (pawnFiles[s][c] > 1) v -= 15;
      const left = c > 0 ? pawnFiles[s][c - 1] : 0;
      const right = c < 7 ? pawnFiles[s][c + 1] : 0;
      if (left === 0 && right === 0) v -= 15;
      const adv = s === IC_WHITE ? 6 - r : r - 1;
      let blocked = false;
      for (let f = c - 1; f <= c + 1; f++) {
        if (f < 0 || f > 7) continue;
        if (enemyAdv[s][f] > adv) { blocked = true; break; }
      }
      if (!blocked) v += 10 + adv * 8;
      score += s === side ? v : -v;
    }

    // 车占开放线 / 半开放线
    for (let s = 0; s < 2; s++) {
      let v = 0;
      for (let i = 0; i < rookCnt[s]; i++) {
        const c = rooks[s * 4 + i] & 7;
        if (pawnFiles[s][c] === 0) v += pawnFiles[1 - s][c] === 0 ? 15 : 8;
      }
      score += s === side ? v : -v;
    }

    // 中局王安全：王前缺兵盾扣分（残局不适用 —— 那时王要主动出来作战）
    if (ph > 0.3) {
      for (let s = 0; s < 2; s++) {
        const front = s === IC_WHITE ? kingR[s] - 1 : kingR[s] + 1;
        if (front < 0 || front > 7) continue;
        let missing = 0;
        for (let dc = -1; dc <= 1; dc++) {
          const fc = kingC[s] + dc;
          if (fc < 0 || fc > 7) continue;
          const fp = b[front][fc];
          if (!fp || fp.type !== IC_PAWN || fp.side !== s) missing++;
        }
        const v = -missing * 12 * ph;
        score += s === side ? v : -v;
      }
    }

    return Math.round(score);
  }

  // ── 搜索 ──
  // 搜索全程「原地走子 + 撤销」，不再每个节点整盘克隆：
  // 原实现一个节点克隆 1 次整盘，_allLegalMoves 还要为每条候选着法再克隆一次做合法性判定，
  // 深度 4 时单节点开销是现在的几十倍 —— 这就是 3 秒只能搜到 3~4 层的根本原因。

  _xorCrKeys() {
    const cr = this._cr;
    if (cr.wK) { this._zLo ^= IC_ZOBRIST.lo[IC_Z_CR]; this._zHi ^= IC_ZOBRIST.hi[IC_Z_CR]; }
    if (cr.wQ) { this._zLo ^= IC_ZOBRIST.lo[IC_Z_CR + 1]; this._zHi ^= IC_ZOBRIST.hi[IC_Z_CR + 1]; }
    if (cr.bK) { this._zLo ^= IC_ZOBRIST.lo[IC_Z_CR + 2]; this._zHi ^= IC_ZOBRIST.hi[IC_Z_CR + 2]; }
    if (cr.bQ) { this._zLo ^= IC_ZOBRIST.lo[IC_Z_CR + 3]; this._zHi ^= IC_ZOBRIST.hi[IC_Z_CR + 3]; }
  }

  _xorEpKey() {
    const ep = this._ep;
    if (!ep) return;
    const k = IC_Z_EP + ep.row * 8 + ep.col;
    this._zLo ^= IC_ZOBRIST.lo[k];
    this._zHi ^= IC_ZOBRIST.hi[k];
  }

  // 初始化搜索状态：缓存王坐标 + 重建 Zobrist 键 + 清空启发式表
  _initSearch(b) {
    this._kingR = [0, 0];
    this._kingC = [0, 0];
    this._hasKing = [false, false];
    this._heavy = [0, 0];   // 各方「王 / 兵以外」的子数，空着裁剪用它判断是否值得试
    const src = this.castlingRights || { wK: false, wQ: false, bK: false, bQ: false };
    this._cr = { wK: src.wK, wQ: src.wQ, bK: src.bK, bQ: src.bQ };
    this._ep = this.enPassantTarget ? { row: this.enPassantTarget.row, col: this.enPassantTarget.col } : null;
    this._zLo = 0;
    this._zHi = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p) continue;
        const k = IC_Z_PIECE + (p.type * 2 + p.side) * 64 + r * 8 + c;
        this._zLo ^= IC_ZOBRIST.lo[k];
        this._zHi ^= IC_ZOBRIST.hi[k];
        if (p.type === IC_KING) {
          this._kingR[p.side] = r;
          this._kingC[p.side] = c;
          this._hasKing[p.side] = true;
        } else if (p.type !== IC_PAWN) {
          this._heavy[p.side]++;
        }
      }
    }
    this._xorCrKeys();
    this._xorEpKey();
    if (!this._killer1) {
      this._killer1 = new Int32Array(IC_MAX_PLY);
      this._killer2 = new Int32Array(IC_MAX_PLY);
      this._hist = new Int32Array(64 * 64);
      // 撤销信息必须按 ply 分槽：同一时刻搜索栈上每一层都挂着一个「走了一步还没撤销」的局面，
      // 共用一个实例字段会被内层递归覆盖，外层撤销时读到的是内层的值 —— 棋盘直接错乱。
      this._uCap = new Array(IC_MAX_PLY + 2).fill(null);
      this._uEp = new Array(IC_MAX_PLY + 2).fill(null);
      this._uCr = new Int32Array(IC_MAX_PLY + 2);
      this._uType = new Int8Array(IC_MAX_PLY + 2);
    }
    this._killer1.fill(-1);
    this._killer2.fill(-1);
    this._hist.fill(0);
    this._nodes = 0;
    this._stop = false;
    this._tt = null;
    this._useNull = false;
  }

  // 走子并同步维护王坐标 / 子力计数 / 易位权 / 吃过路兵 / Zobrist 键。
  // 撤销信息按 ply 存进 this._u*，_unmakeSearchMove(b, m, ply) 用同一层还原。
  _makeSearchMove(b, m, ply) {
    const piece = b[m.fromRow][m.fromCol];
    const cr = this._cr;
    const from = m.fromRow * 8 + m.fromCol, to = m.toRow * 8 + m.toCol;

    this._uCap[ply] = b[m.toRow][m.toCol];
    this._uCr[ply] = (cr.wK ? 1 : 0) | (cr.wQ ? 2 : 0) | (cr.bK ? 4 : 0) | (cr.bQ ? 8 : 0);
    this._uEp[ply] = this._ep;
    this._uType[ply] = piece.type;

    this._xorCrKeys();
    this._xorEpKey();

    b[m.toRow][m.toCol] = piece;
    b[m.fromRow][m.fromCol] = null;
    if (piece.type === IC_KING) { this._kingR[piece.side] = m.toRow; this._kingC[piece.side] = m.toCol; }
    else if (piece.type !== IC_PAWN) this._heavy[piece.side]++;

    const pk = IC_Z_PIECE + (piece.type * 2 + piece.side) * 64;
    this._zLo ^= IC_ZOBRIST.lo[pk + from] ^ IC_ZOBRIST.lo[pk + to];
    this._zHi ^= IC_ZOBRIST.hi[pk + from] ^ IC_ZOBRIST.hi[pk + to];

    if (m.enPassant) {
      const capSq = m.fromRow * 8 + m.toCol;
      const epCap = b[m.fromRow][m.toCol];
      this._uCap[ply] = epCap;
      b[m.fromRow][m.toCol] = null;
      if (epCap.type !== IC_KING && epCap.type !== IC_PAWN) this._heavy[epCap.side]--;
      const ek = IC_Z_PIECE + (epCap.type * 2 + epCap.side) * 64 + capSq;
      this._zLo ^= IC_ZOBRIST.lo[ek];
      this._zHi ^= IC_ZOBRIST.hi[ek];
    } else if (this._uCap[ply]) {
      const cap = this._uCap[ply];
      if (cap.type !== IC_KING && cap.type !== IC_PAWN) this._heavy[cap.side]--;
      const ck = IC_Z_PIECE + (cap.type * 2 + cap.side) * 64 + to;
      this._zLo ^= IC_ZOBRIST.lo[ck];
      this._zHi ^= IC_ZOBRIST.hi[ck];
    }

    // 易位权：走王 / 走车 / 车在原位被吃
    if (piece.type === IC_KING) {
      if (piece.side === IC_WHITE) { cr.wK = false; cr.wQ = false; }
      else { cr.bK = false; cr.bQ = false; }
    } else if (piece.type === IC_ROOK) {
      if (piece.side === IC_WHITE && m.fromRow === 7) {
        if (m.fromCol === 0) cr.wQ = false;
        if (m.fromCol === 7) cr.wK = false;
      } else if (piece.side === IC_BLACK && m.fromRow === 0) {
        if (m.fromCol === 0) cr.bQ = false;
        if (m.fromCol === 7) cr.bK = false;
      }
    }
    const cap = this._uCap[ply];
    if (cap && cap.type === IC_ROOK) {
      if (m.toRow === 7) { if (m.toCol === 0) cr.wQ = false; if (m.toCol === 7) cr.wK = false; }
      else if (m.toRow === 0) { if (m.toCol === 0) cr.bQ = false; if (m.toCol === 7) cr.bK = false; }
    }

    this._ep = null;
    if (piece.type === IC_PAWN && Math.abs(m.toRow - m.fromRow) === 2) {
      this._ep = { row: (m.fromRow + m.toRow) / 2, col: m.fromCol };
    }

    // 兵升变（搜索里一律升后）
    if (piece.type === IC_PAWN && m.toRow === (piece.side === IC_BLACK ? 7 : 0)) {
      piece.type = IC_QUEEN;
      this._heavy[piece.side]++;
      const qk = IC_Z_PIECE + (IC_QUEEN * 2 + piece.side) * 64 + to;
      const pkOld = IC_Z_PIECE + (IC_PAWN * 2 + piece.side) * 64 + to;
      this._zLo ^= IC_ZOBRIST.lo[qk] ^ IC_ZOBRIST.lo[pkOld];
      this._zHi ^= IC_ZOBRIST.hi[qk] ^ IC_ZOBRIST.hi[pkOld];
    }

    // 易位时车跟着挪
    if (m.castle) {
      const rk = m.toRow;
      const fromC = m.castle === 'K' ? 7 : 0;
      const toC = m.castle === 'K' ? 5 : 3;
      const rook = b[rk][fromC];
      b[rk][toC] = rook;
      b[rk][fromC] = null;
      const rk0 = IC_Z_PIECE + (IC_ROOK * 2 + rook.side) * 64 + rk * 8;
      this._zLo ^= IC_ZOBRIST.lo[rk0 + fromC] ^ IC_ZOBRIST.lo[rk0 + toC];
      this._zHi ^= IC_ZOBRIST.hi[rk0 + fromC] ^ IC_ZOBRIST.hi[rk0 + toC];
    }

    this._xorCrKeys();
    this._xorEpKey();
  }

  _unmakeSearchMove(b, m, ply) {
    const piece = b[m.toRow][m.toCol];
    const cr = this._cr;
    const from = m.fromRow * 8 + m.fromCol, to = m.toRow * 8 + m.toCol;
    const cap = this._uCap[ply];
    const uCr = this._uCr[ply];

    this._xorCrKeys();
    this._xorEpKey();

    if (m.castle) {
      const rk = m.toRow;
      const fromC = m.castle === 'K' ? 7 : 0;
      const toC = m.castle === 'K' ? 5 : 3;
      const rook = b[rk][toC];
      b[rk][fromC] = rook;
      b[rk][toC] = null;
      const rk0 = IC_Z_PIECE + (IC_ROOK * 2 + rook.side) * 64 + rk * 8;
      this._zLo ^= IC_ZOBRIST.lo[rk0 + fromC] ^ IC_ZOBRIST.lo[rk0 + toC];
      this._zHi ^= IC_ZOBRIST.hi[rk0 + fromC] ^ IC_ZOBRIST.hi[rk0 + toC];
    }

    if (this._uType[ply] === IC_PAWN && piece.type === IC_QUEEN) {
      this._heavy[piece.side]--;
      const qk = IC_Z_PIECE + (IC_QUEEN * 2 + piece.side) * 64 + to;
      const pkOld = IC_Z_PIECE + (IC_PAWN * 2 + piece.side) * 64 + to;
      this._zLo ^= IC_ZOBRIST.lo[qk] ^ IC_ZOBRIST.lo[pkOld];
      this._zHi ^= IC_ZOBRIST.hi[qk] ^ IC_ZOBRIST.hi[pkOld];
      piece.type = IC_PAWN;
    }

    b[m.fromRow][m.fromCol] = piece;
    b[m.toRow][m.toCol] = null;
    if (piece.type === IC_KING) { this._kingR[piece.side] = m.fromRow; this._kingC[piece.side] = m.fromCol; }
    else if (piece.type !== IC_PAWN) this._heavy[piece.side]--;

    const pk = IC_Z_PIECE + (piece.type * 2 + piece.side) * 64;
    this._zLo ^= IC_ZOBRIST.lo[pk + from] ^ IC_ZOBRIST.lo[pk + to];
    this._zHi ^= IC_ZOBRIST.hi[pk + from] ^ IC_ZOBRIST.hi[pk + to];

    if (m.enPassant) {
      const capSq = m.fromRow * 8 + m.toCol;
      b[m.fromRow][m.toCol] = cap;
      if (cap.type !== IC_KING && cap.type !== IC_PAWN) this._heavy[cap.side]++;
      const ek = IC_Z_PIECE + (cap.type * 2 + cap.side) * 64 + capSq;
      this._zLo ^= IC_ZOBRIST.lo[ek];
      this._zHi ^= IC_ZOBRIST.hi[ek];
    } else if (cap) {
      b[m.toRow][m.toCol] = cap;
      if (cap.type !== IC_KING && cap.type !== IC_PAWN) this._heavy[cap.side]++;
      const ck = IC_Z_PIECE + (cap.type * 2 + cap.side) * 64 + to;
      this._zLo ^= IC_ZOBRIST.lo[ck];
      this._zHi ^= IC_ZOBRIST.hi[ck];
    }

    cr.wK = !!(uCr & 1);
    cr.wQ = !!(uCr & 2);
    cr.bK = !!(uCr & 4);
    cr.bQ = !!(uCr & 8);
    this._ep = this._uEp[ply];

    this._xorCrKeys();
    this._xorEpKey();
  }

  // 用缓存的王坐标判将。搜索里王不可能被吃掉（吃掉就是将死，上一层已经返回杀棋分），
  // 只有王自己走（或易位）才变，所以增量维护即可；王不在盘面属于退化局面，按「被将军」处理。
  _inCheckCached(b, side) {
    if (!this._hasKing[side]) return true;
    return this._isInCheckAt(b, this._kingR[side], this._kingC[side], side);
  }

  // 生成 side 的全部合法着法
  _searchMoves(b, side, ply) {
    const all = [];
    const cr = this._cr, ep = this._ep;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p || p.side !== side) continue;
        const raw = this._getRawMoves(b, r, c, cr, ep);
        for (const m of raw) {
          if (m.castle) {
            // 王被将军时不能易位；途经格被将军也不行 —— 临时把王挪到途经格判一次
            if (this._inCheckCached(b, side)) continue;
            const midCol = m.castle === 'K' ? 5 : 3;
            const king = b[m.toRow][m.fromCol];
            b[m.toRow][m.fromCol] = null;
            b[m.toRow][midCol] = king;
            this._kingR[side] = m.toRow;
            this._kingC[side] = midCol;
            const blocked = this._inCheckCached(b, side);
            b[m.toRow][midCol] = null;
            b[m.toRow][m.fromCol] = king;
            this._kingC[side] = m.fromCol;
            if (blocked) continue;
          }
          this._makeSearchMove(b, m, ply);
          if (!this._inCheckCached(b, side)) all.push(m);
          this._unmakeSearchMove(b, m, ply);
        }
      }
    }
    return all;
  }

  // 只生成吃子着法与升变（静态搜索用）
  _searchCaptures(b, side, ply) {
    const caps = [];
    const cr = this._cr, ep = this._ep;
    const promoRow = side === IC_BLACK ? 7 : 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p || p.side !== side) continue;
        const isPawn = p.type === IC_PAWN;
        const raw = this._getRawMoves(b, r, c, cr, ep);
        for (const m of raw) {
          if (!b[m.toRow][m.toCol] && !m.enPassant && !(isPawn && m.toRow === promoRow)) continue;
          this._makeSearchMove(b, m, ply);
          if (!this._inCheckCached(b, side)) caps.push(m);
          this._unmakeSearchMove(b, m, ply);
        }
      }
    }
    return caps;
  }

  _moveCode(m) { return (m.fromRow * 8 + m.fromCol) * 64 + (m.toRow * 8 + m.toCol); }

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
      else if (cap) s = 1000000 + IC_VALUES[cap.type] * 16 - IC_VALUES[b[m.fromRow][m.fromCol].type];
      else if (m.enPassant) s = 1000000 + IC_VALUES[IC_PAWN] * 15;
      else if (code === k1) s = 900000;
      else if (code === k2) s = 800000;
      else s = hist[code];
      m._s = s;
    }
    moves.sort((x, y) => y._s - x._s);
  }

  // 负极大值搜索。分数始终从「轮到走的一方」视角计算，side 即轮到走的一方。
  _negamax(b, depth, alpha, beta, side, ply, deadline) {
    if (ply >= IC_MAX_PLY - 1) return this._evaluate(b, side);
    this._nodes++;
    if ((this._nodes & 255) === 0 && Date.now() > deadline) { this._stop = true; return 0; }

    const alpha0 = alpha;
    const tt = this._tt;
    const lo = this._zLo ^ (side === IC_BLACK ? IC_ZOBRIST.lo[IC_Z_SIDE] : 0);
    const hi = this._zHi ^ (side === IC_BLACK ? IC_ZOBRIST.hi[IC_Z_SIDE] : 0);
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
    // 被将军时不能空着（等于送将）；只剩王 / 兵时容易出现「走哪步都亏」的被动局面，也不试；
    // 吃过路兵权未消失时同样不能空着 —— 空着不会清掉它，会生成「吃自己兵」的非法着法。
    if (this._useNull && depth >= 3 && ply > 0 && !this._ep
        && this._heavy[side] > 0 && !this._inCheckCached(b, side)) {
      const R = depth >= 6 ? 3 : 2;
      const sc = -this._negamax(b, depth - 1 - R, -beta, -beta + 1, 1 - side, ply + 1, deadline);
      if (this._stop) return 0;
      if (sc >= beta) return sc;
    }

    const moves = this._searchMoves(b, side, ply);
    if (moves.length === 0) {
      // 无子可动：被将军是将死，否则是逼和
      return this._inCheckCached(b, side) ? -(AISearch.MATE - ply) : 0;
    }
    this._orderSearchMoves(b, moves, ttMove, ply);

    let best = -Infinity, bestCode = -1;
    for (const m of moves) {
      const code = this._moveCode(m);
      this._makeSearchMove(b, m, ply);
      const sc = -this._negamax(b, depth - 1, -beta, -alpha, 1 - side, ply + 1, deadline);
      this._unmakeSearchMove(b, m, ply);
      if (this._stop) return 0;
      if (sc > best) { best = sc; bestCode = code; }
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) {
        if (!b[m.toRow][m.toCol] && !m.enPassant) {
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

  // 静态搜索：只展开吃子与升变，直到局面「平静」或达到层数上限，消除地平线效应。
  // 被将军时不能「站着不动」，必须把全部着法展开 —— 否则会在地平线上漏掉杀棋与解杀。
  _quiesce(b, alpha, beta, side, ply, deadline, qdepth) {
    this._nodes++;
    if ((this._nodes & 255) === 0 && Date.now() > deadline) { this._stop = true; return 0; }

    const inCheck = this._inCheckCached(b, side);
    let moves;
    if (inCheck && qdepth > 1) {
      moves = this._searchMoves(b, side, ply);
      if (moves.length === 0) return -(AISearch.MATE - ply);
    } else {
      const stand = this._evaluate(b, side);
      if (qdepth <= 0) return stand;
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      moves = this._searchCaptures(b, side, ply);
      if (moves.length === 0) return stand;
    }
    this._orderSearchMoves(b, moves, -1, Math.min(ply, IC_MAX_PLY - 1));

    for (const m of moves) {
      this._makeSearchMove(b, m, ply);
      const sc = -this._quiesce(b, -beta, -alpha, 1 - side, ply + 1, deadline, qdepth - 1);
      this._unmakeSearchMove(b, m, ply);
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
      if (!this._tt) this._tt = new AISearch.TranspositionTable(IC_TT_SIZE);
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
        this._makeSearchMove(b, m, 0);
        const sc = -this._negamax(b, depth - 1, -Infinity, -alpha, IC_WHITE, 1, deadline);
        this._unmakeSearchMove(b, m, 0);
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
    const all = this._allLegalMoves(this.board, IC_BLACK, this.castlingRights, this.enPassantTarget);
    if (all.length === 0) return null;

    if (this.difficulty === 0) {
      // 简单：三成完全随机，七成 1 层贪心 + 大噪声 —— 会漏防、会白送子
      if (Math.random() < 0.3) return all[Math.floor(Math.random() * all.length)];
      let bm = all[0], bs = -Infinity;
      for (const m of all) {
        const s = this._applySearchMove(this.board, m);
        const sc = this._evaluate(s, IC_BLACK) + Math.random() * 150;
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
        this._makeSearchMove(b, m, 0);
        const sc = -this._negamax(b, 1, -Infinity, Infinity, IC_WHITE, 1, Date.now() + 3000) + (Math.random() - 0.5) * 24;
        this._unmakeSearchMove(b, m, 0);
        if (sc > bs) { bs = sc; bm = m; }
      }
      return bm;
    }

    if (this.difficulty === 2) return this._searchRoot(b, all, IC_HARD_MAX_DEPTH, IC_HARD_BUDGET_MS, false);
    return this._searchRoot(b, all, IC_MASTER_MAX_DEPTH, IC_MASTER_BUDGET_MS, true);
  }

  // ── GAME ACTIONS ──
  handleClick(mx, my) {
    if (this.gameOver || this.aiThinking || this.promotionPending) return;
    if (this.multiplayer && this.currentTurn !== (this.mySide === 'white' ? IC_WHITE : IC_BLACK)) return;
    const hit = pickNearest(mx, my, this.rows, this.cols);
    if (!hit) return;
    const row = hit.row, col = hit.col;

    if (this.selectedPiece) {
      const match = this.validMoves.find(m => m.toRow === row && m.toCol === col);
      if (match) { this._executeMove(match); return; }
    }

    const clicked = this.board[row][col];
    if (clicked && clicked.side === this.currentTurn) {
      this.selectedPiece = { row, col };
      this.validMoves = this._getLegalMoves(this.board, row, col, this.castlingRights, this.enPassantTarget);
      this.render();
      updateUI();
    } else { this.clearSelection(); }
  }

  _executeMove(move) {
    try {
      const piece = this.board[move.fromRow][move.fromCol];
      if (!piece) return;
      const pieceCh = this._getPieceChar(piece.type, piece.side);
      const pieceClr = piece.side === IC_WHITE ? '#b33a2a' : '#1a2a3a';
      const notation = this._notation(move, this.board);

      // Check for pawn promotion (human player only)
      const promoRow = piece.side === IC_WHITE ? 0 : 7;
      // 升变：只有「兵走到升变线且着法里还没带升变字段」时才弹选择框。
      // 恢复快照重放历史时 move.promotion 已经带了，不能再弹一次。
      if (!move.promotion && piece.type === IC_PAWN && move.toRow === promoRow) {
        this.promotionPending = move;
        this._showPromotionDialog(piece.side, (promoType) => {
          move.promotion = promoType;
          this.promotionPending = null;
          this._doExecuteMove(move, piece, pieceCh, pieceClr, notation);
        });
        return;
      }

      this._doExecuteMove(move, piece, pieceCh, pieceClr, notation);
    } catch(e) {
      console.error('[IC] Error in _executeMove:', e);
      if (!this.gameOver && this.currentTurn === IC_BLACK && !this.aiThinking) {
        this._scheduleAI();
      }
    }
  }

// 音效：终局播胜负音，否则落子/吃子音，被将时追加提示音
  _soundAfterMove(captured, justMoved) {
    if (this._restoring) return;   // 恢复快照重放历史时不播音效
    const r = this.gameResult || '';
    const mySide = this.multiplayer ? (this.mySide === 'white' ? IC_WHITE : IC_BLACK) : IC_WHITE;
    soundForMove({
      gameOver: this.gameOver,
      draw: r.indexOf('和棋') >= 0 || r.indexOf('平局') >= 0 || r.indexOf('逼和') >= 0,
      iWon: justMoved === mySide,
      captured: !!captured,
      check: !this.gameOver && this._isInCheck(this.board, 1 - justMoved),
    });
  }

  _doExecuteMove(move, piece, pieceCh, pieceClr, notation) {
    // ★ 模仿五子棋简单模式
    const { captured, oldCastling, oldEnPassant, movedType } = this._applyMove(move, piece);
    if (captured) {
      if (this.currentTurn === IC_WHITE) this.capturedByWhite.push(captured);
      else this.capturedByBlack.push(captured);
    }
    this.moveHistory.push({ move, captured, oldCastling, oldEnPassant, movedType, notation });
    this.lastMove = move;
    this.selectedPiece = null;
    this.validMoves = [];
    updateMoveLog(notation);

    // Simple pulse (like Gomoku) — no slide/trail complexity
    const to = getBoardXY(move.toRow, move.toCol);
    animatePulse(to.x, to.y, 'rgba(255,200,80,0.9)', this.pieceR, 500);

    const prevTurn = this.currentTurn;
    this.currentTurn = 1 - this.currentTurn;
    this._checkGameEnd(prevTurn);
    this._soundAfterMove(captured, prevTurn);
    this.render();
    updateUI();

    if (this.multiplayer) {
      mp.sendMove({ fromRow: move.fromRow, fromCol: move.fromCol, toRow: move.toRow, toCol: move.toCol, promotion: move.promotion || null });
    } else if (!this.gameOver && this.currentTurn === IC_BLACK) {
      this._scheduleAI();
    }
  }

  _showPromotionDialog(side, callback) {
    const dialog = document.getElementById('promotionDialog');
    const overlay = document.getElementById('overlay');
    const options = document.getElementById('promoOptions');
    const typeNames = ['Q', 'R', 'B', 'N'];

    options.innerHTML = [IC_QUEEN, IC_ROOK, IC_BISHOP, IC_KNIGHT].map((t) => {
      return `<button class="promo-btn">${this._getPieceChar(t, side)}</button>`;
    }).join('');

    // 关闭时必须解绑 keydown —— 原实现只在按键分支里 removeEventListener，
    // 点按钮时监听器一直留着，之后按 q/r/b/n 会重复触发回调（升变两次 / 报错）。
    const close = (type) => {
      if (this._promoKeyHandler) {
        document.removeEventListener('keydown', this._promoKeyHandler);
        this._promoKeyHandler = null;
      }
      overlay.style.display = 'none';
      dialog.style.display = 'none';
      callback(type);
    };

    this._promoKeyHandler = (e) => {
      const keyMap = { q: 0, r: 1, b: 2, n: 3 };
      const idx = keyMap[(e.key || '').toLowerCase()];
      if (idx !== undefined) close(typeNames[idx]);
    };
    document.addEventListener('keydown', this._promoKeyHandler);

    overlay.style.display = 'block';
    dialog.style.display = 'block';

    const btns = options.querySelectorAll('.promo-btn');
    btns.forEach((btn, i) => {
      btn.onclick = () => close(typeNames[i]);
    });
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
      AIEngine.search('chess', {
        board: this.board, castlingRights: this.castlingRights,
        enPassantTarget: this.enPassantTarget, difficulty: this.difficulty,
      })
        .then(done)
        .catch((err) => {
          if (AIEngine.isCancelled(err) || token !== this._aiToken || this.gameOver) return;
          console.warn('[IC] Worker 搜索失败，回退同步搜索：', err && err.message);
          let move;
          try { move = this._getAIMove(); }
          catch (e) {
            // 异常兜底：aiThinking 若不复位，handleClick 会一直 return，棋盘彻底卡死
            console.error('[IC] AI 思考异常，已放弃本步：', e);
            this.aiThinking = false;
            this.currentTurn = IC_WHITE;   // 把回合还给玩家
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
      // 校验 Worker 返回的着法（token 已防过期结果，这里是防御性兜底）：
      // 用本地重新生成的合法着法匹配，非法则放弃本步并把回合还给玩家
      const legal = this._allLegalMoves(this.board, IC_BLACK, this.castlingRights, this.enPassantTarget);
      const match = legal.find((m) => m.fromRow === move.fromRow && m.fromCol === move.fromCol
                                     && m.toRow === move.toRow && m.toCol === move.toCol);
      if (!match) {
        console.warn('[IC] AI 返回非法着法，已放弃本步：', move);
        this.aiThinking = false;
        this.currentTurn = IC_WHITE;
        updateUI();
        this.render();
        return;
      }
      move = match;
      const piece = this.board[move.fromRow][move.fromCol];
      const notation = this._notation(move, this.board);
      const from = getBoardXY(move.fromRow, move.fromCol);
      const to = getBoardXY(move.toRow, move.toCol);
      animatePulse(from.x, from.y, 'rgba(120,200,255,0.8)', this.pieceR, 400);
      setTimeout(() => animatePulse(to.x, to.y, 'rgba(120,200,255,0.9)', this.pieceR, 500), 400);
      const { captured, oldCastling, oldEnPassant, movedType } = this._applyMove(move, piece);
      if (captured) this.capturedByBlack.push(captured);
      this.moveHistory.push({ move, captured, oldCastling, oldEnPassant, movedType, notation });
      this.lastMove = move;
      this.currentTurn = IC_WHITE;
      this.aiThinking = false;
      updateMoveLog(notation);
      this._checkGameEnd(IC_BLACK);
      this._soundAfterMove(captured, IC_BLACK);
      this.render();
      updateUI();
      return;
    }
    this.aiThinking = false;
    // _getAIMove() 只在「无合法着法」时返回 null，所以这里必然是终局
    this.gameOver = true;
    const mated = this._isInCheck(this.board, IC_BLACK);
    this.winnerSide = mated ? 'white' : null;
    this.gameResult = mated ? '白方获胜！将杀！' : '平局！逼和';
    updateUI();
  }

  // ── 和棋判定 ──
  // 子力不足：K vs K、K+B vs K、K+N vs K、K+B vs K+B（象在同色格）
  _insufficientMaterial() {
    const pieces = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = this.board[r][c];
        if (p && p.type !== IC_KING) pieces.push({ type: p.type, side: p.side, sq: (r + c) % 2 });
      }
    }
    if (pieces.length === 0) return true;
    if (pieces.length === 1) {
      const t = pieces[0].type;
      return t === IC_BISHOP || t === IC_KNIGHT;
    }
    if (pieces.length === 2) {
      const [a, b] = pieces;
      if (a.type === IC_BISHOP && b.type === IC_BISHOP && a.side !== b.side && a.sq === b.sq) return true;
    }
    return false;
  }

  // 局面指纹：64 位 Zobrist 哈希（棋子 + 易位权 + 吃过路兵目标格 + 行棋方），
  // 与搜索共用键表；替代原先每步拼 64 格字符串，长局内存不再线性膨胀
  _positionHash() {
    let lo = 0, hi = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = this.board[r][c];
        if (!p) continue;
        const k = IC_Z_PIECE + (p.type * 2 + p.side) * 64 + r * 8 + c;
        lo ^= IC_ZOBRIST.lo[k]; hi ^= IC_ZOBRIST.hi[k];
      }
    }
    const cr = this.castlingRights || {};
    if (cr.wK) { lo ^= IC_ZOBRIST.lo[IC_Z_CR]; hi ^= IC_ZOBRIST.hi[IC_Z_CR]; }
    if (cr.wQ) { lo ^= IC_ZOBRIST.lo[IC_Z_CR + 1]; hi ^= IC_ZOBRIST.hi[IC_Z_CR + 1]; }
    if (cr.bK) { lo ^= IC_ZOBRIST.lo[IC_Z_CR + 2]; hi ^= IC_ZOBRIST.hi[IC_Z_CR + 2]; }
    if (cr.bQ) { lo ^= IC_ZOBRIST.lo[IC_Z_CR + 3]; hi ^= IC_ZOBRIST.hi[IC_Z_CR + 3]; }
    const ep = this.enPassantTarget;
    if (ep) {
      const k = IC_Z_EP + ep.row * 8 + ep.col;
      lo ^= IC_ZOBRIST.lo[k]; hi ^= IC_ZOBRIST.hi[k];
    }
    if (this.currentTurn === IC_BLACK) { lo ^= IC_ZOBRIST.lo[IC_Z_SIDE]; hi ^= IC_ZOBRIST.hi[IC_Z_SIDE]; }
    return { lo, hi };
  }

  _trackPosition() {
    if (!this._posKeys) this._posKeys = [];
    this._posKeys.push(this._positionHash());
  }

  // 同一局面出现三次 → 判和
  _threefold() {
    const h = this._posKeys || [];
    if (h.length < 3) return false;
    const last = h[h.length - 1];
    let same = 0;
    for (const x of h) if (x.lo === last.lo && x.hi === last.hi) same++;
    return same >= 3;
  }

  // 距上次吃子或兵移动过了多少个半回合（50 回合规则 = 100 半回合）
  _halfmoveClock() {
    let n = 0;
    for (let i = this.moveHistory.length - 1; i >= 0; i--) {
      const e = this.moveHistory[i];
      if (!e || !e.move) break;
      if (e.captured) break;
      if (e.movedType === IC_PAWN) break;
      n++;
    }
    return n;
  }

  _checkGameEnd(justMoved) {
    const next = 1 - justMoved;
    this._trackPosition();
    const inCheck = this._isInCheck(this.board, next);
    const noMoves = this._allLegalMoves(this.board, next, this.castlingRights, this.enPassantTarget).length === 0;
    if (noMoves) {
      this.gameOver = true;
      if (inCheck) {
        this.winnerSide = justMoved === IC_WHITE ? 'white' : 'black';
        this.gameResult = justMoved === IC_WHITE ? '白方获胜！将杀！' : '黑方获胜！将杀！';
      } else {
        this.winnerSide = null;
        this.gameResult = '平局！逼和（Stalemate）';
      }
      return;
    }
    // 以下三种和棋原实现都没有（只有将杀 / 逼和）
    if (this._insufficientMaterial()) {
      this.gameOver = true;
      this.winnerSide = null;
      this.gameResult = '平局！子力不足';
      return;
    }
    if (this._threefold()) {
      this.gameOver = true;
      this.winnerSide = null;
      this.gameResult = '平局！三次重复局面';
      return;
    }
    if (this._halfmoveClock() >= 100) {
      this.gameOver = true;
      this.winnerSide = null;
      this.gameResult = '平局！50 回合无吃子无兵移动';
    }
  }

  clearSelection() { this.selectedPiece = null; this.validMoves = []; this.render(); updateUI(); }

  applyOpponentMove(data) {
    if (this.gameOver) return;
    const legalMoves = this._allLegalMoves(this.board, this.currentTurn, this.castlingRights, this.enPassantTarget);
    const match = legalMoves.find(m =>
      m.fromRow === data.fromRow && m.fromCol === data.fromCol &&
      m.toRow === data.toRow && m.toCol === data.toCol
    );
    if (!match) { console.warn('[IC] Invalid opponent move', data); return; }
    const piece = this.board[match.fromRow][match.fromCol];
    // 升变字段必须校验：只有「兵走到升变线」且值在白名单内才接受。
    // 原实现直接采信 —— 任意着法都能改落点棋子类型（可作弊），
    // 非法值还会让 promoMap[...] 为 undefined → 棋盘被污染 → render 每帧抛错、棋盘永久花屏。
    if (data.promotion && piece && piece.type === IC_PAWN) {
      const promoRow = piece.side === IC_BLACK ? 7 : 0;
      if (match.toRow === promoRow && ['Q', 'R', 'B', 'N'].includes(data.promotion)) {
        match.promotion = data.promotion;
      }
    }
    const notation = this._notation(match, this.board);
    const { captured, oldCastling, oldEnPassant, movedType } = this._applyMove(match, piece);
    if (captured) {
      if (this.currentTurn === IC_WHITE) this.capturedByWhite.push(captured);
      else this.capturedByBlack.push(captured);
    }
    this.moveHistory.push({ move: match, captured, oldCastling, oldEnPassant, movedType, notation });
    this.lastMove = match;
    this.selectedPiece = null;
    this.validMoves = [];
    updateMoveLog(notation);
    const to = getBoardXY(match.toRow, match.toCol);
    animatePulse(to.x, to.y, 'rgba(120,200,255,0.9)', this.pieceR, 500);
    this.currentTurn = 1 - this.currentTurn;
    this._checkGameEnd(1 - this.currentTurn);
    this._soundAfterMove(captured, 1 - this.currentTurn);
    this.render();
    updateUI();
  }

  newGame() {
    clearMoveLog();   // 切难度 / 重赛 / 离开房间都会走到这里，棋谱必须一起清
    this._closePromotionDialog();
    this._reviewLive = null;   // 复盘状态必须一并清掉，否则 _reviewLive 还指着旧局面
    this._reviewPly = null;
    this.board = this._createBoard();
    this.currentTurn = IC_WHITE; this.selectedPiece = null; this.validMoves = [];
    this.moveHistory = []; this.capturedByWhite = []; this.capturedByBlack = [];
    this.gameOver = false; this.gameResult = ''; this.aiThinking = false; this.lastMove = null;
    this.winnerSide = null;
    this._aiToken = (this._aiToken || 0) + 1;   // 作废任何在途的搜索结果
    AIEngine.cancel();
    this.castlingRights = { wK: true, wQ: true, bK: true, bQ: true };
    this.enPassantTarget = null; this.promotionPending = null;
    this._posKeys = [];
    this.multiplayer = false; this.mySide = null; this.opponentSide = null;
    this._trackPosition();   // 初始局面入表（见 init）
    currentRenderFn = () => this.render();
    this.render();
    updateUI();
  }

  undo() {
    if (this.gameOver || this.aiThinking || this.moveHistory.length === 0) return 0;
    this._closePromotionDialog();
    if (this.reviewing) this.exitReview();   // 复盘中悔棋会污染实时棋盘
    const steps = this.currentTurn === IC_WHITE ? Math.min(2, this.moveHistory.length) : 1;
    for (let i = 0; i < steps; i++) {
      const e = this.moveHistory.pop();
      this._undoEntryOnBoard(this.board, e);
      if (e.oldCastling) this.castlingRights = { ...e.oldCastling };
      if (e.oldEnPassant !== undefined) this.enPassantTarget = e.oldEnPassant;
      if (e.captured) { (e.captured.side === IC_WHITE ? this.capturedByBlack : this.capturedByWhite).pop(); }
    }
    this.lastMove = this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1].move : null;
    this.currentTurn = this.moveHistory.length % 2 === 0 ? IC_WHITE : IC_BLACK;
    if (this._posKeys) this._posKeys.length = Math.min(this._posKeys.length, this.moveHistory.length + 1);
    this.clearSelection();
    updateUI();
    this.render();
    return steps;
  }

  // ── RENDERING ──
  render() {
    const ctx = this.ctx, w = this.boardW, h = this.boardH, cs = this.cellSize;
    const px = this.padX, py = this.padY;
    const T = themeColors();
    ctx.clearRect(0, 0, w, h);

    // Draw squares（跟随主题：浅格用棋盘底色，深格用线条色）
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const x = px + c * cs, y = py + r * cs;
        ctx.fillStyle = (r + c) % 2 === 0 ? T.boardBg : T.boardLine;
        ctx.fillRect(x, y, cs, cs);
      }
    }

    // Labels —— 缩小字号并居中，避免被画布边距裁掉
    ctx.fillStyle = T.boardLine;
    ctx.font = `${cs * 0.22}px -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let c = 0; c < 8; c++) {
      ctx.fillText(String.fromCharCode(97 + c), px + cs * c + cs / 2, py + cs * 8 + cs * 0.26);
    }
    for (let r = 0; r < 8; r++) {
      ctx.fillText(8 - r, px - cs * 0.26, py + cs * r + cs / 2);
    }

    // Border
    ctx.strokeStyle = T.boardLine; ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, 8 * cs - 1, 8 * cs - 1);

    // Last move highlight
    if (this.lastMove) {
      for (const [r, c] of [[this.lastMove.fromRow, this.lastMove.fromCol], [this.lastMove.toRow, this.lastMove.toCol]]) {
        ctx.fillStyle = T.hlLast;
        ctx.fillRect(px + c * cs, py + r * cs, cs, cs);
      }
    }

    // Check highlight
    if (!this.gameOver && this._isInCheck(this.board, this.currentTurn)) {
      const kp = this._findKing(this.board, this.currentTurn);
      if (kp) {
        ctx.fillStyle = T.hlMark;
        ctx.fillRect(px + kp.col * cs, py + kp.row * cs, cs, cs);
      }
    }

    // Valid moves（「合法落子提示」关掉后不画）
    if (showMoveHints()) for (const m of this.validMoves) {
      const x = px + m.toCol * cs + cs/2, y = py + m.toRow * cs + cs/2;
      if (this.board[m.toRow][m.toCol]) {
        ctx.beginPath(); ctx.arc(x, y, this.pieceR + 4, 0, Math.PI * 2);
        ctx.strokeStyle = T.hlMarkStrong; ctx.lineWidth = 3; ctx.setLineDash([4,3]); ctx.stroke(); ctx.setLineDash([]);
      } else {
        ctx.beginPath(); ctx.arc(x, y, this.pieceR * 0.22, 0, Math.PI * 2);
        ctx.fillStyle = T.hlGood; ctx.fill();
      }
    }

    // Selected piece
    if (this.selectedPiece) {
      const x = px + this.selectedPiece.col * cs, y = py + this.selectedPiece.row * cs;
      ctx.fillStyle = T.hlSelect; ctx.fillRect(x, y, cs, cs);
    }

    // Draw pieces
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const piece = this.board[r][c];
        if (piece) this._drawPiece(r, c, piece);
      }
    }
  }

  _drawPiece(row, col, piece) {
    const ctx = this.ctx, cs = this.cellSize, px = this.padX, py = this.padY;
    const x = px + col * cs + cs/2, y = py + row * cs + cs/2;
    const r = this.pieceR;
    const isWhite = piece.side === IC_WHITE;
    const T = themeColors();
    // 扁平棋子：实心 + 细描边，去掉投影与径向渐变
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = isWhite ? T.stoneWhite : T.stoneBlack; ctx.fill();
    ctx.strokeStyle = T.stoneEdge;
    ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = isWhite ? T.glyphLight : T.glyphDark;
    ctx.font = `${r * 1.25}px "Segoe UI Symbol", "Noto Sans Symbols", serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this._getPieceChar(piece.type, piece.side), x, y + 1);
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
      <div class="diff-group" id="icDiffGroup">
        ${diffButtonsHTML(this.difficulty)}
      </div></div>`;
  }

  bindPanelEvents() {
    const self = this;
    document.getElementById('icDiffGroup').addEventListener('click', async function(e) {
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
      saveDifficulty('chess', next);
      if (self.moveHistory.length > 0) self.newGame();
    });
  }

  getCapturedHTML() {
    const sortP = p => [...p].sort((a,b)=>IC_VALUES[b.type]-IC_VALUES[a.type]);
    const toHTML = (arr, cls) => sortP(arr).map(p => `<span class="${cls}">${this._getPieceChar(p.type, p.side)}</span>`).join('') || '<span class="empty-hint">暂无</span>';
    const sum = (arr) => arr.reduce((s, p) => s + (p.type === IC_KING ? 0 : IC_VALUES[p.type]), 0);
    const diff = sum(this.capturedByWhite) - sum(this.capturedByBlack);
    const diffText = diff === 0 ? '均势' : (diff > 0 ? `白方 +${diff}` : `黑方 +${-diff}`);
    return `<div class="captured-group"><div class="captured-label"><span class="dot red-dot"></span> 白方吃子</div>
      <div class="captured-intl">${toHTML(this.capturedByWhite, 'captured-piece black-piece')}</div></div>
      <div class="captured-group"><div class="captured-label"><span class="dot black-dot"></span> 黑方吃子</div>
      <div class="captured-intl">${toHTML(this.capturedByBlack, 'captured-piece red-piece')}</div></div>
      <div class="material-diff" aria-live="polite">子力差：${diffText}</div>`;
  }

  getStatusText() {
    if (this.gameOver) return this.gameResult;
    if (this.aiThinking) return '电脑思考中…';
    if (this.selectedPiece) return '请点击目标位置走棋';
    if (this.spectating) return this.currentTurn === IC_WHITE ? '白方走棋' : '黑方走棋';
    if (this.multiplayer) {
      const mySideNum = this.mySide === 'white' ? IC_WHITE : IC_BLACK;
      const isMyTurn = this.currentTurn === mySideNum;
      return this.currentTurn === IC_WHITE ? `白方走棋${isMyTurn ? ' (你)' : ' (对手)'}` : `黑方走棋${isMyTurn ? ' (你)' : ' (对手)'}`;
    }
    return this.currentTurn === IC_WHITE ? '白方走棋' : '黑方走棋 (AI)';
  }
  getHintText() { return '点击己方棋子选中 · 点击目标位置走棋 · 兵到底线自动升变'; }

  // 服务端拒绝走子时回滚本地刚落的那一手（联机是「先落子再发」）
  revertLastMove() {
    if (this.moveHistory.length === 0) return;
    const e = this.moveHistory.pop();
    this._undoEntryOnBoard(this.board, e);
    if (e.oldCastling) this.castlingRights = { ...e.oldCastling };
    if (e.oldEnPassant !== undefined) this.enPassantTarget = e.oldEnPassant;
    if (e.captured) { (e.captured.side === IC_WHITE ? this.capturedByBlack : this.capturedByWhite).pop(); }
    if (this._posKeys) this._posKeys.length = Math.min(this._posKeys.length, this.moveHistory.length + 1);
    this.lastMove = this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1].move : null;
    this.currentTurn = this.moveHistory.length % 2 === 0 ? IC_WHITE : IC_BLACK;
    this.selectedPiece = null;
    this.validMoves = [];
    updateUI();
    this.render();
  }
  // 胜方（'white' / 'black' / null），供再来一局时服务端判定谁先手
  getWinnerSide() { return this.gameOver ? (this.winnerSide || null) : null; }
  // 切走棋种时必须取消在途搜索：否则结果回来会画到新棋种的画布上
  // 关闭升变对话框并解绑 keydown。
  // cleanup / newGame / undo 都必须走这里：对话框还开着时按 N/U，
  // 快捷键会先开新局、再用旧局面捕获的 move/piece 落子，直接破坏棋盘。
  _closePromotionDialog() {
    if (this._promoKeyHandler) {
      document.removeEventListener('keydown', this._promoKeyHandler);
      this._promoKeyHandler = null;
    }
    this.promotionPending = null;
    const dlg = document.getElementById('promotionDialog');
    const ov = document.getElementById('overlay');
    if (dlg) dlg.style.display = 'none';
    if (ov) ov.style.display = 'none';
  }

  cleanup() {
    this._aiToken = (this._aiToken || 0) + 1;
    AIEngine.cancel();
    this.aiThinking = false;
    this._closePromotionDialog();
  }
}

// ── 自注册 ──
// 棋种脚本按需加载（见 core/platform.js 的 loadGameScript），加载完自己登记进注册表。
// 主线程用 registerGame，Worker 用 registerWorkerGame，两边互不可见，用 typeof 判断。
if (typeof registerGame === 'function') registerGame('chess', ChessGame);
if (typeof registerWorkerGame === 'function') registerWorkerGame('chess', ChessGame);

