# 棋类游戏大厅

浏览器里玩的四合一棋类游戏 —— **中国象棋 · 五子棋 · 国际象棋 · 围棋**。

单机人机对战 + 联机对战 / 观战。原生 JavaScript，前端零框架零构建，AI 全部在浏览器本地运行。

![中国象棋 · 深色主题](docs/screenshots/xiangqi-dark.png)

---

## 目录

- [亮点速览](#亮点速览)
- [界面截图](#界面截图)
- [架构](#架构)
- [工程上的优点](#工程上的优点)
- [技术上的几个巧思](#技术上的几个巧思)
- [快速开始](#快速开始)
- [开发与测试](#开发与测试)
- [项目结构](#项目结构)
- [四个游戏与 AI](#四个游戏与-ai)
- [联机对战](#联机对战)
- [部署](#部署)
- [技术栈](#技术栈)
- [已知限制](#已知限制)

---

## 亮点速览

| | |
|---|---|
| 🎮 **四个完整棋种** | 不是简化版：象棋有长将判负与自然限着，国象有易位 / 吃过路兵 / 升变，围棋有打劫与贴目 |
| 🤖 **四档 AI，全部本地** | minimax + α-β + 静态搜索，不调用任何外部 API，无延迟无费用 |
| 🎨 **双主题 + 三套棋盘** | 界面深 / 浅两套，棋盘木质 / 现代 / 夜间三套，CSS 变量驱动，**画布也跟着变色** |
| ♿ **无障碍** | 高对比度模式（可手动切换 / 跟随系统）、棋盘键盘操作（方向键 + 回车）、读屏提示 |
| ⏱ **对局计时** | 联机倒计时，单机可选双方累计用时，统一显示在棋盘正上方 |
| 🔊 **音效零素材** | Web Audio 实时合成，仓库里没有任何音频文件 |
| ⏪ **复盘浏览** | ◀ ▶ 逐步回放整局，棋谱任意一手可直接点击跳转，← → 键翻页；观战者也可进入复盘（期间新着法回到实时后自动同步） |
| 📤 **棋谱导入导出** | 四棋种均支持导出文本棋谱、粘贴导入后自动进入复盘，也可生成分享链接直接载入（围棋分享链接带棋盘尺寸） |
| 🧠 **长局内存优化** | `moveHistory` 不再保存整盘克隆，复盘 / 悔棋按着法倒推；重复局面用 64 位 Zobrist 哈希 |
| 🧭 **辅助与引导** | 落点提示开关、落子确认（仅触屏 + 小格时自动开启，确认条位于棋盘下方不遮挡）、规则速查、首次进入三步轻引导 |
| 👆 **点选 + 拖拽落子** | pointer events 统一鼠标 / 触摸 / 手写笔，拖拽时有跟随棋子与目标格高亮；小屏触屏拖拽带 2× 放大镜辅助瞄准 |
| 🛟 **误刷新可恢复** | 单机每手写 localStorage 快照（24 小时内有效）；联机刷新后凭本地会话摘要 + 服务端全量着法重放自动恢复对局 |
| ⚖️ **子力差** | 象棋 / 国际象棋吃子区实时显示当前子力差（红方 +X / 白方 +X / 均势） |
| 🌐 **联机对战** | 服务端权威规则引擎逐手校验走法 + 局面指纹比对 + 断线重连 + 对局计时 |
| 👀 **观战模式** | 输入房间号即可作为只读第三人观战，中途加入回放已有棋谱，实时同步走子 / 计时 / 观战人数 |
| 📱 **响应式** | 手机 / 平板 / 桌面自适应，高分屏不发虚 |

---

## 界面截图

### 四个棋种

| 中国象棋 | 国际象棋 |
|---|---|
| ![中国象棋](docs/screenshots/xiangqi-dark.png) | ![国际象棋](docs/screenshots/chess.png) |

| 围棋 | 五子棋 |
|---|---|
| ![围棋](docs/screenshots/go.png) | ![五子棋](docs/screenshots/gomoku.png) |

### 深浅双主题

同一局面，一键切换。**棋盘与棋子也会跟着变色** —— 配色从 CSS 变量读取，不是写死在 Canvas 里。

| 深色 | 浅色 |
|---|---|
| ![深色主题](docs/screenshots/xiangqi-dark.png) | ![浅色主题](docs/screenshots/xiangqi-light.png) |

### 联机对战

房间码、双方计时（轮到方高亮、剩余不足 30 秒转红）、棋谱记录、复盘工具条。

![联机对战](docs/screenshots/multiplayer.png)

### 响应式

≤640px（手机竖屏）侧栏改为底部抽屉，棋盘吃满可用宽度；641–900px 与 901–1200px 分别有平板与窄桌面断点。

![响应式](docs/screenshots/mobile.png)

---

## 架构

![架构图](docs/architecture.svg)

设计上的核心取向：**单机模式的规则、AI、渲染全部在浏览器完成**，一个静态服务器就能托管；
联机模式启动 Node 服务端，负责房间与时钟、观战、断线 / 刷新重连，并通过无头 `vm` 复用前端四棋种规则代码构成**权威规则引擎**，逐手校验走法合法性并判定终局与胜方；双端局面指纹比对保留作为 L2 兜底。

---

## 工程上的优点

### 1. 前端零依赖、零构建

没有 webpack / vite / rollup，`package.json` 里也没有任何前端依赖。`public/` 下的文件改完刷新浏览器就能看到效果，
不需要等编译。

代价是不使用 ES Module —— 因为四个游戏类共享十余个可变全局状态，强转模块化等于重写一遍。
这里选择了「可读性够用 + 零风险」，用传统 `<script defer>` 按序加载。

首屏进一步做了按需加载与强缓存（实测）：

| | 首屏请求 | 首屏体积（gzip） |
|---|---|---|
| 平台层（core / ai / net / main + 合并后的 `app.css`） | 16 个 | 约 33 KB |
| 棋种脚本（四个，合计约 190 KB） | 切到哪个才注入哪个 | 象棋 15 KB / 五子棋 10 KB / 国象 20 KB / 围棋 12 KB |
| socket.io 客户端（156 KB） | 点「创建 / 加入 / 观战」才注入 | 约 37 KB |

资源 URL 统一带 `?v=`，服务端下发 `immutable` 强缓存，二次访问不再发协商请求。

### 2. AI 全部在浏览器本地运行

不调用任何外部 API。这意味着：

- **无网络延迟** —— AI 思考完全本地，不受网络影响
- **无 API 费用** —— 不产生任何调用成本
- **可离线** —— 单机模式只需要一个静态文件服务器
- **无隐私顾虑** —— 棋局数据不出浏览器

### 3. 音效不需要任何素材文件

一般项目做音效要打包一批 mp3/ogg，既占体积又有加载时机问题。
这里用 Web Audio API **实时合成**：落子是短促的三角波、吃子是两声下行、将军是急促双响、胜负是音阶。

```js
function tone(freq, dur, type, vol, delay, freqEnd) {
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);                       // 快起慢落的包络，避免爆音
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
```

### 4. 棋盘配色跟随主题

Canvas 里的颜色没法直接用 CSS 变量，常见做法是写死颜色，于是切主题时棋盘不变色、很割裂。
这里在 `render()` 时从 CSS 变量读色并**缓存**（因为动画期间 `render` 会逐帧调用，不能每次都 `getComputedStyle`），
切主题时再主动失效缓存：

```js
function themeColors() {
  if (_themeCache) return _themeCache;          // 逐帧调用，必须缓存
  const cs = getComputedStyle(document.documentElement);
  _themeCache = { boardBg: cs.getPropertyValue('--board-bg').trim(), /* ... */ };
  return _themeCache;
}
```

### 5. 高清屏适配

原实现直接把 CSS 像素写进 `canvas.width`，在 Retina / 手机上后备缓冲被拉伸，棋盘发虚。
现在按 `devicePixelRatio` 放大后备缓冲，再用 `setTransform` 把绘制坐标系拉回 CSS 像素 ——
**各游戏内部的绘制代码一行都不用改**：

```js
function setupCanvas(logicalW, logicalH) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width  = Math.round(logicalW * dpr);
  canvas.height = Math.round(logicalH * dpr);
  canvas.style.width  = logicalW + 'px';
  canvas.style.height = logicalH + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);      // 之后按 CSS 像素画即可
}
```

---

## 技术上的几个巧思

### 1. 服务端权威规则引擎 —— 规则只写一份，前后端共用

彻底的联机防作弊要靠服务端校验走法；常规做法是把四个游戏的规则在服务端重写一遍，
不仅工作量大，还会出现前后端规则不一致的隐患。

这里用 Node 的 `vm` 把前端四棋种规则脚本原样加载进无头沙箱（DOM / Canvas 用轻量桩屏蔽渲染），
每个房间持有一个无头对局实例，**规则代码只有一份**：

```js
const sandbox = { /* Math / Date / localStorage / DOM 桩 */ };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(gameFile, 'utf8'), sandbox);

const prep = room.rules.prepareMove(mySide, moveData);   // 服务端校验走法合法性
if (!prep.ok) return socket.emit('move-rejected', { reason: prep.reason, /* ... */ });
room.rules.commit(prep);                                 // 服务端落子并判定终局 / 胜方
```

非法走法在写入 `room.moves` / 推进 `seq` 之前就被拒绝；将死、连五、双停着点目、超时等终局由服务端判定。
客户端仍保留双端局面指纹比对作为 L2 兜底：每步走子后两端各自上报棋盘哈希，不一致即判定篡改或失步并终止对局。

### 2. 外向扫描的将军判定 —— 实测 3.55× 提速

判断「某方是否被将」的直觉写法是：扫描全盘找到所有敌子，看谁能吃到将。

```js
// 原实现
for (let r = 0; r < 10; r++) for (let c = 0; c < 9; c++) {
  const p = b[r][c];
  if (p && p.side === opp) {
    for (const m of this._getRawMoves(b, r, c)) {        // 为每个敌子生成全部走法
      if (m.toRow === kp.row && m.toCol === kp.col) return true;
    }
  }
}
```

而它被调用的频率是「每个候选走法一次」。于是生成一次合法走法 = **48 次全盘扫描 + 768 次敌子走法生成**。

改成**从将/帅向外扫描**后，计算量与棋盘大小无关：车看首个阻挡子、炮隔一子、马由对角反推蹩马腿、兵卒分方向。

实测结果（Node v22.22.2）：

| 指标 | 优化前 | 优化后 |
|---|---|---|
| `_allLegalMoves` | 273 µs | **77 µs** |
| `_isInCheck` 单次 | 2.066 µs | **0.183 µs** |
| `_getRawMoves` 调用次数 | 790 次 | **18 次** |
| 3 秒预算内可搜节点 | 10,972 | **38,963** |

正确性用**原实现做基准**验证：30 万随机局面 × 双方 = **60 万次判定，结果完全一致**
（其中 20.5% 判为被将，说明正例覆盖充分，不是空转通过）。

### 3. 静态搜索 —— 消除地平线效应

搜索到深度上限时直接静态评估会出问题：AI 算得到「下一层吃掉你一个马」，
却看不到「再下一层被反吃一个车」。表现就是**大师档也会送子**，而且是一眼能看出的那种。

修法是到深度上限后不立即返回，而是**继续只展开吃子着法**，直到局面平静：

```js
_minimax(b, depth, alpha, beta, isMax, side, deadline) {
  if (depth === 0) return this._quiesce(b, alpha, beta, isMax, side, deadline, 3);
  // ...
}

_quiesce(b, alpha, beta, isMax, side, deadline, qdepth) {
  const stand = this._evaluate(b, side);            // 先假设「不再吃子」的静态分
  if (qdepth <= 0) return stand;
  if (isMax) { if (stand >= beta) return beta; if (stand > alpha) alpha = stand; }
  else       { if (stand <= alpha) return alpha; if (stand < beta) beta = stand; }
  // 只取吃子着法，按被吃子价值降序展开……
}
```

### 4. 断线重连的宽限期 + 刷新恢复

原实现在 `disconnect` 时**立即销毁房间**，网络抖一下整局就没了。
现在对局中双方与等待中的房主都保留 `RECONNECT_MS`（默认 30 秒，可用环境变量配置）宽限期，
玩家凭 `roomId + playerId` 恢复席位（**错误的 playerId 无法顶替**）；断线时若轮到断线方还会暂停计时：

```js
room.disconnected = who;
socket.to(roomId).emit('opponent-offline', { graceMs: RECONNECT_MS });
room.graceTimer = setTimeout(() => { /* 超时才销毁并通知对手 */ }, RECONNECT_MS);
```

浏览器端还会把联机会话摘要（房间号 / 棋种 / 己方 / 棋盘尺寸）写入 `localStorage`：
刷新页面后在宽限期内自动以 `seq=0` 调用 `rejoin-room` 拉取全量着法，从空盘重放到最新局面并恢复计时与落子权。

### 5. 复盘浏览 —— 按着法倒推，不保存整盘快照

早期实现给 `moveHistory` 每手保存一份整盘 `boardBefore` 快照，长局内存占用随手数线性增长。
现在 `moveHistory` 只记录着法及倒推必需的最小信息（吃子 / 升变前棋子 / 易位权与过路兵 / 围棋被提子与劫点等），
复盘与悔棋都从实时盘面逐手倒推：

```js
setReviewPly(k) {
  if (!this._reviewLive) return;
  this._reviewPly = Math.max(0, Math.min(k, this.moveHistory.length));
  this.board = this._boardAt(this._reviewPly);   // 从 _reviewLive.board 倒推 k 手
  this.render();
}
```

渲染代码仍然只认 `this.board`，不用改动。观战者同样可进入复盘：复盘期间到达的实时着法先挂起，
回到「实时」或翻到末尾时一次性补放。象棋 / 国象的重复局面检测另改用 64 位 Zobrist 哈希
（`lo` / `hi` 两个 32 位整数），不再每步拼接整盘字符串。

### 6. 静态根隔离

`express.static` 传 `__dirname` 会把整个项目目录挂到公网 —— 源码、`package-lock.json`、
`node_modules` 依赖树、`.git` 元数据全部可下载。这是很常见的疏漏。

改成只托管 `public/` 后，上述内容都在静态根之外，一律 404。**顺带的好处**：`.git` 也在外面，
所以继续用 `git pull` 部署也不需要额外删除它。

```js
const PUBLIC_DIR = path.join(__dirname, 'public');
if (!fs.existsSync(PUBLIC_DIR)) { console.error('[FATAL] 找不到 public/ 目录'); process.exit(1); }
app.use(express.static(PUBLIC_DIR));
```

> 启动时的存在性检查是刻意加的：宁可快速失败，也不要静默地用空目录对外服务
> （那会表现为「页面 404 但服务正常」，很难排查）。

---

## 快速开始

需要 Node.js 18 或更高版本。

```bash
git clone https://github.com/llyyjj123/chess-game-hall.git
cd chess-game-hall
npm install
npm start
```

浏览器打开 <http://localhost:3000>。

> 端口可通过环境变量覆盖：`PORT=8080 npm start`
>
> **单机对战不依赖后端** —— 用任意静态服务器托管 `public/` 目录即可；
> 只有联机对战需要运行 `server.js` 与 `rules-engine.js`。

---

## 开发与测试

```bash
npm test         # Node 内置测试运行器：90 条用例，覆盖规则 / AI / 复盘悔棋 /
                 # 棋谱导入导出 / 权威规则引擎 / 联机协议（含观战与刷新恢复）
npm run lint     # ESLint
```

---

## 项目结构

```
.
├── server.js                 后端入口：静态托管 + Socket.IO 房间/校验/计时/观战
├── rules-engine.js           服务端权威规则引擎（无头 vm 复用四棋种规则代码）
├── tests/                    Node 内置测试：规则 / AI / 复盘悔棋 / 棋谱 / 权威引擎 / 联机协议
├── package.json
├── docs/                     README 用的截图与架构图
└── public/                   ← 静态资源根目录（唯一对外暴露的部分）
    ├── index.html
    ├── favicon.svg
    ├── css/
    │   └── app.css           样式合集：tokens → base → layout → components → responsive
    └── js/
        ├── main.js           入口：分享链接载入 / 联机刷新恢复 / 启动默认棋种
        ├── core/
        │   ├── framework.js  画布、DPR 适配、棋盘尺寸、主题取色、资源版本号
        │   ├── prefs.js      偏好持久化（难度 / 棋盘尺寸 / 音效）
        │   ├── sound.js      Web Audio 音效合成
        │   ├── theme.js      深浅主题切换
        │   ├── anim.js       动画引擎
        │   ├── dialog.js     应用内对话框与轻提示（替代原生 alert / confirm）
        │   ├── platform.js   游戏注册表、棋种按需加载、侧栏渲染
        │   ├── events.js     全局事件绑定、复盘浏览
        │   ├── pointer.js    棋盘输入层：pointer events、点选与拖拽落子、落子确认、键盘光标、触控放大镜
        │   ├── assist.js     落点提示 / 落子确认 / 计时开关、规则速查、新手引导
        │   ├── clock.js      单机对局计时（双方累计用时）
        │   ├── a11y.js       高对比度模式切换
        │   ├── recover.js    单机对局快照恢复 + beforeunload 离开保护
        │   ├── record.js     棋谱导入导出文本、分享链接（四棋种）
        │   └── net-status.js 网络状态条（离线 / 恢复 / Socket 断线）
        ├── ai/
        │   ├── search.js     Zobrist 键 / 置换表
        │   ├── engine.js     Worker 调度
        │   └── worker.js     搜索线程（棋种脚本按需 importScripts）
        ├── net/
        │   └── multiplayer.js  房间、走子、重连 / 刷新恢复、观战、计时（socket.io 客户端按需加载）
        └── games/            ← 首屏不加载，切到哪个棋种才注入哪个
            ├── chinese-chess.js
            ├── gomoku.js
            ├── chess.js
            └── go.js
```

**加载与缓存上的几个约定**：

- 首屏只加载平台层（`core/*`、`ai/search.js`、`ai/engine.js`、`net/*`、`main.js`），
  四个棋种脚本由 `platform.js` 的 `loadGameScript()` 按需注入，脚本末尾自行 `registerGame()`；
  socket.io 客户端（156KB）只在点「创建 / 加入 / 观战」时才注入
- 前端脚本用 `<script defer>` 按序加载，共享全局作用域，**顺序有依赖，不要随意调换**
- `css/app.css` 是合并后的单文件，内部顺序为 tokens → base → layout → components → responsive，
  **responsive 段必须保持在最后** —— 它覆盖前面各段的同名声明，提前会反向覆盖，移动端直接破版
- 所有资源 URL 带 `?v=<版本号>`（常量在 `core/framework.js` 的 `ASSET_VERSION`，
  Worker 里另有一份同名常量需同步），服务端据此下发 `immutable` 强缓存；
  **改动 `public/` 下任何资源后必须递增版本号**，否则老用户会继续命中旧缓存

---

## 四个游戏与 AI

| 游戏 | 规则完整度 | AI 策略 | 难度档位 |
|---|---|---|---|
| 中国象棋 | 走法 / 将军 / 将死 / 困毙 / **长将判负** / **60 回合自然限着** / 三次重复局面判和 / 将帅照面 | 迭代加深 + minimax（negamax）+ α-β + 子力与位置评估 + 静态搜索 | 简单 / 中等 / 困难 / 大师 |
| 五子棋 | 五连判胜（自由规则，**无禁手**） | 威胁评分 + 候选点筛选 + 开局库 + VCF 连续冲四 + minimax | 简单 / 中等 / 困难 / 大师 |
| 国际象棋 | 走法 / **易位**（含穿越将军校验）/ **吃过路兵** / **升变** / 将杀 / 逼和 | 迭代加深 + minimax（negamax）+ α-β + 子力与位置评估 + 静态搜索 | 简单 / 中等 / 困难 / 大师 |
| 围棋 | **打劫** / 禁自杀 / 双停着终局 / 数子计分（白贴 6.5 目） | 静态启发 + 极小极大前瞻（困难 / 大师） | 简单 / 中等 / 困难 / 大师 |

### 各档位的具体策略

**中国象棋 / 国际象棋**采用同一套结构：

| 档位 | 策略 |
|---|---|
| 简单 | 三成概率完全随机，七成 1 层贪心评估 + 较大随机噪声（会漏防、白送子） |
| 中等 | 2 层搜索（能看到「吃了会被反吃」）+ 少量随机噪声 |
| 困难 | 迭代加深最高 4 层，1.5 秒时间预算；α-β + 静态搜索，不启用置换表与 killer / history 启发 |
| 大师 | 迭代加深最高 12 层，3 秒时间预算；置换表、空着裁剪与 killer / history 启发全开，只有整层搜完才采纳结果 |

**五子棋**先做战术检查（立即取胜 → 阻挡对手五连 → 阻挡活四 → 形成活四），大师档再额外用
VCF 连续冲四找杀与破杀，随后进入迭代加深搜索。各档位时间预算 200 / 500 / 1200 / 3000 毫秒，
候选着法数 6 / 10 / 12 / 16，最大深度 2 / 3 / 5 / 8；简单档按概率漏防以体现差距。

**围棋**先按静态启发（气、连接、提子收益、势力）收窄候选，再用极小极大前瞻：
简单档从靠前 40% 随机选点，中等档取静态最高分，困难 / 大师档取前 10 个候选做迭代加深
（最高 4 层，时间预算 1.2 / 3 秒）。

---

## 联机对战

1. 双方各自打开页面，侧栏切换到「联机」
2. 一方点「创建房间」，得到 6 位房间码
3. 另一方输入房间码点「加入房间」
4. 对局自动开始，双方各显示自己的剩余时间

### 服务端校验流程

```js
const who = memberOf(room, socket.id);      // ① 必须是房间成员
if (!who) return;
if (mySide !== room.turn) {                 // ② 必须轮到自己走
  socket.emit('move-rejected', { reason: 'not-your-turn', /* ... */ }); return;
}
if (seq !== room.seq + 1) {                 // ③ 序号必须连续（防重放 / 跳号）
  socket.emit('move-rejected', { reason: 'bad-seq', /* ... */ }); return;
}
const prep = room.rules.prepareMove(mySide, moveData);   // ④ 权威规则引擎校验走法合法性
if (!prep.ok) {
  socket.emit('move-rejected', { reason: prep.reason, /* ... */ }); return;
}
room.rules.commit(prep);                    // 服务端落子并判定终局 / 胜方
```

### 其他联机能力

| 能力 | 说明 |
|---|---|
| 走子校验 | 成员 / 回合 / 序号 + **权威规则引擎逐手校验走法合法性**，被拒时返回具体原因 |
| 权威规则引擎 | `rules-engine.js` 在无头 vm 沙箱里复用前端四棋种规则代码，由服务端判定终局与胜方 |
| 局面指纹比对 | 两端哈希不一致即判定篡改或失步，终止对局 |
| 观战模式 | `spectate-room` 只读第三人：中途加入回放已有着法，实时接收走子 / 停着 / 计时，支持观战复盘；单房间观战人数上限可配（默认 10） |
| 断线重连 | 宽限期默认 30 秒（`RECONNECT_MS` 可配），凭 `playerId` 恢复席位 |
| 刷新恢复 | 联机会话写入 localStorage，刷新后 `rejoin-room(seq=0)` 拉全量着法重建棋盘 / 棋谱 / 时钟 |
| 对局计时 | 每方 10 分钟包干，服务端扣时，客户端本地倒计时显示 |
| 建房限流 | 全服上限 1000 房间、单 IP 上限 5 个 |
| 和棋 / 认输 / 再来一局 | 赢家先手的换边逻辑 |

---

## 部署

### 直接运行

```bash
npm ci --omit=dev
PORT=8080 node server.js
```

### 用 pm2 托管（推荐）

```bash
npm install -g pm2
pm2 start server.js --name chess-game-hall
pm2 save && pm2 startup                      # 开机自启
pm2 logs chess-game-hall --nostream --lines 20
```

### 用 systemd 托管

```ini
[Unit]
Description=Chess Game Hall
After=network.target

[Service]
WorkingDirectory=/path/to/chess-game-hall
Environment=PORT=8080
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

### 反向代理与 HTTPS

若前面挂 nginx，**必须透传 WebSocket 升级头**，否则联机无法连接：

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade    $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host       $host;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 600s;
}
```

挂 nginx 时**必须**同时设置 `TRUST_PROXY=1`，否则服务端拿到的客户端 IP 永远是
`127.0.0.1`，单 IP 建房上限（`MAX_ROOMS_PER_IP=5`）会退化成**全服只能开 5 个房间**：

```bash
TRUST_PROXY=1 PORT=8080 node server.js
```

前端与后端不同源时（例如静态资源放 CDN），需要显式放行来源，否则 WebSocket 升级
会被 `allowRequest` 拒绝（返回 400）：

```bash
ALLOWED_ORIGINS=https://你的域名 node server.js
```

不配置时默认「只允许同源」—— Origin 的 host 必须与 Host 头一致；
无 Origin 的请求（同源请求、Electron 壳、curl）一律放行。

其他安全项（已内置，无需配置）：CSP（脚本仅同源）、`X-Frame-Options: DENY`、
`X-Content-Type-Options: nosniff`、gzip 压缩、单条消息 64KB 上限、
单连接每秒 40 个事件限流（超限直接断开）。

可调环境变量：`PORT`（默认 3000）、`TURN_MS`（每方包干用时）、`RECONNECT_MS`（断线宽限期）、
`MAX_ROOMS_PER_IP`、`MAX_SPECTATORS`（单房间观战人数上限）、`TRUST_PROXY`、`ALLOWED_ORIGINS`。

### 更新已部署的实例

```bash
git pull origin main
pm2 restart chess-game-hall
```

> ⚠️ **客户端与服务端必须同时更新。** 走子消息包含 `seq` 字段且服务端会校验连续性，
> 若只更新服务端，浏览器里缓存的旧版 JS 发出的消息会被判 `bad-seq` 拒绝，联机将不可用。
> 服务端还依赖仓库根目录的 `rules-engine.js`（`Dockerfile` 已同步 `COPY`），手工上传部署时
> 必须把 `server.js`、`rules-engine.js` 与 `public/` 一起更新，漏传 `rules-engine.js` 会导致启动失败。
> 更新后请让所有客户端刷新一次（资源版本号变化后新请求自动切换，必要时 `Ctrl+F5`）。

---

## 技术栈

| | |
|---|---|
| 前端 | 原生 JavaScript（无框架、无构建）、Canvas 2D、CSS 自定义属性 |
| 后端 | Node.js、Express 4、Socket.IO 4 |
| 音效 | Web Audio API 实时合成 |
| 字体 | 纯本地字体栈：标题楷体 / 界面系统 UI 字体（不再依赖 Google Fonts） |

浏览器要求：支持 Canvas 2D、CSS 自定义属性、ES2020（可选链等语法）。现代 Chrome / Edge / Firefox / Safari 均可。

---

## 已知限制

- **围棋 AI 较弱**：采用启发式评估而非深度搜索，棋力约相当于入门水平，不适合作为对弈对手
- **五子棋无禁手**：未实现三三禁手、四四禁手、长连禁手等规则
- **中国象棋无开局库**：AI 开局阶段走子可能重复，缺少人类棋谱积累的开局套路
- **小屏 19 路围棋 / 五子棋格子仍小于 48px**：竖屏手机上受棋盘几何约束无法把 19×19 做到 48px；
  已提供「按住拖拽放大镜」与落子确认辅助瞄准，但不改变格子本身的物理点击尺寸
- **观战复盘时新着法延迟显示**：观战者进入复盘期间到达的实时着法会先挂起，点「实时」回到最新局面时一次性补放
- **等待中的房间仅宽限期可恢复**：等待对手加入时刷新页面可在 `RECONNECT_MS` 内恢复等待房；超时后房间清理

---

## 许可

ISC
