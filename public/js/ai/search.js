/* ===============================================================
   js/ai/search.js
   AI 搜索公共部件 · Zobrist 键 / 置换表
   象棋与国际象棋共用。纯数据与算术，不碰 DOM，可直接 importScripts。
   =============================================================== */

const AISearch = (() => {
  // 杀棋分：|score| 超过 MATE_BOUND 就认为「算到杀棋」，
  // 存表前要按 ply 修正（同一杀棋在更深一层被发现，分数应更小）
  const MATE = 99999;
  const MATE_BOUND = 90000;

  const TT_EXACT = 0, TT_LOWER = 1, TT_UPPER = 2;

  // xorshift32 生成可复现的随机键（固定种子 → 同一局面永远同一个键）
  function makeKeys(n) {
    const hi = new Int32Array(n), lo = new Int32Array(n);
    let s = 0x1f123bb5;
    for (let i = 0; i < n; i++) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      lo[i] = s | 0;
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      hi[i] = s | 0;
    }
    return { hi, lo };
  }

  // 置换表：命中即复用整棵子树，同一局面不必重算。
  // 键用两个 32 位整数拼成 64 位 —— 单 32 位键在百万节点量级会出现碰撞，
  // 碰撞会让 AI 采信错误分数，比少搜一层严重得多。
  class TranspositionTable {
    constructor(size) {
      this.mask = size - 1;
      this.keyHi = new Int32Array(size);
      this.keyLo = new Int32Array(size);
      this.depth = new Int8Array(size);      // 存 depth+1，0 表示空槽
      this.flag = new Uint8Array(size);
      this.score = new Int32Array(size);
      this.move = new Int32Array(size);
      // 命中结果放这里，避免每个节点 new 对象
      this.hitDepth = 0; this.hitFlag = 0; this.hitScore = 0; this.hitMove = -1;
    }

    clear() { this.depth.fill(0); }

    // 命中时把条目写进 hit* 字段并返回 true
    probe(hi, lo) {
      const i = lo & this.mask;
      const d = this.depth[i];
      if (d === 0 || this.keyHi[i] !== hi || this.keyLo[i] !== lo) return false;
      this.hitDepth = d - 1;
      this.hitFlag = this.flag[i];
      this.hitScore = this.score[i];
      this.hitMove = this.move[i];
      return true;
    }

    store(hi, lo, depth, flag, score, move) {
      const i = lo & this.mask;
      const cur = this.depth[i];
      // 同一局面已有更深的条目时不覆盖（更深的结论更可信）
      if (cur !== 0 && this.keyHi[i] === hi && this.keyLo[i] === lo && cur - 1 > depth) return;
      this.keyHi[i] = hi;
      this.keyLo[i] = lo;
      this.depth[i] = depth + 1;
      this.flag[i] = flag;
      this.score[i] = score;
      this.move[i] = move;
    }
  }

  // 杀棋分相对根节点的深度修正
  function scoreToTT(score, ply) {
    if (score > MATE_BOUND) return score + ply;
    if (score < -MATE_BOUND) return score - ply;
    return score;
  }

  function scoreFromTT(score, ply) {
    if (score > MATE_BOUND) return score - ply;
    if (score < -MATE_BOUND) return score + ply;
    return score;
  }

  return { MATE, MATE_BOUND, TT_EXACT, TT_LOWER, TT_UPPER, makeKeys, TranspositionTable, scoreToTT, scoreFromTT };
})();
