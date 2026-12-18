const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const compression = require('compression');
const { Server } = require('socket.io');
const { createRoomRules, GO_SIZES } = require('./rules-engine');

const app = express();
const httpServer = http.createServer(app);

/* ── 安全配置（可用环境变量覆盖）── */
const TRUST_PROXY     = process.env.TRUST_PROXY === '1';   // 挂在 nginx 后面时设为 1
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const MAX_HTTP_BUFFER = 64 * 1024;   // 单条消息上限（socket.io 默认 1MB）
const EVENTS_PER_SEC  = 40;          // 单连接事件限流

// Origin 校验：无 Origin（同源请求、Electron 壳、curl）放行；
// 未配置白名单时退化为「只允许同源」—— Origin 的 host 必须与 Host 头一致。
// 原实现完全不校验，实测任意站点（evil.example）都能完成 WebSocket 升级。
function isOriginAllowed(origin, hostHeader) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.includes(origin);
  try { return new URL(origin).host === hostHeader; } catch { return false; }
}

const io = new Server(httpServer, {
  maxHttpBufferSize: MAX_HTTP_BUFFER,
  // 不下发 CORS 头：跨站 XHR 轮询会被浏览器直接拦掉；WebSocket 升级由 allowRequest 把关
  cors: { origin: ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : false },
  allowRequest: (req, cb) => {
    const origin = req.headers.origin;
    if (isOriginAllowed(origin, req.headers.host)) return cb(null, true);
    console.warn(`[sec] 拒绝跨源连接 origin=${origin} host=${req.headers.host}`);
    cb(null, false);
  },
});

// ── 只托管 public/ ────────────────────────────────────────────────
// 原实现是 express.static(__dirname)，把整个项目目录挂到公网 ——
// server.js 源码、package-lock.json、node_modules 依赖树、.git 全部可下载。
// 改为只托管 public/ 后，上述内容都在 public 之外，一律 404。
const PUBLIC_DIR = path.join(__dirname, 'public');
if (!fs.existsSync(PUBLIC_DIR)) {
  console.error('[FATAL] 找不到 public/ 目录。请确认前端文件已放在 ' + PUBLIC_DIR);
  process.exit(1);
}
// CSP：脚本只允许同源（index.html 的主题初始化已抽成 js/core/theme-init.js，不再需要内联脚本）；
// 样式需要 'unsafe-inline'，因为面板里有 style="..." 属性。
// useDefaults:false 是为了去掉默认的 upgrade-insecure-requests —— 站点是 HTTP 部署，强升 HTTPS 会直接打不开。
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'script-src-attr': ["'none'"],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:', 'blob:'],
      'font-src': ["'self'", 'data:'],
      'connect-src': ["'self'", 'ws:', 'wss:'],
      'worker-src': ["'self'"],
      'object-src': ["'none'"],
      'frame-ancestors': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
    },
  },
  frameguard: { action: 'deny' },
  referrerPolicy: { policy: 'same-origin' },
  crossOriginEmbedderPolicy: false,
}));
app.use(compression());
// 静态资源缓存策略：
// · 带 ?v= 的资源（index.html 里所有引用都是这种）→ immutable 强缓存 7 天，浏览器不再发协商请求
// · HTML 与不带版本号的裸路径 → no-cache，每次走 ETag 协商，避免改了文件后老用户一直拿旧版本
app.use(express.static(PUBLIC_DIR, {
  maxAge: '7d',
  setHeaders(res, filePath) {
    const url = (res.req && (res.req.originalUrl || res.req.url)) || '';
    if (filePath.endsWith('.html') || !/[?&]v=/.test(url)) {
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    }
  },
}));

const PORT = process.env.PORT || 3000;

/* ── 可调参数 ── */
const WAITING_TTL_MS   = 5 * 60 * 1000;   // 等待中的房间多久回收
const FINISHED_TTL_MS  = 10 * 60 * 1000;  // 已结束的房间多久回收
const RECONNECT_MS     = Number(process.env.RECONNECT_MS) || 30 * 1000;  // 断线重连宽限期（可配置）
const TURN_MS          = Number(process.env.TURN_MS) || 10 * 60 * 1000;  // 每方基础用时（10 分钟包干）
const MAX_ROOMS        = 1000;            // 全服房间上限
const MAX_ROOMS_PER_IP = Number(process.env.MAX_ROOMS_PER_IP) || 5;   // 单 IP 建房上限
const MAX_SPECTATORS   = Number(process.env.MAX_SPECTATORS) || 10;    // 单房间观战人数上限
const MOVES_CAP        = 1000;            // 单房间保留的着法上限（断线重连 / 观战回放用）

