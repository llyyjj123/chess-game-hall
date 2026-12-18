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

// 轮询直到端口可连
async function waitForPort(port, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await new Promise((res) => {
      const s = net.connect(port, '127.0.0.1');
      s.on('connect', () => { s.destroy(); res(true); });
      s.on('error', () => res(false));
    });
    if (ok) return true;
    if (Date.now() > deadline) throw new Error(`端口 ${port} 未在 ${timeoutMs}ms 内就绪`);
    await wait(200);
  }
}

before(async () => {
  PORT = await freePort();
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    // 放宽单 IP 建房配额：用例之间会留下未销毁的房间（断线宽限期 30s 才回收），
    // 默认 5 个会让后面的用例建房失败
    env: { ...process.env, PORT: String(PORT), MAX_ROOMS_PER_IP: '1000', MAX_SPECTATORS: '2' },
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

test('断线重连：回放漏掉的着法（回归）', async () => {
  let A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  let A2 = null;
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'rA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'rB' });
    const RID = created.roomId;

    // A（黑）先走一步 → 轮到白
    const om1 = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    await om1;

    // A 断线（此时正好轮到 B）
    A.close();
    A = null;
    await wait(300);

    // B 走一步（seq 2），A 收不到
    B.emit('move', { roomId: RID, moveData: { row: 10, col: 10 }, seq: 2 });
    await wait(300);

    // A 用同一个 playerId 重连，声明自己只处理到 seq=1
    A2 = io(URL(), { transports: ['websocket'] });
    await wait(500);
    const res = await emit(A2, 'rejoin-room', { roomId: RID, playerId: 'rA', seq: 1 });
    assert.equal(res.ok, true);
    assert.ok(Array.isArray(res.moves), '应回传漏掉的着法');
    assert.equal(res.moves.length, 1, '只漏了一手');
    assert.equal(res.moves[0].seq, 2);
    assert.equal(res.moves[0].moveData.row, 10);
    assert.equal(res.seq, 2, '服务端权威 seq');
  } finally {
    if (A) A.close();
    B.close();
    if (A2) A2.close();
  }
});

test('断线宽限期内暂停计时（回归）', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  let B = io(URL(), { transports: ['websocket'] });
  let B2 = null;
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'pA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'pB' });
    const RID = created.roomId;

    // A（黑）走一步 → 轮到白（B）
    const om = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    await om;

    // B 断线（此时轮到 B）→ 应暂停计时
    const pauseP = once(A, 'clock-pause');
    B.close();
    B = null;
    const pause = await pauseP;
    assert.equal(pause.turn, 'white');
    assert.equal(typeof pause.clock.white, 'number');

    // B 重连 → 应恢复计时
    B2 = io(URL(), { transports: ['websocket'] });
    await wait(500);
    const resumeP = once(A, 'clock-resume');
    const res = await emit(B2, 'rejoin-room', { roomId: RID, playerId: 'pB', seq: 1 });
    assert.equal(res.ok, true);
    const resume = await resumeP;
    assert.equal(resume.turn, 'white');
  } finally {
    A.close();
    if (B) B.close();
    if (B2) B2.close();
  }
});

test('服务端权威规则：非法着法被拒绝且不推进序号 / 不广播', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'authA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'authB' });
    const RID = created.roomId;

    const om = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    await om;

    // 白方落子到已有黑子的位置 → 规则引擎拒绝
    const rej1 = once(B, 'move-rejected');
    B.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 2 });
    const r1 = await rej1;
    assert.equal(r1.reason, 'illegal-move');
    assert.equal(r1.seq, 1, '被拒后权威序号仍是 1');

    // 越界坐标 → 拒绝
    const rej2 = once(B, 'move-rejected');
    B.emit('move', { roomId: RID, moveData: { row: 99, col: 0 }, seq: 2 });
    const r2 = await rej2;
    assert.equal(r2.reason, 'illegal-move');

    // 合法落子才能推进
    const om2 = once(A, 'opponent-move');
    B.emit('move', { roomId: RID, moveData: { row: 10, col: 10 }, seq: 2 });
    assert.equal((await om2).moveData.row, 10);
  } finally {
    A.close();
    B.close();
  }
});

