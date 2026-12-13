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

// 「困难」档的时间预算（毫秒）。该档原先不传 deadline，搜索会一直跑到底，
// 复杂局面下主线程会被长时间阻塞。
const IC_HARD_BUDGET_MS = 1500;

// Piece-square tables (White perspective: row 0 = rank 8, row 7 = rank 1)
const IC_KNIGHT_PST = [[-50,-40,-30,-30,-30,-30,-40,-50],[-40,-20,0,0,0,0,-20,-40],[-30,0,10,15,15,10,0,-30],[-30,5,15,20,20,15,5,-30],[-30,0,15,20,20,15,0,-30],[-30,5,10,15,15,10,5,-30],[-40,-20,0,5,5,0,-20,-40],[-50,-40,-30,-30,-30,-30,-40,-50]];
const IC_BISHOP_PST = [[-20,-10,-10,-10,-10,-10,-10,-20],[-10,0,0,0,0,0,0,-10],[-10,0,10,10,10,10,0,-10],[-10,5,5,10,10,5,5,-10],[-10,0,10,10,10,10,0,-10],[-10,10,10,10,10,10,10,-10],[-10,5,0,0,0,0,5,-10],[-20,-10,-10,-10,-10,-10,-10,-20]];
const IC_ROOK_PST = [[0,0,0,0,0,0,0,0],[5,10,10,10,10,10,10,5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[0,0,0,5,5,0,0,0]];
const IC_QUEEN_PST = [[-20,-10,-10,-5,-5,-10,-10,-20],[-10,0,0,0,0,0,0,-10],[-10,0,5,5,5,5,0,-10],[-5,0,5,5,5,5,0,-5],[0,0,5,5,5,5,0,-5],[-10,5,5,5,5,5,0,-10],[-10,0,5,0,0,0,0,-10],[-20,-10,-10,-5,-5,-10,-10,-20]];
const IC_KING_MID_PST = [[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-20,-30,-30,-40,-40,-30,-30,-20],[-10,-20,-20,-20,-20,-20,-20,-10],[20,20,0,0,0,0,20,20],[20,30,10,0,0,10,30,20]];
const IC_PAWN_PST = [[0,0,0,0,0,0,0,0],[50,50,50,50,50,50,50,50],[10,10,20,30,30,20,10,10],[5,5,10,25,25,10,5,5],[0,0,0,20,20,0,0,0],[5,-5,-10,0,0,-10,-5,5],[5,10,10,-20,-20,10,10,5],[0,0,0,0,0,0,0,0]];

class ChessGame {
  constructor(canvas, ctx) {
    this.canvas = canvas; this.ctx = ctx;
    this.statusDotClass = 'white';
  }

  init() {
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
    this.cellSize = Math.max(14, Math.floor(Math.min(avail.w / 8.5, avail.h / 8.5)));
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
            if(enPassant&&enPassant.row===row+fwd&&enPassant.col===tc)addMove(row+fwd,tc,{enPassant:true});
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
    const kr = kp.row, kc = kp.col, opp = 1 - side;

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

  // 走子后的易位权与吃过路兵目标格。
  // 搜索里必须逐层更新 —— 原实现把 cr/ep 原样递归传递，
  // 导致搜索中易位权永不失效、吃过路兵永远搜不到。
  _advanceState(b, m, cr, ep) {
    const piece = b[m.fromRow][m.fromCol];
    let nEp = null;
    if (piece && piece.type === IC_PAWN && Math.abs(m.toRow - m.fromRow) === 2) {
      nEp = { row: (m.fromRow + m.toRow) / 2, col: m.fromCol };
    }
    if (!cr) return { cr: cr, ep: nEp };
    const nCr = { wK: cr.wK, wQ: cr.wQ, bK: cr.bK, bQ: cr.bQ };
    if (piece && piece.type === IC_KING) {
      if (piece.side === IC_WHITE) { nCr.wK = false; nCr.wQ = false; }
      else { nCr.bK = false; nCr.bQ = false; }
    }
    if (piece && piece.type === IC_ROOK) {
      if (piece.side === IC_WHITE && m.fromRow === 7) {
        if (m.fromCol === 0) nCr.wQ = false;
        if (m.fromCol === 7) nCr.wK = false;
      }
      if (piece.side === IC_BLACK && m.fromRow === 0) {
        if (m.fromCol === 0) nCr.bQ = false;
        if (m.fromCol === 7) nCr.bK = false;
      }
    }
    // 车在原位被吃掉 → 对应方向的易位权也要失效（原实现只在自己走车时清权利）
    const cap = b[m.toRow][m.toCol] || (m.enPassant ? b[m.fromRow][m.toCol] : null);
    if (cap && cap.type === IC_ROOK) {
      if (m.toRow === 7) {
        if (m.toCol === 0) nCr.wQ = false;
        if (m.toCol === 7) nCr.wK = false;
      } else if (m.toRow === 0) {
        if (m.toCol === 0) nCr.bQ = false;
        if (m.toCol === 7) nCr.bK = false;
      }
    }
    return { cr: nCr, ep: nEp };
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
    const boardBefore = this._cloneBoard(this.board);
    const oldCastling = { ...this.castlingRights };
    const oldEnPassant = this.enPassantTarget;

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

    let captured = this.board[move.toRow][move.toCol];
    const nb = this._cloneBoard(this.board);
    if (move.enPassant) {
      captured = nb[move.fromRow][move.toCol];
      nb[move.fromRow][move.toCol] = null;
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
    nb[move.toRow][move.toCol] = nb[move.fromRow][move.fromCol];
    nb[move.fromRow][move.fromCol] = null;
    if (move.promotion) {
      const promoMap = { Q: IC_QUEEN, R: IC_ROOK, B: IC_BISHOP, N: IC_KNIGHT };
      nb[move.toRow][move.toCol].type = promoMap[move.promotion] || IC_QUEEN;   // 未知值兜底为后
    } else if (piece.type === IC_PAWN) {
      const promoRow = piece.side === IC_BLACK ? 7 : 0;
      if (move.toRow === promoRow) nb[move.toRow][move.toCol].type = IC_QUEEN;
    }
    if (move.castle) {
      const rkRow = move.toRow;
      if (move.castle === 'K') { nb[rkRow][5] = nb[rkRow][7]; nb[rkRow][7] = null; }
      else { nb[rkRow][3] = nb[rkRow][0]; nb[rkRow][0] = null; }
    }

    this.board = nb;
    return { boardBefore, captured, oldCastling, oldEnPassant };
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
  _evaluate(b) {
    let score = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p) continue;
        let v = IC_VALUES[p.type];
        const rowIdx = p.side === IC_WHITE ? r : 7 - r;
        switch (p.type) {
          case IC_PAWN: v += IC_PAWN_PST[rowIdx][c]; break;
          case IC_KNIGHT: v += IC_KNIGHT_PST[rowIdx][c]; break;
          case IC_BISHOP: v += IC_BISHOP_PST[rowIdx][c]; break;
          case IC_ROOK: v += IC_ROOK_PST[rowIdx][c]; break;
          case IC_QUEEN: v += IC_QUEEN_PST[rowIdx][c]; break;
          case IC_KING: v += IC_KING_MID_PST[rowIdx][c]; break;
        }
        // 黑方（AI）视角：黑子 +v、白子 -v。
        // 原实现是白方视角（白 +v），而 AI 执黑且根节点取最大值，
        // 结果 AI 会主动避开吃子 —— 实测它面对白后无保护时选择不吃。
        score += p.side === IC_WHITE ? -v : v;
      }
    }
    return score;
  }

  _orderMoves(board, moves) {
    return moves.sort((a,m2)=>{
      const ca=board[a.toRow][a.toCol],cb=board[m2.toRow][m2.toCol];
      const va=ca?IC_VALUES[ca.type]:0,vb=cb?IC_VALUES[cb.type]:0;
      return vb-va;
    });
  }

  _minimax(b, depth, alpha, beta, isMax, cr, ep, deadline) {
    // 到达层数上限时改做静态搜索，消除地平线效应（AI 算得到下一层吃子、
    // 却看不到再下一层被反吃，表现为大师档也会送子）
    if(depth===0)return this._quiesce(b,alpha,beta,isMax,cr,ep,deadline,3);
    // 每 64 个节点才取一次系统时间（原实现每个节点都调 Date.now()）
    this._nodes = (this._nodes || 0) + 1;
    if(deadline && (this._nodes & 63) === 0 && Date.now()>deadline)return this._evaluate(b);
    // isMax 表示「轮到 AI(黑) 走」。原实现写成 isMax?IC_WHITE:IC_BLACK，
    // 与实际行棋方错开一层 —— 传入的 b 已经是黑方走完后的局面，
    // 却仍按「黑方走」去生成着法，整棵搜索树的行棋方全是错的。
    const curSide=isMax?IC_BLACK:IC_WHITE;
    const all=this._allLegalMoves(b,curSide,cr,ep);
    if(all.length===0){
      if(this._isInCheck(b,curSide))return isMax?-99999+depth:99999-depth;
      return 0; // Stalemate
    }
    const ord=this._orderMoves(b,all);
    // ns 为走子后的易位权/吃过路兵状态，必须逐层传递（原实现传的是根节点的值）
    if(isMax){let me=-Infinity;for(const m of ord){const ns=this._advanceState(b,m,cr,ep);const s=this._applySearchMove(b,m);me=Math.max(me,this._minimax(s,depth-1,alpha,beta,false,ns.cr,ns.ep,deadline));alpha=Math.max(alpha,me);if(beta<=alpha)break;}return me;}
    else{let me=Infinity;for(const m of ord){const ns=this._advanceState(b,m,cr,ep);const s=this._applySearchMove(b,m);me=Math.min(me,this._minimax(s,depth-1,alpha,beta,true,ns.cr,ns.ep,deadline));beta=Math.min(beta,me);if(beta<=alpha)break;}return me;}
  }

  // 静态搜索：只展开吃子（含吃过路兵），直到局面平静或达到层数上限。
  // 打分约定与 _minimax 一致 —— isMax 表示「轮到 AI(黑) 走」。
  _quiesce(b, alpha, beta, isMax, cr, ep, deadline, qdepth) {
    const stand = this._evaluate(b);
    if (qdepth <= 0) return stand;
    if (isMax) { if (stand >= beta) return beta; if (stand > alpha) alpha = stand; }
    else       { if (stand <= alpha) return alpha; if (stand < beta) beta = stand; }

    const curSide = isMax ? IC_BLACK : IC_WHITE;
    const all = this._allLegalMoves(b, curSide, cr, ep);
    const caps = [];
    for (const m of all) if (b[m.toRow][m.toCol] || m.enPassant) caps.push(m);
    if (caps.length === 0) return stand;
    // 按被吃子价值降序，优先展开大子
    caps.sort((x, y) => {
      const vx = b[x.toRow][x.toCol] ? IC_VALUES[b[x.toRow][x.toCol].type] : 0;
      const vy = b[y.toRow][y.toCol] ? IC_VALUES[b[y.toRow][y.toCol].type] : 0;
      return vy - vx;
    });

    let best = stand;
    for (const m of caps) {
      this._nodes = (this._nodes || 0) + 1;
      if (deadline && (this._nodes & 63) === 0 && Date.now() > deadline) break;
      const ns = this._advanceState(b, m, cr, ep);
      const s = this._applySearchMove(b, m);
      const sc = this._quiesce(s, alpha, beta, !isMax, ns.cr, ns.ep, deadline, qdepth - 1);
      if (isMax) { if (sc > best) best = sc; if (best > alpha) alpha = best; }
      else       { if (sc < best) best = sc; if (best < beta)  beta  = best; }
      if (alpha >= beta) break;
    }
    return best;
  }

  _getAIMove() {
    this._nodes = 0;
    const all=this._allLegalMoves(this.board,IC_BLACK,this.castlingRights,this.enPassantTarget);
    if(all.length===0)return null;
    const cr0=this.castlingRights, ep0=this.enPassantTarget;
    if(this.difficulty===0){
      const ord=this._orderMoves(this.board,[...all]);
      const topN=Math.max(3,Math.floor(ord.length*0.5));
      return ord[Math.min(Math.floor(Math.random()*topN),ord.length-1)];
    }
    if(this.difficulty===1){
      let bm=all[0],bs=-Infinity;
      for(const m of this._orderMoves(this.board,[...all])){
        const s=this._applySearchMove(this.board,m);
        const sc=this._evaluate(s);if(sc>bs){bs=sc;bm=m;}
      }
      return bm;
    }
    if(this.difficulty===2){
      const deadline=Date.now()+IC_HARD_BUDGET_MS;
      const ord=this._orderMoves(this.board,[...all]).slice(0,30);
      let bm=ord[0],bs=-Infinity;
      for(const m of ord){
        if(Date.now()>deadline)break;
        const ns=this._advanceState(this.board,m,cr0,ep0);
        const s=this._applySearchMove(this.board,m);
        const sc=this._minimax(s,3,-Infinity,Infinity,false,ns.cr,ns.ep,deadline);
        if(sc>bs){bs=sc;bm=m;}
      }
      return bm;
    }
    // Master：迭代加深 + 3 秒预算。
    // 改进：① 上一层的最佳着法排到搜索序列首位，提高 α-β 剪枝率；
    //       ② 候选集随深度逐步放开，避免妙手被固定的 top20 永久截断。
    const deadline=Date.now()+3000;
    const ordered=this._orderMoves(this.board,[...all]);
    let bestMove=ordered[0], prevBest=null;
    for(let depth=1;depth<=6;depth++){
      if(Date.now()>deadline)break;
      // 第一层不裁剪：_orderMoves 只看吃子价值，安静的小子着法会排到很后面，
      // 固定 top-N 会把「立刻得子 / 唯一解」这类安静着法直接裁掉
      const limit = depth===1 ? ordered.length : (depth<=3 ? 30 : (depth<=5 ? 40 : ordered.length));
      const ord=ordered.slice(0,limit);
      if(prevBest){
        const i=ord.indexOf(prevBest);
        if(i>0){ord.splice(i,1);ord.unshift(prevBest);}
        else if(i<0){ord.pop();ord.unshift(prevBest);}   // 上一层最佳不在候选里 → 强制保留
      }
      let bm=ord[0],bs=-Infinity,searched=0;
      for(const m of ord){
        if(Date.now()>deadline)break;
        const ns=this._advanceState(this.board,m,cr0,ep0);
        const s=this._applySearchMove(this.board,m);
        const sc=this._minimax(s,depth,-Infinity,Infinity,false,ns.cr,ns.ep,deadline);
        if(sc>bs){bs=sc;bm=m;}
        searched++;
      }
      // 只有整层搜完才采纳：被超时截断的那一轮里，_minimax 对没展开的子树直接
      // 返回静态评估（等于「白吃子不还手」的乐观值），用它覆盖上一层结果会选出坏棋。
      // depth 1 例外 —— 它是唯一的保底，必须采纳。
      if(searched===ord.length || depth===1){bestMove=bm;prevBest=bm;}
    }
    return bestMove;
  }

  // ── GAME ACTIONS ──
  handleClick(mx, my) {
    if (this.gameOver || this.aiThinking || this.promotionPending) return;
    if (this.multiplayer && this.currentTurn !== (this.mySide === 'white' ? IC_WHITE : IC_BLACK)) return;
    const cs = this.cellSize, px = this.padX, py = this.padY;
    const col = Math.round((mx - px - cs/2) / cs);
    const row = Math.round((my - py - cs/2) / cs);
    if (row < 0 || row >= 8 || col < 0 || col >= 8) return;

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
      if (piece.type === IC_PAWN && move.toRow === promoRow) {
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
    const { boardBefore, captured, oldCastling, oldEnPassant } = this._applyMove(move, piece);
    if (captured) {
      if (this.currentTurn === IC_WHITE) this.capturedByWhite.push(captured);
      else this.capturedByBlack.push(captured);
    }
    this.moveHistory.push({ move, captured, boardBefore, oldCastling, oldEnPassant });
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
      const { boardBefore, captured, oldCastling, oldEnPassant } = this._applyMove(move, piece);
      if (captured) this.capturedByBlack.push(captured);
      this.moveHistory.push({ move, captured, boardBefore, oldCastling, oldEnPassant });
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

  // 局面指纹：行棋方 + 全部棋子 + 易位权 + 吃过路兵目标格
  _positionKey() {
    let s = this.currentTurn + '|';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = this.board[r][c];
        s += p ? (p.side * 7 + p.type) + ',' : '.';
      }
    }
    const cr = this.castlingRights;
    s += '|' + (cr.wK ? 1 : 0) + (cr.wQ ? 1 : 0) + (cr.bK ? 1 : 0) + (cr.bQ ? 1 : 0);
    if (this.enPassantTarget) s += '|' + this.enPassantTarget.row + ',' + this.enPassantTarget.col;
    return s;
  }

  _trackPosition() {
    if (!this._posKeys) this._posKeys = [];
    this._posKeys.push(this._positionKey());
  }

  // 同一局面出现三次 → 判和
  _threefold() {
    const h = this._posKeys || [];
    if (h.length < 3) return false;
    const last = h[h.length - 1];
    let same = 0;
    for (const x of h) if (x === last) same++;
    return same >= 3;
  }

  // 距上次吃子或兵移动过了多少个半回合（50 回合规则 = 100 半回合）
  _halfmoveClock() {
    let n = 0;
    for (let i = this.moveHistory.length - 1; i >= 0; i--) {
      const e = this.moveHistory[i];
      if (!e || !e.move) break;
      if (e.captured) break;
      const piece = e.boardBefore ? e.boardBefore[e.move.fromRow][e.move.fromCol] : null;
      if (piece && piece.type === IC_PAWN) break;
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
    const { boardBefore, captured, oldCastling, oldEnPassant } = this._applyMove(match, piece);
    if (captured) {
      if (this.currentTurn === IC_WHITE) this.capturedByWhite.push(captured);
      else this.capturedByBlack.push(captured);
    }
    this.moveHistory.push({ move: match, captured, boardBefore, oldCastling, oldEnPassant });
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
      this.board = e.boardBefore;
      if (e.oldCastling) this.castlingRights = e.oldCastling;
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
        ctx.fillStyle = 'rgba(255, 200, 50, 0.35)';
        ctx.fillRect(px + c * cs, py + r * cs, cs, cs);
      }
    }

    // Check highlight
    if (!this.gameOver && this._isInCheck(this.board, this.currentTurn)) {
      const kp = this._findKing(this.board, this.currentTurn);
      if (kp) {
        ctx.fillStyle = 'rgba(255, 50, 50, 0.5)';
        ctx.fillRect(px + kp.col * cs, py + kp.row * cs, cs, cs);
      }
    }

    // Valid moves
    for (const m of this.validMoves) {
      const x = px + m.toCol * cs + cs/2, y = py + m.toRow * cs + cs/2;
      if (this.board[m.toRow][m.toCol]) {
        ctx.beginPath(); ctx.arc(x, y, this.pieceR + 4, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(220,50,50,0.7)'; ctx.lineWidth = 3; ctx.setLineDash([4,3]); ctx.stroke(); ctx.setLineDash([]);
      } else {
        ctx.beginPath(); ctx.arc(x, y, this.pieceR * 0.22, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,180,80,0.6)'; ctx.fill();
      }
    }

    // Selected piece
    if (this.selectedPiece) {
      const x = px + this.selectedPiece.col * cs, y = py + this.selectedPiece.row * cs;
      ctx.fillStyle = 'rgba(255,215,0,0.4)'; ctx.fillRect(x, y, cs, cs);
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
    // 扁平棋子：实心 + 细描边，去掉投影与径向渐变
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = isWhite ? '#fbfbf8' : '#242424'; ctx.fill();
    ctx.strokeStyle = isWhite ? 'rgba(0,0,0,.28)' : '#000';
    ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = isWhite ? '#8b3a2a' : '#d8e2ec';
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
    document.getElementById('icDiffGroup').addEventListener('click', function(e) {
      const btn = e.target.closest('.diff-btn');
      if (!btn) return;
      if (self.multiplayer) return;   // 联机中换难度会重开本地棋盘，破坏房间状态
      this.querySelectorAll('.diff-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      self.difficulty = parseInt(btn.dataset.diff);
      saveDifficulty('chess', self.difficulty);
      if (self.moveHistory.length > 0) self.newGame();
    });
  }

  getCapturedHTML() {
    const sortP = p => [...p].sort((a,b)=>IC_VALUES[b.type]-IC_VALUES[a.type]);
    const toHTML = (arr, cls) => sortP(arr).map(p => `<span class="${cls}">${this._getPieceChar(p.type, p.side)}</span>`).join('') || '<span class="empty-hint">暂无</span>';
    return `<div class="captured-group"><div class="captured-label"><span class="dot red-dot"></span> 白方吃子</div>
      <div class="captured-intl">${toHTML(this.capturedByWhite, 'captured-piece black-piece')}</div></div>
      <div class="captured-group"><div class="captured-label"><span class="dot black-dot"></span> 黑方吃子</div>
      <div class="captured-intl">${toHTML(this.capturedByBlack, 'captured-piece red-piece')}</div></div>`;
  }

  getStatusText() {
    if (this.gameOver) return this.gameResult;
    if (this.aiThinking) return '电脑思考中…';
    if (this.selectedPiece) return '请点击目标位置走棋';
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
    this.board = e.boardBefore;
    if (e.oldCastling) this.castlingRights = e.oldCastling;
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