const rooms = new Map();       // roomId -> room
const roomsByIp = new Map();   // ip -> 已建房数

const FIRST_MOVER = {
  'chinese-chess': 'red',
  'gomoku': 'black',
  'chess': 'white',
  'go': 'black',
};
// 对手方。必须按棋种区分：中国象棋是「红/黑」，其余三种是「黑/白」。
// 原先用一张固定的 { red:'black', black:'red', white:'black' } 表，
// 导致五子棋/围棋的加入者被判成 'red' 而不是 'white'（显示层碰巧蒙对，语义是错的）。
function oppositeSide(side, gameType) {
  if (gameType === 'chinese-chess') return side === 'red' ? 'black' : 'red';
  return side === 'black' ? 'white' : 'black';
}

function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < 6; i++) id += chars[Math.floor(Math.random() * chars.length)];
  if (rooms.has(id)) return generateRoomId();
  return id;
}

function memberOf(room, socketId) {
  if (room.host && room.host.socketId === socketId) return 'host';
  if (room.joiner && room.joiner.socketId === socketId) return 'joiner';
  return null;
}

function otherSideOf(room, side) {
  return side === room.host.side ? room.joiner.side : room.host.side;
}

// 客户端真实 IP。挂在 nginx 后面时（TRUST_PROXY=1）优先取 X-Forwarded-For 的第一段；
// 否则只能拿到握手地址 —— 此时所有人共用 127.0.0.1，MAX_ROOMS_PER_IP 会退化成全服配额。
let warnedLoopback = false;
function clientIp(socket) {
  if (TRUST_PROXY) {
    const xff = socket.handshake.headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim().replace(/^::ffff:/, '');
  }
  return (socket.handshake.address || '').replace(/^::ffff:/, '');
}

function resetClocks(room) {
  room.clock = {};
  room.clock[room.host.side] = TURN_MS;
  room.clock[room.joiner.side] = TURN_MS;
  room.turnStartedAt = Date.now();
}

function clockPayload(room) {
  return {
    clock: room.clock,
    turn: room.turn,
    turnStartedAt: room.turnStartedAt,
    seq: room.seq,
    serverNow: Date.now(),   // 客户端据此校正本地时钟偏差，否则倒计时会整体偏移
  };
}

// 当前回合的超时定时器。
// 原实现只在「有人走子」时才结算超时 —— 一方挂机不出子，另一方就永远走不了子，
// 而房间是 playing 状态不会被 TTL 回收，对局会一直挂着。
// 这里给每个回合挂一个定时器，到点直接判负（留 0.5s 余量，避免和最后一刻的走子打架）。
function armTurnTimer(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
  if (room.status !== 'playing' || !room.clock) return;
  const left = room.clock[room.turn];
  if (typeof left !== 'number' || left <= 0) return;
  room.turnTimer = setTimeout(() => {
    const r = rooms.get(roomId);
    if (!r || r.status !== 'playing') return;
    r.turnTimer = null;
    r.status = 'finished';
    r.winnerKnown = true;
    r.winner = otherSideOf(r, r.turn);
    r.pendingDraw = null;
    console.log(`[room] ${roomId} ${r.turn} 超时判负`);
    io.to(roomId).emit('flag-fall', { side: r.turn });
  }, left + 500);
}

// 扣掉本回合已用时间；返回 true 表示该方已超时
function consumeClock(room, side) {
  const now = Date.now();
  const elapsed = now - room.turnStartedAt;
  if (room.clock[side] - elapsed <= 0) {
    room.clock[side] = 0;
    return true;
  }
  room.clock[side] -= elapsed;
  room.turnStartedAt = now;
  return false;
}

