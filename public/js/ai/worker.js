/* ===============================================================
   AI 搜索线程 · 在 Worker 里跑，主线程零阻塞
   棋种脚本按需 importScripts：只拉当前要搜索的那个棋种，
   四个棋种文件只定义常量和类（加载期不碰 DOM），可以直接 importScripts；
   搜索用到的方法全是纯棋盘逻辑，不依赖 canvas / updateUI 等平台层。
   =============================================================== */

// 与 core/framework.js 的 ASSET_VERSION 保持一致（Worker 访问不到主线程全局），改一处要同步另一处
const ASSET_VERSION = '2.4.0';
function assetUrl(p) {
  return p + (p.indexOf('?') >= 0 ? '&' : '?') + 'v=' + ASSET_VERSION;
}

importScripts(assetUrl('../ai/search.js'));

const GAME_FILES = {
  'chinese-chess': '../games/chinese-chess.js',
  'gomoku': '../games/gomoku.js',
  'chess': '../games/chess.js',
  'go': '../games/go.js',
};

// 棋种脚本末尾会调用 registerWorkerGame() 自行登记
const CTORS = {};
function registerWorkerGame(id, Ctor) {
  CTORS[id] = Ctor;
}

// 每个棋种复用同一个实例：每次请求都会把完整局面状态覆盖上去
const instances = {};

self.onmessage = (e) => {
  const { searchId, gameId, state } = e.data || {};
  try {
    if (!CTORS[gameId]) {
      const file = GAME_FILES[gameId];
      if (!file) throw new Error('未知棋种: ' + gameId);
      importScripts(assetUrl(file));
    }
    const Ctor = CTORS[gameId];
    if (!Ctor) throw new Error('棋种脚本未登记: ' + gameId);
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
