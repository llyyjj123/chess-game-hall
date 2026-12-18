/* ===============================================================
   js/ai/engine.js
   AI 调度 · 搜索放到 Web Worker，主线程不阻塞
   失败时 reject，由各棋种的 _scheduleAI 回退到同步搜索（保持原有可用性）。
   =============================================================== */

// 注意：全局名用 AIEngine 而不是 AI —— 浏览器里 AI 已是内置全局（Chrome 的内置 AI API），
// 用 const AI 声明会与它冲突（ESLint no-redeclare 报错；若该全局不可配置还会直接 SyntaxError）。
const AIEngine = (() => {
  let worker = null;
  let workerBroken = false;   // Worker 脚本加载失败 / 运行时崩溃 → 永久回退同步
  let seq = 0;
  let pending = null;         // { id, resolve, reject, timer }

  function spawn() {
    try {
      const w = new Worker(assetUrl('js/ai/worker.js'));
      w.onmessage = (e) => {
        const { searchId, move, error } = (e && e.data) || {};
        if (!pending || pending.id !== searchId) return;   // 过期结果直接丢弃
        const p = pending;
        pending = null;
        clearTimeout(p.timer);
        if (error) p.reject(new Error(error));
        else p.resolve(move);
      };
      w.onerror = (e) => {
        console.warn('[AI] Worker 不可用，回退同步搜索：', e && e.message);
        workerBroken = true;
        if (worker) { worker.terminate(); worker = null; }
        if (pending) {
          const p = pending;
          pending = null;
          clearTimeout(p.timer);
          p.reject(new Error('worker-error'));
        }
      };
      return w;
    } catch {
      workerBroken = true;
      return null;
    }
  }

  // 发起一次搜索。同一时刻只允许一次 —— 新的请求会取消旧的。
  // 返回 Promise<move>；Worker 不可用 / 超时 / 被取消时 reject。
  function search(gameId, state, timeoutMs = 10000) {
    if (workerBroken) return Promise.reject(new Error('worker-unavailable'));
    if (!worker) worker = spawn();
    if (!worker) return Promise.reject(new Error('worker-unavailable'));
    if (pending) cancel();

    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending || pending.id !== id) return;
        pending = null;
        // 同步搜索没法中途打断，只能销毁 Worker 重建
        if (worker) { worker.terminate(); worker = null; }
        reject(new Error('timeout'));
      }, timeoutMs);
      pending = { id, resolve, reject, timer };
      worker.postMessage({ searchId: id, gameId, state });
    });
  }

  // 取消当前搜索（切棋种 / 新开局 / 悔棋时调用）。空闲时是 no-op，不重建 Worker。
  function cancel() {
    if (!pending) return;
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    if (worker) { worker.terminate(); worker = null; }
    p.reject(new Error('AI_CANCELLED'));
  }

  function isCancelled(err) { return !!err && err.message === 'AI_CANCELLED'; }

  return {
    search,
    cancel,
    isCancelled,
    get busy() { return !!pending; },
  };
})();
