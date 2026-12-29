const $ = (id) => document.getElementById(id), T = THREE;
const COL = ['#ff8a5c', '#ffd84d', '#c99bff', '#7ee081'];
const QUARTER = [[-1, 1], [1, 1], [-1, -1], [1, -1]]; // must match game.js
const seatPos = (i, phi) => [QUARTER[i][0] * 1.65 * Math.sin(phi), QUARTER[i][1] * 1.65 * Math.cos(phi)];
const PLACE = ['back left', 'back right', 'front left', 'front right'];

// ---------- Scene ----------
const R = new T.WebGLRenderer({ antialias: true });
document.body.prepend(R.domElement);
R.setPixelRatio(Math.min(devicePixelRatio, 2));
R.shadowMap.enabled = true;
const scene = new T.Scene();
scene.background = new T.Color('#8fd0e8');
scene.fog = new T.Fog('#8fd0e8', 35, 90);
const cam = new T.PerspectiveCamera(60, 1, 0.1, 200);
function size() { R.setSize(innerWidth, innerHeight); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); }
addEventListener('resize', size); size();
scene.add(new T.HemisphereLight('#fff', '#356', 0.8));
const sun = new T.DirectionalLight('#fff', 0.6);
sun.position.set(10, 20, 5); sun.castShadow = true; scene.add(sun, sun.target);
Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
const mat = (c) => new T.MeshLambertMaterial({ color: c });
function mesh(geo, c, x, y, z, parent = scene) {
  const m = new T.Mesh(geo, mat(c)); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m;
}
const box = (w, h, d) => new T.BoxGeometry(w, h, d);
const water = mesh(new T.PlaneGeometry(20, 130, 20, 130), '#238bb0', 0, 0, -45);
water.rotation.x = -Math.PI / 2; water.castShadow = false;
for (const s of [-1, 1]) {
  mesh(box(8, 2, 130), '#4f9d55', s * 14, 0, -45);
  for (let z = 10; z > -100; z -= 9) mesh(new T.ConeGeometry(1.4, 4, 7), '#2f6b3c', s * (12 + Math.abs(z % 4)), 3, z);
}
for (let i = 0; i < 20; i++) mesh(box(1, 0.1, 1), i % 2 ? '#fff' : '#111', i - 9.5, 0.25, -85);
[[-3, -22, 2.2], [4, -42, 2.6]].forEach(([x, z, r]) => mesh(new T.DodecahedronGeometry(r), '#6b747c', x, 0.4, z));
const log = mesh(box(10, 1, 1), '#5c3a1e', 0, 0.6, -64);
mesh(new T.CylinderGeometry(0.8, 0.8, 2, 10), '#444', 0, 0.5, -64);

const raft = new T.Group(), deck = new T.Group(); raft.add(deck); scene.add(raft);
// Round raft: logs cut to the circle, a rope rim and two crossed dividers.
for (let i = -4; i <= 4; i++) {
  const x = i * 0.5, len = 2 * Math.sqrt(2.3 * 2.3 - x * x);
  const l = mesh(new T.CylinderGeometry(0.26, 0.26, len, 10), i % 2 ? '#a8713d' : '#946132', x, 0, 0, deck);
  l.rotation.x = Math.PI / 2;
}
const rim = mesh(new T.TorusGeometry(2.3, 0.14, 8, 48), '#d8c08a', 0, 0.12, 0, deck);
rim.rotation.x = Math.PI / 2;
mesh(box(4.5, 0.4, 0.14), '#e8d3a0', 0, 0.42, 0, deck);
mesh(box(0.14, 0.4, 4.5), '#e8d3a0', 0, 0.42, 0, deck);
const riders = QUARTER.map((_, i) => {
  const g = new T.Group(); g.position.y = 0.3; deck.add(g);
  const dark = '#14141c';
  mesh(new T.CylinderGeometry(0.28, 0.45, 1, 12), dark, 0, 0.55, 0, g);
  mesh(new T.SphereGeometry(0.38, 16, 12), dark, 0, 1.4, 0, g);
  const ring = mesh(new T.TorusGeometry(0.47, 0.08, 8, 20), COL[i], 0, 0.12, 0, g); ring.rotation.x = Math.PI / 2;
  return g;
});

// ---------- Sound ----------
let ac;
function unlockAudio() { try { ac = ac || new AudioContext(); ac.resume(); } catch (e) {} }
addEventListener('pointerdown', unlockAudio);
addEventListener('keydown', unlockAudio);
function toot(i) {
  if (!ac || ac.state !== 'running') return;
  const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(80 + i * 18 + Math.random() * 30, t);
  o.frequency.linearRampToValueAtTime(40, t + 0.2);
  g.gain.setValueAtTime(0.1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.23);
}

