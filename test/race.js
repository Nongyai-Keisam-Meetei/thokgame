// Starts the server, fills a room with four bots and checks a full race.
const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');

const PORT = 3999;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raft-'));
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], {
  env: { ...process.env, PORT, DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'],
});

const bot = (name) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const b = { ws, name, seen: [], send: (m) => ws.send(JSON.stringify(m)) };
  ws.on('message', (d) => { const m = JSON.parse(d); b.seen.push(m); b[m.type] = m; });
  ws.on('open', () => resolve(b));
});
const until = async (fn, ms = 240000) => {
  for (const end = Date.now() + ms; !fn();) {
    assert(Date.now() < end, 'timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

(async () => {
  await new Promise((r) => srv.stdout.once('data', r));
  const bots = [await bot('A')];
  bots[0].send({ type: 'create', name: 'A' });
  await until(() => bots[0].room);
  const code = bots[0].room.code;
  for (const n of ['B', 'C', 'D']) {
    const b = await bot(n);
    b.send({ type: 'join', code: code.toLowerCase(), name: n });
    await until(() => b.room);
    bots.push(b);
  }
  const extra = await bot('E');
  extra.send({ type: 'join', code, name: 'E' });
  await until(() => extra.error);
  assert.match(extra.error.message, /4 players/);
  await until(() => bots.every((b) => b.room.players.length === 4));

  bots[1].send(null);
  bots[1].ws.send('not json');
  bots[0].send({ type: 'start' });
  await until(() => bots[3].state.phase === 'running');

  // A press only affects the sender's own rider.
  bots[1].send({ type: 'press', down: true });
  await until(() => bots[0].state.firing[1]);
  assert.strictEqual(bots[0].state.firing[0], false);
  bots[1].send({ type: 'press', down: false });

  // Sliding moves only your own rider, within their quarter (seat 0 is mirrored).
  bots[0].send({ type: 'slide', pos: -5 });
  await until(() => bots[0].state.phi[0] === 1.23);
  assert.strictEqual(bots[0].state.phi[2], 0.79);
  bots[0].send({ type: 'slide', pos: 1 });
  await until(() => bots[0].state.phi[0] === 0.34);
  bots[0].send({ type: 'restart' });
  await until(() => bots[0].state.phase === 'waiting' && bots[0].state.phi[0] === 0.79);
  bots[0].send({ type: 'start' });
  await until(() => bots[0].state.phase === 'running');

  // Simple steering: back seats push and correct the heading; if the raft stops
  // making progress (pinned on a rock), the front seats back it out.
  let mark = 0, markZ = 0, backUntil = 0;
  const held = [false, false, false, false];
  const steer = setInterval(() => {
    const s = bots[0].state;
    const targetX = s.z > -30 ? 3 : s.z > -52 ? -4 : s.z > -75 ? -5 : 0;
    const err = Math.max(-0.5, Math.min(0.5, (targetX - s.x) * 0.25)) - s.a;
    if (s.t - mark > 4) {
      if (markZ - s.z < 2) backUntil = s.t + 2.5;
      mark = s.t; markZ = s.z;
    }
    const back = s.t < backUntil;
    [!back && err > -0.1, !back && err < 0.1, back, back].forEach((down, seat) => {
      if (down === held[seat]) return;
      held[seat] = down;
      bots[seat].send({ type: 'press', down });
    });
  }, 50);

  await until(() => bots.every((b) => b.finished));
  clearInterval(steer);
  const end = bots[2].state;
  assert.strictEqual(end.phase, 'done');
  const rows = await (await fetch(`http://localhost:${PORT}/api/leaderboard`)).json();
  assert.deepStrictEqual(rows[0].team, ['A', 'B', 'C', 'D']);
  assert.strictEqual((await fetch(`http://localhost:${PORT}/../server.js`)).status, 404);

  bots[3].ws.close();
  await until(() => bots[0].room.players.length === 3);
  console.log(`PASS: 4 players finished in ${rows[0].time}s with ${rows[0].crashes} crashes`);
  srv.kill(); process.exit(0);
})().catch((e) => { console.error(e); srv.kill(); process.exit(1); });
