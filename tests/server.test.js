'use strict';
/* 联机协议集成测试：起一个真实的 server.js，用两个 socket.io-client 走完整流程。 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null;
let PORT = 0;
const URL = () => `http://127.0.0.1:${PORT}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function once(sock, ev, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout: ' + ev)), timeout);
    sock.once(ev, (p) => {
      clearTimeout(t);
      resolve(p);
    });
  });
}

// 断言「事件不应发生」
function never(sock, ev, ms = 500) {
  return new Promise((resolve) => {
    let fired = false;
    const h = () => {
      fired = true;
    };
    sock.once(ev, h);
    setTimeout(() => {
      sock.off(ev, h);
      resolve(!fired);
    }, ms);
  });
}

const emit = (sock, ev, payload) => new Promise((res) => sock.emit(ev, payload, res));

before(async () => {
  PORT = await freePort();
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const deadline = Date.now() + 12000;
  for (;;) {
    const ok = await new Promise((res) => {
      const s = net.connect(PORT, '127.0.0.1');
      s.on('connect', () => {
        s.destroy();
        res(true);
      });
      s.on('error', () => res(false));
    });
    if (ok) break;
    if (Date.now() > deadline) throw new Error('server 未在 12s 内启动');
    await wait(200);
  }
});

after(() => {
  if (server) server.kill();
});

test('建房 / 加入：按棋种区分阵营（不再把五子棋加入者判成 red）', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'pA1' });
    assert.equal(created.side, 'black');

    const joined = await emit(B, 'join-room', {
      roomId: created.roomId,
      gameType: 'gomoku',
      playerId: 'pB1',
    });
    assert.equal(joined.side, 'white');
    assert.equal(joined.opponentSide, 'black');
  } finally {
    A.close();
    B.close();
  }
});

test('走子：回合 / 序号校验，被拒时带回权威 seq', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'pA2' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'pB2' });
    const RID = created.roomId;

    const om = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    assert.equal((await om).moveData.row, 9);

    const rj = once(A, 'move-rejected');
    A.emit('move', { roomId: RID, moveData: { row: 0, col: 0 }, seq: 2 });
    const r = await rj;
    assert.equal(r.reason, 'not-your-turn');
    assert.equal(r.seq, 1);

    const rj2 = once(B, 'move-rejected');
    B.emit('move', { roomId: RID, moveData: { row: 0, col: 0 }, seq: 5 });
    const r2 = await rj2;
    assert.equal(r2.reason, 'bad-seq');
    assert.equal(r2.seq, 1);

    // 客户端按权威 seq 回滚后应能继续走子
    const om2 = once(A, 'opponent-move');
    B.emit('move', { roomId: RID, moveData: { row: 10, col: 10 }, seq: 2 });
    assert.equal((await om2).moveData.row, 10);
  } finally {
    A.close();
    B.close();
  }
});

test('和棋：必须由非提议方接受，提议方自己接受不成立', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'pA3' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'pB3' });
    const RID = created.roomId;

    const offer = once(B, 'draw-offer');
    A.emit('draw-offer', { roomId: RID });
    await offer;

    const noSelf = never(A, 'draw-agreed');
    A.emit('draw-accept', { roomId: RID });
    assert.equal(await noSelf, true, '提议方自己接受不应成立');

    const agA = once(A, 'draw-agreed');
    const agB = once(B, 'draw-agreed');
    B.emit('draw-accept', { roomId: RID });
    await agA;
    await agB;
  } finally {
    A.close();
    B.close();
  }
});

test('和棋：无提议时直接接受不成立；拒绝会通知提议方', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'pA4' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'pB4' });
    const RID = created.roomId;

    const noDraw = never(A, 'draw-agreed');
    A.emit('draw-accept', { roomId: RID });
    assert.equal(await noDraw, true);

    const offer = once(B, 'draw-offer');
    A.emit('draw-offer', { roomId: RID });
    await offer;

    const declined = once(A, 'draw-declined');
    B.emit('draw-decline', { roomId: RID });
    await declined;
  } finally {
    A.close();
    B.close();
  }
});

test('胜者由服务端判定，不采信客户端谎报', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'pA5' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'pB5' });
    const RID = created.roomId;

    // A 走一步后认输 → 胜者应为 B（白）
    const om = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    await om;

    const resigned = once(B, 'opponent-resigned');
    A.emit('resign', { roomId: RID });
    await resigned;

    const rr = once(B, 'rematch-request');
    A.emit('rematch-request', { roomId: RID, winner: 'black' }); // 谎报自己赢
    const rq = await rr;
    assert.equal(rq.winner, 'white', '认输后胜者应为对方');
  } finally {
    A.close();
    B.close();
  }
});

test('正常终局：胜者 = 最后落子方', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'pA6' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'pB6' });
    const RID = created.roomId;

    const om = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    await om;

    const rr = once(B, 'rematch-request');
    A.emit('rematch-request', { roomId: RID, winner: 'white' }); // 谎报对手赢
    const rq = await rr;
    assert.equal(rq.winner, 'black', '最后落子方（黑）才是胜者');
  } finally {
    A.close();
    B.close();
  }
});