// ---------- Network ----------
let ws, room = null, lastError = '';
const REST = { phase: 'waiting', time: 0, t: 0, hits: 0, x: 0, z: 0, a: 0, p: 0, r: 0, gas: [1, 1, 1, 1], phi: [0.79, 0.79, 0.79, 0.79], firing: [] };
let latest = REST, snaps = [];
const send = (msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };

function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => {
    $('error').textContent = lastError;
    // After a dropped connection, try to get back into the same room.
    if (room) send({ type: 'join', code: room.code, name: myName() });
  };
  ws.onclose = () => {
    $('error').textContent = 'Connection lost. Reconnecting...';
    if (room) $('info').textContent = 'Connection lost. Reconnecting...';
    releaseAll();
    setTimeout(connect, 1500);
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'room') enterRoom(m);
    else if (m.type === 'state') onState(m);
    else if (m.type === 'finished') loadBoard();
    else if (m.type === 'error') { showLobby(); lastError = $('error').textContent = m.message; }
  };
}

function onState(m) {
  if (m.phase !== latest.phase && m.phase === 'waiting') { snaps = []; releaseAll(); $('slider').value = 50; }
  latest = m;
  snaps.push({ at: performance.now(), s: m });
  if (snaps.length > 30) snaps.shift();
  updateHud();
}

// Draw slightly in the past and blend between snapshots, to hide network jitter.
function view(now) {
  const at = now - 100;
  while (snaps.length > 2 && snaps[1].at <= at) snaps.shift();
  const [a, b] = snaps;
  if (!b) return a ? a.s : REST;
  const k = Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at || 1)));
  const out = { ...b.s };
  for (const key of ['x', 'z', 'a', 'p', 'r', 'time']) out[key] = a.s[key] + (b.s[key] - a.s[key]) * k;
  out.phi = b.s.phi.map((v, i) => a.s.phi[i] + (v - a.s.phi[i]) * k);
  return out;
}

// ---------- Lobby and HUD ----------
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
};
const myName = () => $('name').value.trim();
$('name').value = store.get('name') || '';
const invited = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 4);
$('code').value = invited;

function go(msg) {
  lastError = $('error').textContent = '';
  store.set('name', myName());
  send({ ...msg, name: myName() });
}
$('create').onclick = () => go({ type: 'create' });
$('join').onsubmit = (e) => { e.preventDefault(); go({ type: 'join', code: $('code').value.trim() }); };
$('start').onclick = () => { send({ type: 'start' }); $('start').blur(); };
$('re').onclick = () => { send({ type: 'restart' }); $('re').blur(); };
$('leave').onclick = () => { send({ type: 'leave' }); showLobby(); };
$('invite').onclick = async () => {
  const link = location.origin + '/?room=' + room.code;
  try { await navigator.clipboard.writeText(link); $('invite').textContent = 'Copied'; }
  catch (e) { prompt('Share this link', link); }
  setTimeout(() => { $('invite').textContent = 'Copy invite link'; }, 1500);
};

function enterRoom(m) {
  releaseAll();
  if (!room || room.you !== m.you) $('slider').value = 50;
  room = m;
  $('lobby').hidden = true; $('ui').hidden = false;
  document.activeElement.blur();
  history.replaceState(null, '', '/?room=' + m.code);
  $('roomline').textContent = 'Room ' + m.code + ' · ' + m.players.join(', ') + ' (' + m.players.length + '/4)';
  $('controls').style.setProperty('--c', COL[m.you]);
  $('fart').textContent = 'FART (' + PLACE[m.you] + (m.you < 2 ? ', push)' : ', brake)');
  updateHud();
}

function showLobby() {
  releaseAll();
  room = null; latest = REST; snaps = [];
  $('lobby').hidden = false; $('ui').hidden = true;
  history.replaceState(null, '', '/');
  loadBoard();
}

function updateHud() {
  if (!room) return;
  const s = latest;
  $('start').hidden = s.phase !== 'waiting';
  $('re').hidden = s.phase === 'waiting';
  $('start').disabled = room.players.length < 2;
  const role = room.you < 2 ? 'You push.' : 'You brake.';
  $('info').textContent = s.phase === 'done' ? 'Finished with ' + s.hits + ' crashes. Press Restart to go again.'
    : s.phase === 'waiting' && room.players.length < 2 ? 'Waiting for at least one more player.'
    : role + ' Slide to move on the raft.';
  $('time').textContent = s.t.toFixed(1) + ' s, ' + Math.max(0, Math.round(85 + s.z)) + ' m to go';
}

