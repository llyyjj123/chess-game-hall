'use strict';
/* 测试辅助：把 public/js 的经典脚本装进 vm 上下文（带 DOM 桩），
   这样规则引擎与 AI 可以在 Node 里直接跑，不需要浏览器。 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const JS_DIR = path.join(ROOT, 'public', 'js');

// 与 public/index.html 的加载顺序保持一致
const FILES = [
  'core/framework.js',
  'core/prefs.js',
  'core/sound.js',
  'core/anim.js',
  'core/dialog.js',
  'core/platform.js',
  'core/events.js',
  'core/pointer.js',
  'core/assist.js',
  'core/clock.js',
  'core/recover.js',
  'core/record.js',
  'core/net-status.js',
  'core/a11y.js',
  'core/theme.js',
  'ai/search.js',
  'ai/engine.js',
  'net/multiplayer.js',
  'games/chinese-chess.js',
  'games/gomoku.js',
  'games/chess.js',
  'games/go.js',
  'main.js',
];

// 画布上下文：任何方法调用都吞掉
const ctxStub = new Proxy(
  {},
  {
    get: (t, p) => {
      if (p === 'createLinearGradient' || p === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      return typeof p === 'string' ? () => {} : undefined;
    },
    set: () => true,
  }
);

function element() {
  return {
    style: {},
    dataset: {},
    innerHTML: '',
    textContent: '',
    children: [],
    width: 600,
    height: 600,
    scrollTop: 0,
    scrollHeight: 0,
    lastChild: null,
    onclick: null,
    disabled: false,
    hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    removeChild() {},
    // 辅助开关 / 对话框 / 确认条都会用到这些 DOM 方法，桩里必须补齐
    setAttribute() {},
    getAttribute: () => null,
    removeAttribute() {},
    remove() {},
    focus() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => ({ clientWidth: 800 }),
    getContext: () => ctxStub,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
  };
}

function createSandbox() {
  const store = {};
  return {
    console,
    Math,
    Date,
    JSON,
    Array,
    Object,
    Set,
    Map,
    Promise,
    Error,
    TypeError,
    Infinity,
    NaN,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
    },
    getComputedStyle: () => ({ getPropertyValue: () => '#888888' }),
    window: {
      innerWidth: 1280,
      innerHeight: 900,
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false }),
      addEventListener() {},
    },
    document: {
      getElementById: () => element(),
      querySelector: () => element(),
      querySelectorAll: () => [],
      createElement: () => element(),
      addEventListener() {},
      removeEventListener() {},
      documentElement: { dataset: {} },
    },
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    io: () => ({ on() {}, emit() {} }),
    alert: () => {},
    confirm: () => false,
  };
}

// 加载前端脚本，返回 { ctx, instances }
function loadFrontend() {
  const sandbox = createSandbox();
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const f of FILES) {
    vm.runInContext(fs.readFileSync(path.join(JS_DIR, f), 'utf8'), ctx, { filename: f });
  }
  return { ctx, sandbox, instances: vm.runInContext('gameInstances', ctx) };
}

// 模拟 Worker 环境加载 ai/worker.js，返回 { send, Ctor }
function loadWorker() {
  const sandbox = { console, Math, Date, JSON, Array, Object, Set, Map, Infinity, NaN };
  const posted = [];
  sandbox.postMessage = (m) => posted.push(m);
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  sandbox.importScripts = (...paths) => {
    for (const p of paths) {
      // 资源 URL 带 ?v= 版本串，先去掉查询串再落到磁盘路径
      const file = path.join(JS_DIR, p.replace('../', '').split('?')[0]);
      vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: p });
    }
  };
  vm.runInContext(fs.readFileSync(path.join(JS_DIR, 'ai/worker.js'), 'utf8'), ctx, {
    filename: 'ai/worker.js',
  });
  // worker.js 现在只预载 search.js，棋种脚本改为按需 importScripts；
  // 测试里直接把四个棋种装进上下文，保持 Ctor() 可用
  sandbox.importScripts(
    '../games/chinese-chess.js',
    '../games/gomoku.js',
    '../games/chess.js',
    '../games/go.js'
  );
  return {
    send(data) {
      posted.length = 0;
      sandbox.onmessage({ data });
      return posted[0];
    },
    Ctor: (name) => vm.runInContext(name, ctx),
  };
}

module.exports = { loadFrontend, loadWorker, JS_DIR, ROOT };
