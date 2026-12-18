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

  window.addEventListener('offline', () => show(OFFLINE_TEXT, 'warn'));
  window.addEventListener('online', () => {
    show('网络已恢复', 'ok');
    setTimeout(hide, 2500);
  });
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    show(OFFLINE_TEXT, 'warn');
  }

  return { show, hide };
})();
