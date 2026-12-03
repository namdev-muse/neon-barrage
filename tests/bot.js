// Neon Barrage v0.4.1 — bot harness (anti-slop gates).
// Run: node tests/bot.js
//
// Gates:
//  - Decision solver (stepped-grid search over azimuth/elevation/
//    power AND shell type, coarse-to-fine, Rack-II loadout) clears
//    all 12 ranges in exactly par shells, replayed through the
//    public selectShell/stepAim/fire inputs — stepped aiming plus
//    shell choice is provably the skill.
//  - One-strategy bots FAIL late ranges (M4 depth gate):
//    standard-only fails ranges 7-12 (shielded beacons are
//    bunker-only); the full shell mix with NO upgrades fails
//    ranges 8-12 (base bunker stock < shielded count); Rack I
//    still fails ranges 10-12. Early ranges stay teachable.
//  - No-input bot (never fires) never clears.
//  - Random bot (uniform random aim + random shell per shell,
//    50 seeds per range) clears 0/50 on every range: flailing is
//    not aiming.
//  - Spam-fire bot (same aim every shell) fails every range:
//    one aim cannot tour every beacon.
import {
  RANGES, startRange, solveRange, stepAim, selectShell, fire, step,
  beaconsDestroyed, mulberry32, SHELL_TYPES,
} from '../physics.js';

const RACK2 = { rack: 2, barrel: 0, charge: 0 };
const RACK1 = { rack: 1, barrel: 0, charge: 0 };
const NO_UP = { rack: 0, barrel: 0, charge: 0 };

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
    if (s.shell) selectShell(sim, s.shell);
    sim.events.length = 0;
    setAim(sim, s);
    fire(sim);
    flyOut(sim);
  }
  return sim;
}

// ---------------------------------------------------------------- decision-solver gate
for (const range of RANGES) {
  const t0 = Date.now();
  const sol = solveRange(range, { upgrades: RACK2 });
  check(`range ${range.id} ${range.name}: decision solver certifies par ${range.parShells}`,
    sol.cleared && sol.shells === range.parShells,
    `shells=${sol.shells} cleared=${sol.cleared}`);
  const sim = playShots(startRange(range.id, 1, { upgrades: RACK2 }), sol.shots);
  check(`range ${range.id}: solver shots replayed via public selectShell/stepAim/fire clear the range`,
    sim.phase === 'won', `phase=${sim.phase} destroyed=${beaconsDestroyed(sim)}/${range.beacons.length}`);
  check(`range ${range.id}: replay uses exactly par shells`,
    sim.shellsUsed === range.parShells, `used=${sim.shellsUsed}`);
  console.log(`    (solver ${Date.now() - t0}ms, score ${sim.score}, shots ${sol.shots.map((s) => `${s.shell}[${s.az},${s.el},${s.power}]`).join(' ')})`);
}

// ---------------------------------------------------------------- one-strategy gates (M4)
for (const range of RANGES) {
  const std = solveRange(range, { upgrades: RACK2, allowedShells: ['standard'] });
  if (range.id <= 6) {
    check(`range ${range.id}: standard-only bot still clears (teaching range)`, std.cleared === true, `cleared=${std.cleared}`);
  } else {
    check(`range ${range.id}: standard-only bot FAILS (shielded = bunker-only)`, std.cleared === false, `cleared=${std.cleared}`);
  }
  const bare = solveRange(range, { upgrades: NO_UP });
  if (range.id <= 7) {
    check(`range ${range.id}: no-upgrade mix bot clears (base stock suffices)`, bare.cleared === true, `cleared=${bare.cleared}`);
  } else {
    check(`range ${range.id}: no-upgrade mix bot FAILS (bunker stock < shielded count)`, bare.cleared === false, `cleared=${bare.cleared}`);
  }
}
{
  check('range 10: Rack-I mix bot FAILS (2 bunkers for 3 shielded)',
    solveRange(RANGES[9], { upgrades: RACK1 }).cleared === false);
  check('range 12: Rack-I mix bot FAILS (3 bunkers for 4 shielded)',
    solveRange(RANGES[11], { upgrades: RACK1 }).cleared === false);
  // Replay proof: the no-upgrade solver's best effort on range 12,
  // played through the public inputs, ends in a loss.
  const sol = solveRange(RANGES[11], { upgrades: NO_UP });
  const sim = playShots(startRange(12, 1, { upgrades: NO_UP }), sol.shots);
  check('range 12: no-upgrade replay through public inputs loses',
    sim.phase !== 'won', `phase=${sim.phase} destroyed=${beaconsDestroyed(sim)}/13`);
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

// ---------------------------------------------------------------- random aim + shell
for (const range of RANGES) {
  let wins = 0;
  const SEEDS = 50;
  for (let s = 0; s < SEEDS; s++) {
    const rng = mulberry32(5000 + s * 131 + range.id * 17);
    const sim = startRange(range.id, 1, { upgrades: RACK2 });
    let guard = 0;
    while (sim.phase === 'playing' && guard++ < 20) {
      selectShell(sim, SHELL_TYPES[Math.floor(rng() * SHELL_TYPES.length)]);
      sim.events.length = 0;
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
  check(`range ${range.id}: random aim+shell bot clears 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

// ---------------------------------------------------------------- spam fire
for (const range of RANGES) {
  // spam the default aim
  const sim = startRange(range.id, 1);
  let guard = 0;
  while (sim.phase === 'playing' && guard++ < 20) { fire(sim); flyOut(sim); }
  check(`range ${range.id}: spam-fire (default aim) fails`,
    sim.phase === 'lost', `phase=${sim.phase} destroyed=${beaconsDestroyed(sim)}/${range.beacons.length}`);
  // spam the solver's first shot aim (the best single aim we know),
  // fired as standard shells so the spam never stalls on inventory
  const sol = solveRange(range, { upgrades: RACK2 });
  const sim2 = startRange(range.id, 1, { upgrades: RACK2 });
  selectShell(sim2, 'standard');
  sim2.events.length = 0;
  setAim(sim2, sol.shots[0]);
  guard = 0;
  while (sim2.phase === 'playing' && guard++ < 20) { fire(sim2); flyOut(sim2); }
  check(`range ${range.id}: spam-fire (best single aim) fails`,
    sim2.phase === 'lost', `phase=${sim2.phase} destroyed=${beaconsDestroyed(sim2)}/${range.beacons.length}`);
}

if (failed > 0) { console.error(`bot: ${failed} failure(s)`); process.exit(1); }
console.log('bot: all gates pass');
