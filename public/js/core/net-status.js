/* ===============================================================
   js/core/net-status.js
   网络状态条 · 浏览器离线 / 在线 + Socket 断线提示
   顶部常驻一条，不打断对局；socket 层的断线提示由 net/multiplayer.js 调用 show()。
   =============================================================== */

const NetStatus = (() => {
  function node() {
    return document.getElementById('netBanner');
  }

  function show(text, kind) {
    const n = node();
    if (!n) return;
    n.textContent = text;
    n.className = 'net-banner' + (kind ? ' is-' + kind : '');
    n.hidden = false;
  }

  function hide() {
    const n = node();
    if (n) n.hidden = true;
  }

  const OFFLINE_TEXT = '网络已断开，对局状态已保存在本地';

  // 联机与单机的离线语义不同：联机是重连并由服务端重放，单机才靠本地快照
  function offlineText() {
    if (typeof mp !== 'undefined' && mp) {
      if (mp.spectating) return '网络已断开，正在重连观战…';
      if (mp.roomId) return '网络已断开，正在尝试重连…（对局保存在服务器）';
    }
    return OFFLINE_TEXT;
  }

  window.addEventListener('offline', () => show(offlineText(), 'warn'));
  window.addEventListener('online', () => {
    show('网络已恢复', 'ok');
    setTimeout(hide, 2500);
  });
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    show(offlineText(), 'warn');
  }

  return { show, hide };
})();