test('服务端权威规则：国象 / 象棋走法校验器在服务端生效', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    // 国际象棋：白方 e2-e4 合法，黑方车跳格非法
    const created = await emit(A, 'create-room', { gameType: 'chess', playerId: 'authC1' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'chess', playerId: 'authC2' });
    const RID = created.roomId;

    const om = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { fromRow: 6, fromCol: 4, toRow: 4, toCol: 4 }, seq: 1 });
    assert.equal((await om).moveData.toRow, 4);

    const rej = once(B, 'move-rejected');
    B.emit('move', { roomId: RID, moveData: { fromRow: 0, fromCol: 0, toRow: 2, toCol: 0 }, seq: 2 });
    assert.equal((await rej).reason, 'illegal-move');

    const om2 = once(A, 'opponent-move');
    B.emit('move', { roomId: RID, moveData: { fromRow: 1, fromCol: 4, toRow: 3, toCol: 4 }, seq: 2 });
    assert.equal((await om2).moveData.fromCol, 4);
  } finally {
    A.close();
    B.close();
  }
});

test('服务端权威规则：五子连珠终局后胜者由服务端判定', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'wA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'wB' });
    const RID = created.roomId;

    for (let i = 0; i < 4; i++) {
      const omB = once(B, 'opponent-move');
      A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 + i }, seq: i * 2 + 1 });
      await omB;
      if (i < 4) {
        const omA = once(A, 'opponent-move');
        B.emit('move', { roomId: RID, moveData: { row: 5, col: 5 + i }, seq: i * 2 + 2 });
        await omA;
      }
    }
    // 黑方第 5 子连五
    const omFinal = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 13 }, seq: 9 });
    await omFinal;

    // 客户端谎报对手赢，服务端仍按规则引擎判定的黑胜
    const rr = once(B, 'rematch-request');
    A.emit('rematch-request', { roomId: RID, winner: 'white' });
    assert.equal((await rr).winner, 'black');
  } finally {
    A.close();
    B.close();
  }
});

test('联机刷新恢复：rejoin seq=0 返回全量着法（带落子方与先手方）', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  let A2 = null;
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'resA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'resB' });
    const RID = created.roomId;

    const om1 = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    await om1;
    const om2 = once(A, 'opponent-move');
    B.emit('move', { roomId: RID, moveData: { row: 10, col: 10 }, seq: 2 });
    await om2;

    // 模拟页面刷新：旧连接断开，新连接带 seq=0 重连
    A.close();
    await wait(300);
    A2 = io(URL(), { transports: ['websocket'] });
    await wait(500);
    const res = await emit(A2, 'rejoin-room', { roomId: RID, playerId: 'resA', seq: 0 });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'playing');
    assert.equal(res.side, 'black');
    assert.equal(res.opponentSide, 'white');
    assert.equal(res.firstSide, 'black');
    assert.equal(res.seq, 2);
    assert.equal(res.moves.length, 2, 'seq=0 应回传完整着法用于重建棋盘');
    assert.equal(res.moves[0].side, 'black');
    assert.equal(res.moves[0].moveData.row, 9);
    assert.equal(res.moves[1].side, 'white');
    assert.equal(res.moves[1].moveData.row, 10);
  } finally {
    if (A) A.close();
    B.close();
    if (A2) A2.close();
  }
});

test('等待中的房间：房主断线给宽限期，可重新连接恢复等待态', async () => {
  let A = io(URL(), { transports: ['websocket'] });
  let A2 = null;
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'waitA' });
    A.close();
    A = null;
    await wait(300);

    A2 = io(URL(), { transports: ['websocket'] });
    await wait(450);
    const res = await emit(A2, 'rejoin-room', { roomId: created.roomId, playerId: 'waitA', seq: 0 });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'waiting');
    assert.equal(res.side, 'black');
    assert.deepEqual(res.moves, []);
  } finally {
    if (A) A.close();
    if (A2) A2.close();
  }
});

