const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const game = require('./game');
const createLeaderboard = require('./leaderboard');

const PORT = process.env.PORT || 3000;
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 200;
const board = createLeaderboard(process.env.DATA_DIR || path.join(__dirname, 'data'));
const rooms = new Map();

// Only these files are ever served.
const pub = (f) => path.join(__dirname, 'public', f);
const FILES = {
  '/': [pub('index.html'), 'text/html; charset=utf-8'],
  '/client.js': [pub('client.js'), 'text/javascript'],
  '/three.min.js': [require.resolve('three/build/three.min.js'), 'text/javascript'],
};

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') return res.end('ok');
  if (url === '/api/leaderboard') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(board.top()));
  }
  const entry = Object.hasOwn(FILES, url) && FILES[url];
  if (!entry) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': entry[1], 'cache-control': 'no-cache' });
  fs.createReadStream(entry[0]).pipe(res);
});

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const broadcast = (room, msg) => room.players.forEach((p) => send(p.ws, msg));

// One rider per player. Seats 0 and 1 are at the back, so they fill first.
const owner = (room, seat) => room.players.find((p) => p.seat === seat);
const freeSeat = (room) => [0, 1, 2, 3].find((s) => !owner(room, s));

const letGo = (p) => { p.held = false; };

function sendRoom(room) {
  const seats = [0, 1, 2, 3].map((s) => (owner(room, s) || {}).name || null);
  room.players.forEach((p) => send(p.ws, {
    type: 'room', code: room.code, you: p.seat, seats, players: room.players.map((q) => q.name),
  }));
}

function snapshot(room) {
  const S = room.state;
  const n = (v) => Math.round(v * 1000) / 1000;
  return {
    type: 'state', phase: room.phase, time: n(S.time), t: n(S.t), hits: S.hits,
    x: n(S.x), z: n(S.z), a: n(S.a), p: n(S.p), r: n(S.r),
    gas: S.gas.map(n), phi: S.phi.map(n), firing: S.firing,
  };
}

function restart(room, phase) {
  room.state = game.newState();
  room.phase = phase;
  room.players.forEach((p) => { letGo(p); p.target = null; });
}

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  while (rooms.has(code));
  return code;
}

const cleanName = (v) =>
  (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, 16) : '') || 'Gasser';

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

wss.on('connection', (ws) => {
  let room = null, player = null, budget = 120;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  const refill = setInterval(() => { budget = 120; }, 1000);

  function leave() {
    if (!room) return;
    room.players.splice(room.players.indexOf(player), 1);
    if (!room.players.length) rooms.delete(room.code);
    else sendRoom(room);
    room = player = null;
  }

  ws.on('message', (data) => {
    if (--budget < 0) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (m.type === 'create' || m.type === 'join') {
      leave();
      let target;
      if (m.type === 'create') {
        if (rooms.size >= MAX_ROOMS) return send(ws, { type: 'error', message: 'Server is full. Try again soon.' });
        target = { code: newCode(), players: [], state: game.newState(), phase: 'waiting' };
        rooms.set(target.code, target);
      } else {
        target = rooms.get(String(m.code || '').toUpperCase());
        if (!target) return send(ws, { type: 'error', message: 'No room with that code.' });
        if (target.players.length >= 4) return send(ws, { type: 'error', message: 'That room already has 4 players.' });
      }
      room = target;
      player = { ws, name: cleanName(m.name), seat: freeSeat(room), held: false, target: null };
      room.state.phi[player.seat] = 0.79;
      room.players.push(player);
      sendRoom(room);
      send(ws, snapshot(room));
    } else if (!room) {
      return;
    } else if (m.type === 'press') {
      player.held = !!m.down;
    } else if (m.type === 'slide') {
      if (Number.isFinite(m.pos)) player.target = Math.max(0, Math.min(1, m.pos));
    } else if (m.type === 'start' && room.phase === 'waiting' && room.players.length > 1) {
      room.phase = 'running';
      broadcast(room, snapshot(room));
    } else if (m.type === 'restart') {
      restart(room, 'waiting');
      broadcast(room, snapshot(room));
    } else if (m.type === 'leave') {
      leave();
    }
  });

  ws.on('close', () => { clearInterval(refill); leave(); });
});

const DT = 1 / 60;
let last = Date.now(), acc = 0, ticks = 0;
const loop = setInterval(() => {
  const now = Date.now();
  acc = Math.min(acc + (now - last) / 1000, 0.25);
  last = now;
  while (acc >= DT) {
    acc -= DT;
    ticks++;
    for (const room of rooms.values()) {
      const targets = [0, 1, 2, 3].map((s) => owner(room, s)?.target ?? null);
      const moving = room.phase !== 'done' && game.move(room.state, targets, DT);
      if (room.phase === 'running') {
        const held = [0, 1, 2, 3].map((s) => !!owner(room, s)?.held);
        if (game.step(room.state, held, DT)) {
          room.phase = 'done';
          room.state.firing.fill(false);
          board.add({
            team: room.players.map((p) => p.name),
            time: Math.round(room.state.t * 10) / 10,
            crashes: room.state.hits,
            date: new Date().toISOString().slice(0, 10),
          });
          broadcast(room, snapshot(room));
          broadcast(room, { type: 'finished' });
        }
      }
      if (ticks % 2 === 0 && (moving || room.phase === 'running')) broadcast(room, snapshot(room));
    }
  }
}, 1000 / 60);

// Drop connections that have silently died.
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
  });
}, 15000);

process.on('SIGTERM', () => {
  clearInterval(loop);
  clearInterval(heartbeat);
  wss.clients.forEach((ws) => ws.close(1001));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
});

server.listen(PORT, () => console.log(`Gas Raft Gang on http://localhost:${PORT}`));
