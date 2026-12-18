/* ===============================================================
   js/main.js
   入口 · 启动默认棋种
   棋种不再在这里静态注册：改由 core/platform.js 的 loadGameScript()
   在切换棋种时按需注入脚本，脚本加载完自行调用 registerGame()。
   =============================================================== */

// 围棋「停一手」按钮由 extraActions 动态渲染，用事件委托绑定。
// 注意不能写 activeGame instanceof GoGame —— 围棋脚本未加载时该类不存在，会直接 ReferenceError。
document.getElementById('extraActions').addEventListener('click', (e) => {
  if (e.target.id === 'btnPass' && activeGameId === 'go' && activeGame) {
    activeGame.pass();
  }
});

// 启动：分享链接 > 联机对局刷新恢复 > 单机快照恢复，三者按优先级走；首次访问给三步轻引导
requestAnimationFrame(async () => {
  const shared = typeof ReplayIO !== 'undefined' ? ReplayIO.readLocationShare() : null;
  if (shared) {
    try {
      await ReplayIO.openShare(shared);
    } catch (err) {
      if (ReplayIO.clearReplayHash) ReplayIO.clearReplayHash();
      await switchGame('chinese-chess');
      Dialog.alert('分享链接无法载入：' + (err && err.message ? err.message : err), { title: '载入棋谱失败' });
    }
  } else {
    const saved = typeof mp !== 'undefined' && mp.loadSavedSession ? mp.loadSavedSession() : null;
    let restored = false;
    if (saved) {
      const r = await mp.tryRestoreSession(saved);
      restored = !!(r && r.ok);
    }
    if (!restored) {
      await switchGame('chinese-chess');
      await GameRecovery.offer();
      if (saved) Dialog.toast('上一局联机对局已失效，已返回本地对局', { duration: 3200 });
    }
  }
  Guide.start();
});

console.log('🎮 棋类游戏大厅已就绪');
console.log('   🏯 象棋 | ⚫ 五子棋 | ♟️ 国际象棋 | 🌿 围棋');
console.log('   快捷键: N=新游戏 U=悔棋 Esc=取消选择');
