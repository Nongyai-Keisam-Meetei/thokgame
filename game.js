// Raft physics. Runs only on the server, so every player sees the same raft.
// Each rider stands in one quarter of the round raft: [left/right, back/front].
const QUARTER = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
const STAND = 1.65;                 // distance of a rider from the centre
const MIN_PHI = 0.34, MAX_PHI = 1.23; // how close a rider can get to each divider
const RAFT_R = 2.2;

function seatPos(seat, phi) {
  const [sx, sz] = QUARTER[seat];
  return [sx * STAND * Math.sin(phi), sz * STAND * Math.cos(phi)];
}

// Walks each rider towards their slider position: 0 = screen left, 1 = screen right,
// null = stay put. Returns true if anyone moved.
function move(S, targets, dt) {
  let moved = false;
  QUARTER.forEach(([sx], i) => {
    if (targets[i] == null) return;
    const goal = MIN_PHI + (sx > 0 ? targets[i] : 1 - targets[i]) * (MAX_PHI - MIN_PHI);
    const gap = goal - S.phi[i];
    if (!gap) return;
    S.phi[i] = Math.abs(gap) <= 1.4 * dt ? goal : S.phi[i] + Math.sign(gap) * 1.4 * dt;
    moved = true;
  });
  return moved;
}
const ROCKS = [[-3, -22, 2.2], [4, -42, 2.6]];
const FINISH_Z = -85;

function newState() {
  return { x: 0, z: 0, a: 0, vx: 0, vz: 0, w: 0, p: 0, pv: 0, r: 0, rv: 0,
    t: 0, hits: 0, time: 0, gas: [1, 1, 1, 1], phi: [0.79, 0.79, 0.79, 0.79], firing: [false, false, false, false] };
}

function hit(S, cx, cz, min) {
  const dx = S.x - cx, dz = S.z - cz, d = Math.hypot(dx, dz) || 1;
  if (d >= min) return;
  const nx = dx / d, nz = dz / d, v = S.vx * nx + S.vz * nz;
  S.x = cx + nx * min; S.z = cz + nz * min;
  if (v < 0) {
    S.vx -= 1.4 * v * nx; S.vz -= 1.4 * v * nz;
    if (v < -1) { S.hits++; S.w += Math.random() - 0.5; S.pv += nz; S.rv -= nx; }
  }
}

// Advances a running game. Returns true on the step that crosses the finish line.
function step(S, held, dt) {
  S.time += dt; S.t += dt;
  let tp = 0, tr = 0;
  QUARTER.forEach((_, i) => {
    const [x, z] = seatPos(i, S.phi[i]);
    S.firing[i] = !!held[i] && S.gas[i] > 0.02;
    if (S.firing[i]) {
      S.gas[i] -= dt * 0.4;
      const f = z > 0 ? 4.5 : -2.8;
      S.vx += Math.sin(S.a) * f * dt; S.vz -= Math.cos(S.a) * f * dt;
      S.w -= (x / 1.2) * 0.7 * dt; // further out turns harder
      tp -= z * 0.06; tr += x * 0.07;
    } else {
      S.gas[i] = Math.min(1, S.gas[i] + (held[i] ? 0 : dt * 0.3));
    }
  });
  const drag = Math.exp(-0.45 * dt);
  S.vx *= drag; S.vz *= drag; S.w *= Math.exp(-1.1 * dt);
  S.vz -= 0.35 * dt; S.a += S.w * dt; S.x += S.vx * dt; S.z += S.vz * dt;
  if (Math.abs(S.x) > 7.5) hit(S, Math.sign(S.x) * 10, S.z, 2.5);
  if (S.z > 5) { S.z = 5; S.vz = 0; }
  ROCKS.forEach(([x, z, r]) => hit(S, x, z, r + RAFT_R));
  const rot = S.time * 0.7, ux = Math.cos(rot), uz = -Math.sin(rot);
  const k = Math.max(-5, Math.min(5, S.x * ux + (S.z + 64) * uz));
  hit(S, k * ux, -64 + k * uz, RAFT_R + 0.5);
  S.pv += ((tp - S.p) * 14 - S.pv * 2.5) * dt; S.p += S.pv * dt;
  S.rv += ((tr - S.r) * 14 - S.rv * 2.5) * dt; S.r += S.rv * dt;
  return S.z < FINISH_Z;
}

module.exports = { newState, step, move, seatPos };