// 销毁房间 —— 必须同时归还该 IP 的建房配额，
// 否则 roomsByIp 只增不减，同一 IP 建满 MAX_ROOMS_PER_IP 次后永久无法再建房。
function destroyRoom(roomId, reason) {
  const room = rooms.get(roomId);
  if (!room) return;
  if (room.graceTimer) { clearTimeout(room.graceTimer); room.graceTimer = null; }
  if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
  if (room.spectators && room.spectators.size) {
    io.to(roomId).emit('room-closed', { reason: reason || '' });
    room.spectators.clear();
  }
  rooms.delete(roomId);
  if (room.ip) {
    const n = (roomsByIp.get(room.ip) || 1) - 1;
    if (n > 0) roomsByIp.set(room.ip, n); else roomsByIp.delete(room.ip);
  }
  if (reason) console.log(`[room] ${roomId} destroyed (${reason})`);
}

io.on('connection', (socket) => {
  console.log(`[+] ${socket.id}`);

  // 单连接事件限流：1 秒内超过 EVENTS_PER_SEC 个事件直接断开
  socket.use(([event], next) => {
    const now = Date.now();
    const rl = socket.data.rl || (socket.data.rl = { start: now, count: 0 });
    if (now - rl.start > 1000) { rl.start = now; rl.count = 0; }
    if (++rl.count > EVENTS_PER_SEC) {
      console.warn(`[sec] 事件限流：${socket.id} 在 ${event} 上超限，断开连接`);
      socket.disconnect(true);
      return;
    }
    next();
  });

  /* ── 建房 ── */
  socket.on('create-room', ({ gameType, playerId, boardSize }, cb) => {
    cb = cb || function () {};
    if (!FIRST_MOVER[gameType]) return cb({ error: 'Invalid game type' });
    const roomBoardSize = gameType === 'go'
      ? (GO_SIZES.includes(boardSize) ? boardSize : 9)
      : null;

    const ip = clientIp(socket);
    if (!TRUST_PROXY && !warnedLoopback && (ip === '127.0.0.1' || ip === '::1')) {
      warnedLoopback = true;
      console.warn('[warn] 握手地址是回环地址，多半是挂在 nginx 后面 —— 请设置 TRUST_PROXY=1，' +
                   '否则 MAX_ROOMS_PER_IP 会退化成「全服只能开 5 个房间」');
    }
    const mine = roomsByIp.get(ip) || 0;
    if (rooms.size >= MAX_ROOMS) return cb({ error: '服务器繁忙，请稍后再试' });
    if (mine >= MAX_ROOMS_PER_IP) return cb({ error: '创建房间过于频繁，请稍后再试' });
    roomsByIp.set(ip, mine + 1);

    const roomId = generateRoomId();
    const room = {
      gameType,
      ip,
      host: { socketId: socket.id, side: FIRST_MOVER[gameType], playerId: playerId || socket.id },
      joiner: null,
      status: 'waiting',
      createdAt: Date.now(),
      turn: FIRST_MOVER[gameType],
      seq: 0,
      lastWinner: null,
      clock: null,
      turnStartedAt: 0,
      hashes: null,
      disconnected: null,
      graceTimer: null,
      lastMover: null,       // 最后一次成功落子/停着的一方
      winnerKnown: false,    // 服务端是否已确定终局胜负（认输 / 超时 / 和棋 / 局面不一致）
      winner: null,          // winnerKnown 为 true 时的胜方，和棋为 null
      pendingDraw: null,     // 提出和棋的一方（'host' / 'joiner'），无提议时为 null
      turnTimer: null,       // 当前回合的超时定时器
      clockPaused: false,    // 断线宽限期内暂停计时
      moves: [],             // 着法历史（供断线重连 / 观战中途加入时回放）
      boardSize: roomBoardSize,  // 围棋棋盘大小（由房主指定，服务端据此建规则引擎）
      rules: null,           // 服务端权威规则引擎（join-room 时创建，校验每手合法性）
      spectators: new Map(),  // 观战者 socketId -> {}
    };
    rooms.set(roomId, room);
    socket.join(roomId);
    socket.data.roomId = roomId;
    console.log(`[room] ${roomId} created by ${socket.id} (${gameType})`);
    cb({ roomId, side: room.host.side, boardSize: room.boardSize });
  });

  /* ── 加入 ── */
  socket.on('join-room', ({ roomId, gameType, playerId }, cb) => {
    cb = cb || function () {};
    roomId = (roomId || '').toUpperCase();
    const room = rooms.get(roomId);
    if (!room) return cb({ error: '房间不存在' });
    if (room.joiner) return cb({ error: '房间已满' });
    if (room.gameType !== gameType) return cb({ error: '游戏类型不匹配' });

    const joinerSide = oppositeSide(room.host.side, room.gameType);
    room.joiner = { socketId: socket.id, side: joinerSide, playerId: playerId || socket.id };
    if (room.graceTimer) { clearTimeout(room.graceTimer); room.graceTimer = null; }
    room.disconnected = null;
    room.status = 'playing';
    room.turn = room.host.side;      // 由先手方开局
    room.seq = 0;
    room.hashes = null;
    room.lastMover = null;
    room.winnerKnown = false;
    room.winner = null;
    room.pendingDraw = null;
    room.moves = [];
    room.winnerKnown = false;
    room.winner = null;
    resetClocks(room);
    // 服务端权威规则引擎：按房间棋种 / 棋盘大小建一局干净局面，先手方与 room.turn 对齐
    room.rules = createRoomRules(room.gameType, room.boardSize);
    room.rules.reset(room.turn);
    armTurnTimer(roomId);

    socket.join(roomId);
    socket.data.roomId = roomId;
    console.log(`[room] ${roomId} joined by ${socket.id} (side: ${joinerSide})`);

    // 直接把对手方一并返回，避免客户端再自己推算（原先客户端手写的映射对五子棋/围棋是错的）
    cb(Object.assign({
      roomId, side: joinerSide, opponentSide: room.host.side, boardSize: room.boardSize,
    }, clockPayload(room)));
    socket.to(roomId).emit('game-start', Object.assign({
      opponentSide: joinerSide,
      hostSide: room.host.side,
      joinerSide,
      boardSize: room.boardSize,
    }, clockPayload(room)));
  });

  /* ── 断线重连：凭 roomId + playerId 恢复席位 ── */
  socket.on('rejoin-room', ({ roomId, playerId, seq }, cb) => {
    cb = cb || function () {};
    roomId = (roomId || '').toUpperCase();
    const room = rooms.get(roomId);
    if (!room) return cb({ error: '房间已不存在' });

    let who = null;
    if (room.host.playerId === playerId) who = 'host';
    else if (room.joiner && room.joiner.playerId === playerId) who = 'joiner';
    if (!who) return cb({ error: '无法恢复该房间' });

    if (room.graceTimer) { clearTimeout(room.graceTimer); room.graceTimer = null; }
    room.disconnected = null;

    room[who].socketId = socket.id;
    socket.join(roomId);
    socket.data.roomId = roomId;

    const mySide = room[who].side;
    const oppSide = room.joiner ? (who === 'host' ? room.joiner.side : room.host.side) : null;
    console.log(`[room] ${roomId} rejoined by ${socket.id} (${who})`);

    socket.to(roomId).emit('opponent-reconnected');
    // 断线期间暂停过计时：恢复时把 turnStartedAt 重置到当前，暂停区间不计入用时
    if (room.clockPaused) {
      room.clockPaused = false;
      room.turnStartedAt = Date.now();
      armTurnTimer(roomId);
      socket.to(roomId).emit('clock-resume', clockPayload(room));
    }
    // 把客户端还没处理过的着法一并回传：断线期间对手可能已经走了一手，
    // 不回放的话双方局面不同步，下一次 hash-check 必然判「局面不一致」终止对局
    const clientSeq = typeof seq === 'number' ? seq : 0;
    const missed = room.moves.filter((m) => m.seq > clientSeq);
    cb(Object.assign({
      ok: true,
      roomId,
      side: mySide,
      opponentSide: oppSide,
      hostSide: room.host.side,
      joinerSide: room.joiner ? room.joiner.side : null,
      firstSide: room.host.side,   // 本局先手方（再来一局后 host 即赢家先手）
      gameType: room.gameType,
      status: room.status,
      boardSize: room.boardSize,
      moves: missed,
    }, clockPayload(room)));
  });

  /* ── 观战：只读第三人，加入 socket.io 房间接收后续广播 ── */
  socket.on('spectate-room', ({ roomId }, cb) => {
    cb = cb || function () {};
    roomId = String(roomId || '').trim().toUpperCase();
    const room = rooms.get(roomId);
    if (!room) return cb({ error: '房间不存在' });
    if (!room.spectators.has(socket.id) && room.spectators.size >= MAX_SPECTATORS) {
      return cb({ error: '观战人数已满' });
    }
    room.spectators.set(socket.id, {});
    socket.data.roomId = roomId;
    socket.data.spectating = true;
    socket.join(roomId);
    console.log(`[room] ${roomId} spectator ${socket.id} joined (${room.spectators.size})`);
    cb(Object.assign({
      ok: true,
      roomId,
      gameType: room.gameType,
      status: room.status,
      hostSide: room.host.side,
      joinerSide: room.joiner ? room.joiner.side : null,
      boardSize: room.boardSize || null,
      moves: room.moves.slice(),
      spectatorCount: room.spectators.size,
    }, clockPayload(room)));
    io.to(roomId).emit('spectator-count', { count: room.spectators.size });
  });

  /* ── 走子：服务端校验归属 / 回合 / 序号 / 用时 ── */
  socket.on('move', ({ roomId, moveData, seq }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;

    const who = memberOf(room, socket.id);
    if (!who) return;                                     // 非房间成员

    const mySide = room[who].side;
    if (mySide !== room.turn) {                           // 不是你的回合
      socket.emit('move-rejected', { reason: 'not-your-turn', expect: room.turn, seq: room.seq });
      return;
    }
    if (seq !== room.seq + 1) {                           // 序号不连续（重放 / 跳号）
      socket.emit('move-rejected', { reason: 'bad-seq', expect: room.seq + 1, seq: room.seq });
      return;
    }
    // 服务端权威规则校验：走法本身不合法直接拒绝，不扣时、不推进 seq
    const prep = room.rules ? room.rules.prepareMove(mySide, moveData) : { ok: false, reason: 'illegal-move' };
    if (!prep.ok) {
      socket.emit('move-rejected', { reason: prep.reason, expect: room.turn, seq: room.seq });
      return;
    }
    if (consumeClock(room, mySide)) {                     // 超时
      room.status = 'finished';
      room.winnerKnown = true;
      room.winner = otherSideOf(room, mySide);
      room.pendingDraw = null;
      io.to(roomId).emit('flag-fall', { side: mySide });
      return;
    }

    const out = room.rules.commit(prep);                  // 服务端同步落子并判定终局
    room.seq = seq;
    room.turn = otherSideOf(room, mySide);
    room.lastMover = mySide;
    room.hashes = null;
    room.pendingDraw = null;                              // 有人落子，之前的和棋提议自动作废
    room.moves.push({ seq, kind: 'move', moveData, side: mySide });   // 记入历史，供重连 / 观战回放
    if (room.moves.length > MOVES_CAP) room.moves.shift();
    if (out.gameOver) {
      room.status = 'finished';
      room.winnerKnown = true;
      room.winner = out.winner || null;
      room.pendingDraw = null;
    }
    armTurnTimer(roomId);

    socket.to(roomId).emit('opponent-move', { moveData, seq, side: mySide });
    socket.emit('move-ack', { seq, clock: room.clock, turn: room.turn, turnStartedAt: room.turnStartedAt, gameOver: out.gameOver });
    socket.to(roomId).emit('move-ack', { seq, clock: room.clock, turn: room.turn, turnStartedAt: room.turnStartedAt, gameOver: out.gameOver });

    // 双端局面指纹比对（防作弊 L2）
    io.to(roomId).emit('hash-check', { seq: room.seq });
  });

  /* ── 停着（围棋）── */
  socket.on('pass', ({ roomId, seq }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const who = memberOf(room, socket.id);
    if (!who) return;
    const mySide = room[who].side;
    if (mySide !== room.turn) {
      socket.emit('move-rejected', { reason: 'not-your-turn', expect: room.turn, seq: room.seq });
      return;
    }
    if (seq !== room.seq + 1) {
      socket.emit('move-rejected', { reason: 'bad-seq', expect: room.seq + 1, seq: room.seq });
      return;
    }
    const prepPass = room.rules ? room.rules.preparePass(mySide) : { ok: false, reason: 'illegal-move' };
    if (!prepPass.ok) {
      socket.emit('move-rejected', { reason: prepPass.reason, expect: room.turn, seq: room.seq });
      return;
    }
    if (consumeClock(room, mySide)) {
      room.status = 'finished';
      room.winnerKnown = true;
      room.winner = otherSideOf(room, mySide);
      room.pendingDraw = null;
      io.to(roomId).emit('flag-fall', { side: mySide });
      return;
    }
    const out = room.rules.commitPass(mySide);
    room.seq = seq;
    room.turn = otherSideOf(room, mySide);
    room.lastMover = mySide;
    room.hashes = null;
    room.pendingDraw = null;
    room.moves.push({ seq, kind: 'pass', side: mySide });
    if (room.moves.length > MOVES_CAP) room.moves.shift();
    if (out.gameOver) {
      room.status = 'finished';
      room.winnerKnown = true;
      room.winner = out.winner || null;
      room.pendingDraw = null;
    }
    armTurnTimer(roomId);
    socket.to(roomId).emit('opponent-pass', { side: mySide });
    io.to(roomId).emit('move-ack', { seq, clock: room.clock, turn: room.turn, turnStartedAt: room.turnStartedAt, gameOver: out.gameOver });
  });

  /* ── 局面指纹比对 ── */
  socket.on('state-hash', ({ roomId, seq, hash }) => {
    const room = rooms.get(roomId);
    if (!room || seq !== room.seq) return;
    const who = memberOf(room, socket.id);
    if (!who) return;
    if (!room.hashes) room.hashes = {};
    room.hashes[who] = hash;
    if (room.hashes.host && room.hashes.joiner && room.hashes.host !== room.hashes.joiner) {
      room.status = 'finished';
      room.winnerKnown = true;
      room.winner = null;
      room.pendingDraw = null;
      console.warn(`[room] ${roomId} state mismatch at seq ${seq}`);
      io.to(roomId).emit('state-mismatch', { seq });
    }
  });

  /* ── 认输 ── */
  socket.on('resign', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const who = memberOf(room, socket.id);
    if (!who) return;
    room.status = 'finished';
    room.winnerKnown = true;
    room.winner = otherSideOf(room, room[who].side);
    room.pendingDraw = null;
    socket.to(roomId).emit('opponent-resigned', { side: room[who].side });
  });

  /* ── 和棋 ── */
  socket.on('draw-offer', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const who = memberOf(room, socket.id);
    if (!who) return;
    room.pendingDraw = who;                 // 记录提议方，接受方必须是另一方
    socket.to(roomId).emit('draw-offer', { from: room[who].side });
  });

  socket.on('draw-accept', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const who = memberOf(room, socket.id);
    if (!who) return;
    // 必须「对方提议过」才能接受 —— 原实现不校验，任一方发 draw-accept 即可单方面强制和棋
    if (!room.pendingDraw || room.pendingDraw === who) return;
    room.pendingDraw = null;
    room.status = 'finished';
    room.winnerKnown = true;
    room.winner = null;
    io.to(roomId).emit('draw-agreed');
  });

  socket.on('draw-decline', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const who = memberOf(room, socket.id);
    if (!who) return;
    if (!room.pendingDraw || room.pendingDraw === who) return;
    room.pendingDraw = null;
    socket.to(roomId).emit('draw-declined');
  });

  /* ── 再来一局 ── */
  socket.on('rematch-request', ({ roomId, winner }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    if (!memberOf(room, socket.id)) return;
    // 胜者先手由服务端判定，不采信客户端自报：
    // 服务端规则引擎已判定终局（将死 / 连五 / 围棋点目 / 认输 / 超时 / 和棋）时以服务端为准；
    // 尚未终局就点重赛的旧行为仍按最后落子方（围棋兜底才看客户端上报的合法边）。
    if (room.winnerKnown) {
      room.lastWinner = room.winner;
    } else if (room.gameType === 'go') {
      room.lastWinner = (winner === room.host.side || winner === room.joiner.side) ? winner : null;
    } else {
      room.lastWinner = room.lastMover || null;
    }
    room.pendingDraw = null;
    socket.to(roomId).emit('rematch-request', { winner: room.lastWinner });
  });

  socket.on('rematch-accept', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    if (!memberOf(room, socket.id)) return;
    if (!room.joiner) return;

    // 赢家先手：把赢家换到 host 位
    if (room.lastWinner) {
      const tmp = room.host;
      room.host = room.joiner;
      room.joiner = tmp;
    }
    room.lastWinner = null;
    room.status = 'playing';
    room.turn = room.host.side;      // 由赢家（现 host）先行
    room.seq = 0;
    room.hashes = null;
    room.lastMover = null;
    room.winnerKnown = false;
    room.winner = null;
    room.pendingDraw = null;
    room.moves = [];
    resetClocks(room);
    // 规则引擎同步重置（赢家先手：room.turn = 新 host 的阵营）
    room.rules = createRoomRules(room.gameType, room.boardSize);
    room.rules.reset(room.turn);
    armTurnTimer(roomId);

    const payload = Object.assign({
      hostSide: room.host.side,
      joinerSide: room.joiner.side,
      boardSize: room.boardSize,
    }, clockPayload(room));
    io.to(roomId).emit('rematch-start', payload);
  });

  /* ── 离开 / 断线 ── */
  function handleLeave(immediate) {
    // 观战者离开：只需从房间观战名单移除并广播人数；不影响对局双方
    if (socket.data.spectating) {
      const rid = socket.data.roomId;
      socket.data.roomId = null;
      socket.data.spectating = false;
      if (rid) {
        const r = rooms.get(rid);
        if (r && r.spectators) {
          r.spectators.delete(socket.id);
          io.to(rid).emit('spectator-count', { count: r.spectators.size });
        }
        socket.leave(rid);
      }
      return;
    }
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;
    const who = memberOf(room, socket.id);
    if (!who) return;

    socket.data.roomId = null;

    // 等待中的房间房主断线（手滑刷新等）→ 同样给宽限期重连，超时才销毁
    if (!immediate && room.status === 'waiting' && !room.joiner) {
      room.disconnected = who;
      room.disconnectedAt = Date.now();
      if (room.graceTimer) clearTimeout(room.graceTimer);
      room.graceTimer = setTimeout(() => {
        const r = rooms.get(roomId);
        if (r && r.disconnected) {
          r.status = 'finished';
          io.to(roomId).emit('opponent-left');
          destroyRoom(roomId, 'waiting reconnect timeout');
        }
      }, RECONNECT_MS);
      console.log(`[room] ${roomId} ${who} disconnected while waiting, grace ${RECONNECT_MS}ms`);
      return;
    }

    // 对局进行中且是主动断线 → 给宽限期等重连，不立刻销毁
    if (!immediate && room.status === 'playing' && room.joiner) {
      room.disconnected = who;
      room.disconnectedAt = Date.now();
      // 断线宽限期内暂停计时（仅当轮到断线方 —— 对方还要走子的话时钟照走）。
      // 原实现计时照走，挂机的一方会在 30 秒宽限内被超时判负，
      // 随后 graceTimer 又发一次 opponent-left，在线方会连吃两个弹窗。
      if (room.turn === room[who].side) {
        if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
        const elapsed = Date.now() - room.turnStartedAt;
        room.clock[room.turn] = Math.max(0, room.clock[room.turn] - elapsed);
        room.turnStartedAt = Date.now();
        room.clockPaused = true;
        io.to(roomId).emit('clock-pause', clockPayload(room));
      }
      socket.to(roomId).emit('opponent-offline', { graceMs: RECONNECT_MS });
      if (room.graceTimer) clearTimeout(room.graceTimer);
      room.graceTimer = setTimeout(() => {
        const r = rooms.get(roomId);
        if (r && r.disconnected) {
          r.status = 'finished';
          io.to(roomId).emit('opponent-left');
          destroyRoom(roomId, 'reconnect timeout');
        }
      }, RECONNECT_MS);
      console.log(`[room] ${roomId} ${who} disconnected, grace ${RECONNECT_MS}ms`);
      return;
    }

    room.status = 'finished';
    socket.to(roomId).emit('opponent-left');
    destroyRoom(roomId, immediate ? 'left' : 'disconnected');
  }

  socket.on('leave-room', () => handleLeave(true));   // 主动离开：立即销毁
  socket.on('disconnect', () => {
    console.log(`[-] ${socket.id}`);
    handleLeave(false);
  });
});

/* ── 定期清理 ── */
setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    // 等待中的房间：无人加入
    if (room.status === 'waiting' && now - room.createdAt > WAITING_TTL_MS) {
      destroyRoom(id, 'waiting expired');
      continue;
    }
    if (room.status !== 'finished') continue;
    // 已结束的房间：双方都不主动离开的话会一直留着（原先只清 waiting，会内存泄漏）。
    // 首次看到时打上结束时间戳，之后按 TTL 回收。
    if (!room.finishedAt) { room.finishedAt = now; continue; }
    if (now - room.finishedAt > FINISHED_TTL_MS) {
      destroyRoom(id, 'finished expired');
    }
  }
}, 60000);

httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`  turn limit: ${TURN_MS / 1000}s   reconnect grace: ${RECONNECT_MS / 1000}s`);
});
