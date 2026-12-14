/* ===============================================================
   js/ai/worker.js
   AI 搜索线程 · 在 Worker 里跑，主线程零阻塞
   四个棋种文件只定义常量和类（加载期不碰 DOM），可以直接 importScripts；
   搜索用到的方法全是纯棋盘逻辑，不依赖 canvas / updateUI 等平台层。
   =============================================================== */

importScripts(
  '../ai/search.js',
  '../games/chinese-chess.js',
  '../games/gomoku.js',
  '../games/chess.js',
  '../games/go.js'
);

const CTORS = {
  'chinese-chess': ChineseChessGame,
  'gomoku': GomokuGame,
  'chess': ChessGame,
  'go': GoGame,
};

// 每个棋种复用同一个实例：每次请求都会把完整局面状态覆盖上去
const instances = {};

self.onmessage = (e) => {
  const { searchId, gameId, state } = e.data || {};
  try {
    const Ctor = CTORS[gameId];
    if (!Ctor) throw new Error('未知棋种: ' + gameId);
    const inst = instances[gameId] || (instances[gameId] = new Ctor(null, null));
    Object.assign(inst, state);
    // 围棋 AI 只读 moveHistory.length，不必把整条历史传进来
    if (gameId === 'go' && typeof state.historyLen === 'number') {
      inst.moveHistory = new Array(state.historyLen);
    }
    const move = inst._getAIMove();
    self.postMessage({ searchId, move });
  } catch (err) {
    self.postMessage({ searchId, error: String((err && err.message) || err) });
  }
};