async function loadBoard() {
  try {
    const rows = await (await fetch('/api/leaderboard')).json();
    $('board').replaceChildren(...rows.map((r) => {
      const li = document.createElement('li');
      li.textContent = r.time.toFixed(1) + ' s, ' + r.crashes + ' crashes: ' + r.team.join(', ');
      return li;
    }));
    $('boardwrap').hidden = !rows.length;
  } catch (e) {}
}

// ---------- Controls ----------
const fart = $('fart'), slider = $('slider');
let held = false;
function press(down) {
  if ((down && !room) || held === down) return;
  held = down;
  fart.classList.toggle('on', down);
  send({ type: 'press', down });
}
const releaseAll = () => press(false);
fart.onpointerdown = (e) => { fart.setPointerCapture(e.pointerId); press(true); };
fart.onpointerup = fart.onpointercancel = fart.onlostpointercapture = releaseAll;
fart.oncontextmenu = (e) => e.preventDefault();

// The slider is driven by pointer events, so it works while another finger holds FART.
function slide(value) {
  slider.value = value;
  send({ type: 'slide', pos: slider.value / 100 });
}
function drag(e) {
  const r = slider.getBoundingClientRect();
  slide(Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)));
}
slider.onpointerdown = (e) => { e.preventDefault(); slider.setPointerCapture(e.pointerId); drag(e); };
slider.onpointermove = (e) => { if (slider.hasPointerCapture(e.pointerId)) drag(e); };
slider.oninput = () => slide(slider.value);

// Keyboard: space farts, A/D or the arrow keys move.
for (const [ev, down] of [['keydown', true], ['keyup', false]]) {
  addEventListener(ev, (e) => {
    if (!room || e.target.tagName === 'INPUT' && e.target !== slider) return;
    const key = e.key.toLowerCase();
    if (key === ' ') { e.preventDefault(); press(down); return; }
    const step = { a: -8, arrowleft: -8, d: 8, arrowright: 8 }[key];
    if (step && down) { e.preventDefault(); slide(Number(slider.value) + step); }
  });
}
addEventListener('blur', releaseAll);

// ---------- Render loop ----------
let last = 0, puffs = [];
const cool = [0, 0, 0, 0];
const look = new T.Vector3(0, 0, -4), goal = new T.Vector3();
cam.position.set(0, 8, 11);
function loop(now) {
  const dt = Math.min(0.033, (now - last) / 1000 || 0); last = now;
  const S = view(now), idle = now / 1000;
  log.rotation.y = S.time * 0.7;
  raft.position.set(S.x, 0.25 + Math.sin(idle * 1.6) * 0.08, S.z);
  raft.rotation.y = -S.a;
  deck.rotation.set(S.p + Math.sin(idle * 1.1) * 0.02, 0, S.r + Math.sin(idle * 1.4) * 0.025);
  riders.forEach((g, i) => {
    const [x, z] = seatPos(i, S.phi[i]);
    g.visible = !!(room && room.seats[i]);
    g.position.x = x; g.position.z = z;
    g.scale.y = S.firing[i] ? 0.8 : 1;
    if (room && i === room.you) fart.style.opacity = 0.45 + 0.55 * Math.max(0, S.gas[i]);
    cool[i] -= dt;
    if (!S.firing[i] || cool[i] > 0) return;
    cool[i] = 0.16;
    toot(i);
    const m = mesh(new T.SphereGeometry(0.35, 8, 6), COL[i], 0, 0, 0);
    m.material.transparent = true; m.castShadow = false;
    const c = Math.cos(S.a), s = Math.sin(S.a), lz = z + Math.sign(z);
    m.position.set(S.x + x * c - lz * s, 0.6, S.z + x * s + lz * c);
    puffs.push({ m, l: 1 });
  });
  puffs = puffs.filter((p) => {
    p.l -= dt;
    p.m.scale.setScalar(1 + (1 - p.l) * 2); p.m.position.y += dt * 0.8; p.m.material.opacity = Math.max(0, p.l * 0.7);
    if (p.l > 0) return true;
    scene.remove(p.m); p.m.geometry.dispose(); p.m.material.dispose(); return false;
  });
  const k = 1 - Math.exp(-2 * dt), far = cam.aspect < 1 ? 1.4 : 1;
  cam.position.lerp(goal.set(S.x * 0.7, 8 * far, S.z + 11 * far), k);
  look.lerp(goal.set(S.x, 0, S.z - 4), k * 2);
  cam.lookAt(look);
  sun.position.set(S.x + 10, 20, S.z + 5); sun.target.position.set(S.x, 0, S.z);
  R.render(scene, cam);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
loadBoard();
connect();
