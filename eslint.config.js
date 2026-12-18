// ESLint 扁平配置（ESLint 9+）
const js = require('@eslint/js');
const globals = require('globals');

// 经典脚本之间共享的全局（无模块边界，跨文件引用）。声明在 A 文件、消费在 B 文件，
// 对单文件 lint 来说就是「定义但未使用」，所以在 varsIgnorePattern 里放行。
const SHARED_GLOBALS = [
  // core/framework.js
  'canvas', 'ctx', 'getBoardXY', 'getDPR', 'setupCanvas', 'availableBoardSize',
  'themeColors', 'invalidateThemeCache', 'ASSET_VERSION', 'assetUrl', 'pickNearest',
  'showMoveHints',
  // core/dialog.js
  'Dialog',
  // core/pointer.js
  'BoardInput',
  // core/assist.js
  'Guide', 'RULES',
  // core/clock.js
  'LocalClock',
  // core/a11y.js
  'A11y',
  // core/recover.js
  'GameRecovery', 'GAME_LABELS',
  // core/record.js
  'ReplayIO',
  // core/net-status.js
  'NetStatus',
  // core/theme.js
  'BOARD_THEMES',
  // core/prefs.js
  'PREF_PREFIX', 'prefGet', 'prefSet', 'DIFF_LABELS', 'loadDifficulty', 'saveDifficulty',
  'diffButtonsHTML', 'GO_SIZES', 'loadBoardSize', 'saveBoardSize', 'sizeButtonsHTML',
  // core/anim.js
  'animations', 'animFrameId', 'currentRenderFn', 'startAnimLoop',
  'drawPulseAnim', 'animatePulse', 'hasActiveAnimations',
  // core/platform.js
  'activeGame', 'activeGameId', 'gameInstances', 'registerGame', 'switchGame',
  'updateSidePanel', 'updateUI', 'updateMoveLog', 'clearMoveLog',
  // core/events.js
  'reviewStep', 'reviewJump', 'updateReviewUI',
  // core/sound.js
  'Sound', 'soundForMove', 'audioCtx', 'tone',
  // ai/search.js
  'AISearch',
  // ai/engine.js
  'AIEngine',
  // ai/worker.js
  'registerWorkerGame',
  // net/multiplayer.js
  'multiplayerMode', 'mp', 'MultiplayerManager', 'getPlayerId', 'boardHash', 'fmtClock',
  'getMPPanelHTML', 'updateMPPanel', 'renderClocks', 'getMPSideLabel', 'setGameTurn',
  // games/*
  'ccPieceChar', 'ChineseChessGame', 'GomokuGame', 'ChessGame', 'GoGame',
];

// ESLint 要求 varsIgnorePattern 是字符串（正则源码），不能直接传 RegExp 对象
const sharedGlobalsPattern = `^(${SHARED_GLOBALS.join('|')})$`;

module.exports = [
  {
    // 本地临时脚本（.gitignore 里，不入库）不参与 lint
    ignores: [
      'node_modules/**', 'dist/**', 'out/**', 'docs/**',
      'create-deploy-doc.js', 'create-resume-doc.js', 'create-doc.js',
      'test.js', '_*.js', '_*.html', '_*.css',
    ],
  },
  js.configs.recommended,
  {
    // 服务端、Electron 入口与本配置文件：CommonJS
    files: ['server.js', 'rules-engine.js', 'main.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      'no-console': 'off',
    },
  },
  {
    // 前端：经典脚本（非模块）。平台层 / 联机层 / 棋种之间靠全局变量互相引用
    // （activeGame / mp / AIEngine / getBoardXY / updateUI …），逐个声明只会制造噪音，
    // 因此关掉 no-undef；跨文件共享的全局在 varsIgnorePattern 里放行，
    // 其余未使用变量仍然会报出来（用来抓真正的死代码）。
    files: ['public/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.worker },
    },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: sharedGlobalsPattern }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-console': 'off',
    },
  },
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_' }],
    },
  },
];
