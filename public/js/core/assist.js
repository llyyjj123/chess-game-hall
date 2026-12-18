/* ===============================================================
   js/core/assist.js
   对局辅助与新手引导
   - 落点提示开关（pref hint:moves）
   - 落子确认开关（pref confirm:move：auto / 1 / 0，小屏自动开）
   - 规则速查弹窗
   - 首次进入的三步轻引导（pref guide:done，看过一次就不再出现）
   =============================================================== */

const RULES = {
  'chinese-chess': [
    '马走「日」，且不能越过「马腿」',
    '象走「田」，不能过河，田心有子则不能飞',
    '车走直线，可吃子',
    '炮直走如车，吃子必须隔一个子（炮架）',
    '兵卒未过河只能前进，过河后可左右移动',
    '士不出九宫；将帅不能照面',
    '被将军必须应将；无子可动判负',
  ],
  gomoku: [
    '黑方先行，双方轮流在交叉点落子',
    '横、竖、斜任意方向连成五子即获胜',
    '棋盘下满仍未分胜负判平局',
  ],
  chess: [
    '王走一格；车走直线；象走斜线；后直斜皆可',
    '马走「日」且不蹩腿；兵直走、斜吃',
    '兵到底线必须升变（后 / 车 / 象 / 马）',
    '王车易位；吃过路兵',
    '被将军必须应将；无路可走时：将死判负，逼和判平',
  ],
  go: [
    '黑方先行，落子在交叉点',
    '一块棋没有气就被提掉；不能自杀',
    '打劫：不能立刻回提刚被提掉的那一点',
    '两次停着即终局，白贴 6.5 目',
  ],
};

const Guide = (() => {
  const STEPS = {
    select: [
      '第 1 步：点击己方棋子',
      '第 2 步：圆点是可以走的位置，红圈是可以吃的子',
      '第 3 步：点击目标位置完成走棋',
    ],
    place: [
      '第 1 步：点击棋盘交叉点落子',
      '第 2 步：黑方先行，双方轮流',
      '第 3 步：连成五子（围棋为围空多者）获胜',
    ],
  };
  let idx = 0;

  function card() {
    return document.getElementById('guideCard');
  }

  function steps() {
    const mode = (typeof activeGame !== 'undefined' && activeGame && activeGame.pointerMode) || 'select';
    return STEPS[mode] || STEPS.select;
  }

  function render() {
    const c = card();
    if (!c) return;
    const list = steps();
    const stepEl = document.getElementById('guideStep');
    const nextEl = document.getElementById('guideNext');
    if (stepEl) stepEl.textContent = list[Math.min(idx, list.length - 1)];
    if (nextEl) nextEl.textContent = idx >= list.length - 1 ? '知道了' : '下一步';
    c.hidden = false;
  }

  function hide() {
    const c = card();
    if (c) c.hidden = true;
  }

  function finish() {
    prefSet('guide:done', '1');
    hide();
  }

  function start() {
    if (prefGet('guide:done', '0') === '1') return;
    idx = 0;
    render();
  }

  function next() {
    const list = steps();
    if (idx >= list.length - 1) { finish(); return; }
    idx += 1;
    render();
  }

  // 切换棋种时若引导还开着，同步成对应玩法
  function refresh() {
    const c = card();
    if (c && !c.hidden) { idx = 0; render(); }
  }

  function showRules() {
    const list = RULES[activeGameId] || [];
    if (!list.length) return;
    const title = '规则速查 · ' + (GAME_LABELS[activeGameId] || '');
    Dialog.alert(list.map((s, i) => (i + 1) + '. ' + s).join('\n'), { title, okText: '知道了' });
  }

  return { start, next, finish, refresh, hide, showRules };
})();

/* ── 辅助开关（面板里的小按钮） ── */
(function () {
  const hintBtn = document.getElementById('btnHint');
  const confirmBtn = document.getElementById('btnConfirm');
  const clockBtn = document.getElementById('btnClock');
  const rulesBtn = document.getElementById('btnRules');
  const skipBtn = document.getElementById('guideSkip');
  const nextBtn = document.getElementById('guideNext');

  function redraw() {
    if (typeof activeGame !== 'undefined' && activeGame && activeGame.render) activeGame.render();
  }

  function syncHint() {
    if (!hintBtn) return;
    const on = prefGet('hint:moves', '1') !== '0';
    hintBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    hintBtn.textContent = on ? '落点提示 · 开' : '落点提示 · 关';
  }

  const CONFIRM_CYCLE = ['auto', '1', '0'];
  const CONFIRM_LABEL = { auto: '落子确认 · 自动', '1': '落子确认 · 开', '0': '落子确认 · 关' };

  function syncConfirm() {
    if (!confirmBtn) return;
    const v = prefGet('confirm:move', 'auto');
    confirmBtn.setAttribute('aria-pressed', v !== '0' ? 'true' : 'false');
    confirmBtn.textContent = CONFIRM_LABEL[v] || CONFIRM_LABEL.auto;
  }

  function syncClock() {
    if (!clockBtn) return;
    const on = prefGet('clock:local', '1') !== '0';
    clockBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    clockBtn.textContent = on ? '计时 · 开' : '计时 · 关';
  }

  if (hintBtn) {
    hintBtn.addEventListener('click', () => {
      prefSet('hint:moves', prefGet('hint:moves', '1') !== '0' ? '0' : '1');
      syncHint();
      redraw();
    });
  }
  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      const cur = prefGet('confirm:move', 'auto');
      prefSet('confirm:move', CONFIRM_CYCLE[(CONFIRM_CYCLE.indexOf(cur) + 1) % CONFIRM_CYCLE.length]);
      syncConfirm();
    });
  }
  if (rulesBtn) rulesBtn.addEventListener('click', () => Guide.showRules());
  if (clockBtn) {
    clockBtn.addEventListener('click', () => {
      prefSet('clock:local', prefGet('clock:local', '1') !== '0' ? '0' : '1');
      syncClock();
      if (typeof LocalClock !== 'undefined') LocalClock.render();
    });
  }
  if (skipBtn) skipBtn.addEventListener('click', () => Guide.finish());
  if (nextBtn) nextBtn.addEventListener('click', () => Guide.next());

  syncHint();
  syncConfirm();
  syncClock();
})();
