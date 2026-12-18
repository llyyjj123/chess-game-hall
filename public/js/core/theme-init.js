/* 主题初始化 · 必须同步执行（放在 <head> 里、样式表之前），避免刷新闪白。
   原先是 index.html 里的内联脚本 —— 内联脚本会被 CSP script-src 'self' 拦掉，
   所以抽成独立文件（<head> 里的普通 <script> 同样同步阻塞，效果一致）。 */

try {
  var t = localStorage.getItem('chess-theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches)
    document.documentElement.dataset.theme = 'light';
  // 棋盘主题与界面主题互相独立，同样提前落到 <html data-board>
  var b = localStorage.getItem('chess-board');
  if (b === 'wood' || b === 'modern' || b === 'night') document.documentElement.dataset.board = b;
  // 高对比度模式：用户手动设过以用户为准；没设过则跟随系统 prefers-contrast
  var c = localStorage.getItem('chess-contrast');
  if (c === 'high') document.documentElement.dataset.contrast = 'high';
  else if (c !== 'normal' && window.matchMedia && window.matchMedia('(prefers-contrast: more)').matches)
    document.documentElement.dataset.contrast = 'high';
} catch {}
