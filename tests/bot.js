// Neon Barrage v0.2.0 — bot harness (anti-slop gates).
// Run: node tests/bot.js
//
// Gates:
//  - Solver (stepped-grid search over azimuth/elevation/power,
//    coarse-to-fine) clears all 12 ranges in exactly par shells,
//    replayed through the public stepAim/fire inputs — stepped
//    aiming is provably the skill.
//  - No-input bot (never fires) never clears.
//  - Random-aim bot (uniform random aim per shell, 50 seeds per
//    range) clears 0/50 on every range: flailing is not aiming.
//  - Spam-fire bot (same aim every shell) fails every range:
//    one aim cannot tour every beacon.
import {
  RANGES, startRange, solveRange, stepAim, fire, step,
  beaconsDestroyed, mulberry32,
} from '../physics.js';

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

// Step the aim to a target value through the public stepAim input
// (coarse taps when far, fine taps when close) — the same path a
// player's taps take.
function stepTo(sim, axis, target) {
  const coarseStep = axis === 'power' ? 8 : 4;
  let guard = 0;
  while (sim.aim[axis] !== target && guard++ < 300) {
    const diff = target - sim.aim[axis];
    const dir = diff > 0 ? 1 : -1;
    const r = stepAim(sim, axis, dir, Math.abs(diff) >= coarseStep);
    if (r !== 'ok') break;
  }
  sim.events.length = 0;
}
function setAim(sim, aim) {
  stepTo(sim, 'az', aim.az);
  stepTo(sim, 'el', aim.el);
  stepTo(sim, 'power', aim.power);
}
function flyOut(sim) {
  let t = 0;
  while (sim.shell && t < 15) { step(sim, 1 / 60); t += 1 / 60; }
  sim.events.length = 0;
}
function playShots(sim, shots) {
  for (const s of shots) {
    if (sim.phase !== 'playing') break;
    setAim(sim, s);
    fire(sim);
    flyOut(sim);
  }
  return sim;
}

// ---------------------------------------------------------------- solver gate
for (const range of RANGES) {
  const t0 = Date.now();
  const sol = solveRange(range);
  check(`range ${range.id} ${range.name}: solver certifies par ${range.parShells}`,
    sol.cleared && sol.shells === range.parShells,
    `shells=${sol.shells} cleared=${sol.cleared}`);
  const sim = playShots(startRange(range.id, 1), sol.shots);
  check(`range ${range.id}: solver shots replayed via public stepAim/fire clear the range`,
    sim.phase === 'won', `phase=${sim.phase} destroyed=${beaconsDestroyed(sim)}/${range.beacons.length}`);
  check(`range ${range.id}: replay uses exactly par shells`,
    sim.shellsUsed === range.parShells, `used=${sim.shellsUsed}`);
  console.log(`    (solver ${Date.now() - t0}ms, score ${sim.score}, shots ${sol.shots.map((s) => `[${s.az},${s.el},${s.power}]`).join(' ')})`);
}

// ---------------------------------------------------------------- no-input
for (const range of RANGES) {
  const sim = startRange(range.id, 1);
  for (let i = 0; i < 60 * 30; i++) step(sim, 1 / 60);
  sim.events.length = 0;
  check(`range ${range.id}: no-input bot never clears`,
    sim.phase === 'playing' && beaconsDestroyed(sim) === 0,
    `phase=${sim.phase} destroyed=${beaconsDestroyed(sim)}`);
}

// ---------------------------------------------------------------- random aim
for (const range of RANGES) {
  let wins = 0;
  const SEEDS = 50;
  for (let s = 0; s < SEEDS; s++) {
    const rng = mulberry32(5000 + s * 131 + range.id * 17);
    const sim = startRange(range.id, 1);
    let guard = 0;
    while (sim.phase === 'playing' && guard++ < 20) {
      setAim(sim, {
        az: Math.floor(rng() * 121) - 60,
        el: 10 + Math.floor(rng() * 71),
        power: 10 + Math.floor(rng() * 91),
      });
      fire(sim);
      flyOut(sim);
    }
    if (sim.phase === 'won') wins++;
  }
  check(`range ${range.id}: random-aim bot clears 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

// ---------------------------------------------------------------- spam fire
for (const range of RANGES) {
  // spam the default aim
  const sim = startRange(range.id, 1);
  let guard = 0;
  while (sim.phase === 'playing' && guard++ < 20) { fire(sim); flyOut(sim); }
  check(`range ${range.id}: spam-fire (default aim) fails`,
    sim.phase === 'lost', `phase=${sim.phase} destroyed=${beaconsDestroyed(sim)}/${range.beacons.length}`);
  // spam the solver's first shot aim (the best single aim we know)
  const sol = solveRange(range);
  const sim2 = startRange(range.id, 1);
  setAim(sim2, sol.shots[0]);
  guard = 0;
  while (sim2.phase === 'playing' && guard++ < 20) { fire(sim2); flyOut(sim2); }
  check(`range ${range.id}: spam-fire (best single aim) fails`,
    sim2.phase === 'lost', `phase=${sim2.phase} destroyed=${beaconsDestroyed(sim2)}/${range.beacons.length}`);
}

if (failed > 0) { console.error(`bot: ${failed} failure(s)`); process.exit(1); }
console.log('bot: all gates pass');