test('观战：中途加入拿历史着法、实时收广播、只读不可走子', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  const S = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'spA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'spB' });
    const RID = created.roomId;

    const om1 = once(B, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 9, col: 9 }, seq: 1 });
    await om1;

    const res = await emit(S, 'spectate-room', { roomId: RID });
    assert.equal(res.ok, true);
    assert.equal(res.gameType, 'gomoku');
    assert.equal(res.hostSide, 'black');
    assert.equal(res.joinerSide, 'white');
    assert.equal(res.status, 'playing');
    assert.equal(res.moves.length, 1, '中途加入应拿到已发生的着法');
    assert.equal(res.moves[0].side, 'black');
    assert.equal(res.spectatorCount, 1);

    // 观战中收到实时广播
    const sMove = once(S, 'opponent-move');
    B.emit('move', { roomId: RID, moveData: { row: 10, col: 10 }, seq: 2 });
    const sEv = await sMove;
    assert.equal(sEv.moveData.row, 10);
    assert.equal(sEv.side, 'white');

    // 只读：观战者发走子无效
    const noCheat = never(A, 'opponent-move', 300);
    S.emit('move', { roomId: RID, moveData: { row: 0, col: 0 }, seq: 3 });
    assert.equal(await noCheat, true, '观战者不能落子');

    // 真实玩家继续走（序号未被观战者污染）
    const omNext = once(S, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 0, col: 1 }, seq: 3 });
    assert.equal((await omNext).moveData.row, 0);
  } finally {
    A.close();
    B.close();
    S.close();
  }
});

test('观战人数上限：超过 MAX_SPECTATORS 被拒绝，退出后可补位', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  const S1 = io(URL(), { transports: ['websocket'] });
  const S2 = io(URL(), { transports: ['websocket'] });
  const S3 = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'capA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'capB' });
    const RID = created.roomId;

    assert.equal((await emit(S1, 'spectate-room', { roomId: RID })).ok, true);
    assert.equal((await emit(S2, 'spectate-room', { roomId: RID })).ok, true);
    const full = await emit(S3, 'spectate-room', { roomId: RID });
    assert.equal(full.error, '观战人数已满');

    S1.emit('leave-room');
    await wait(200);
    assert.equal((await emit(S3, 'spectate-room', { roomId: RID })).ok, true);
  } finally {
    A.close();
    B.close();
    S1.close();
    S2.close();
    S3.close();
  }
});

test('围棋观战：棋盘大小随房间、停着广播带落子方、双停着由服务端终局', async () => {
  const A = io(URL(), { transports: ['websocket'] });
  const B = io(URL(), { transports: ['websocket'] });
  const S = io(URL(), { transports: ['websocket'] });
  try {
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'go', playerId: 'gA', boardSize: 19 });
    assert.equal(created.boardSize, 19);
    const joined = await emit(B, 'join-room', { roomId: created.roomId, gameType: 'go', playerId: 'gB' });
    assert.equal(joined.boardSize, 19);
    const RID = created.roomId;

    const sp = await emit(S, 'spectate-room', { roomId: RID });
    assert.equal(sp.ok, true);
    assert.equal(sp.boardSize, 19);

    const om = once(S, 'opponent-move');
    A.emit('move', { roomId: RID, moveData: { row: 18, col: 18 }, seq: 1 });
    assert.equal((await om).side, 'black');

    const sPass = once(S, 'opponent-pass');
    B.emit('pass', { roomId: RID, seq: 2 });
    assert.equal((await sPass).side, 'white');

    const sPass2 = once(S, 'opponent-pass');
    A.emit('pass', { roomId: RID, seq: 3 });
    assert.equal((await sPass2).side, 'black');

    // 服务端规则引擎已点目定胜负：客户端上报 null 也以服务端为准
    const rr = once(B, 'rematch-request');
    A.emit('rematch-request', { roomId: RID, winner: null });
    const rq = await rr;
    assert.ok(rq.winner === 'black' || rq.winner === 'white', '服务端应给出围棋胜方');
  } finally {
    A.close();
    B.close();
    S.close();
  }
});

test('超时：一方不出子，服务端到点自动判负（回归）', async () => {
  // 单独起一个 TURN_MS 很短的服务：原先只有「有人走子」才结算超时，
  // 一方挂机不出子时对局会永远挂着。
  const port = await freePort();
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), TURN_MS: '1500' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const A = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  const B = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  try {
    await waitForPort(port);
    await wait(300);
    const created = await emit(A, 'create-room', { gameType: 'gomoku', playerId: 'tA' });
    await emit(B, 'join-room', { roomId: created.roomId, gameType: 'gomoku', playerId: 'tB' });

    // 双方都不走子 → 先手（黑）超时，定时器在 1500+500ms 后触发
    const fall = await once(B, 'flag-fall', 8000);
    assert.equal(fall.side, 'black', '先手方超时判负');
  } finally {
    A.close();
    B.close();
    srv.kill();
  }
});
