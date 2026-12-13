/* ===============================================================
   js/core/anim.js
   核心 · 动画引擎
   目前只保留「落子脉冲」一种动画 —— 早期的滑块 / 轨迹动画（animateSlide /
   animateTrail / animateMove / animateAIMove 及其绘制函数）没有任何调用方，
   各棋种统一走 animatePulse，已整体移除。
   =============================================================== */

// ═══════════════════════════════════════════════════════
//  ANIMATION SYSTEM
// ═══════════════════════════════════════════════════════

const animations = [];
let animFrameId = null;
let currentRenderFn = null; // called each animation frame

function startAnimLoop() {
  if (animFrameId) return;
  function loop(ts) {
    try {
      // Remove finished animations
      for (let i = animations.length - 1; i >= 0; i--) {
        const a = animations[i];
        a.elapsed = ts - a.startTime;
        a.progress = Math.min(1, a.elapsed / a.duration);
        if (a.progress >= 1) animations.splice(i, 1);
      }

      if (currentRenderFn) {
        try { currentRenderFn(); } catch(e) { console.error('Render error:', e); }
      }

      // Draw each active animation
      for (const a of animations) {
        try {
          if (a.type === 'pulse') drawPulseAnim(a);
        } catch(e) { console.error('Anim draw error:', e); }
      }
    } catch(e) {
      console.error('Animation loop error:', e);
    }

    if (animations.length > 0) {
      animFrameId = requestAnimationFrame(loop);
    } else {
      animFrameId = null;
      if (currentRenderFn) {
        try { currentRenderFn(); } catch(e) { console.error('Final render error:', e); }
      }
    }
  }
  animFrameId = requestAnimationFrame(loop);
}

function drawPulseAnim(a) {
  const alpha = 1 - a.progress;
  const r = a.radius * (1 + a.progress * 1.8);
  ctx.save();
  ctx.globalAlpha = alpha * 0.7;
  ctx.beginPath();
  ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
  ctx.fillStyle = a.color;
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
  ctx.strokeStyle = a.color;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

// Public animation API
function animatePulse(x, y, color = 'rgba(255,200,80,0.8)', radius = 10, duration = 700) {
  animations.push({ type: 'pulse', x, y, color, radius, duration, startTime: performance.now(), progress: 0 });
  startAnimLoop();
}

function hasActiveAnimations() {
  return animations.length > 0;
}
