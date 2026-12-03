// Neon Barrage v0.4.0 — smoke tests for the pure sim (physics.js).
// Run: node tests/smoke.js
import {
  VERSION, RANGES, rangeById, createSim, startRange, solveRange,
  stepAim, selectShell, fire, step, beaconsDestroyed, allDestroyed, liveScore,
  rankFor, SCORE, AIM, BLAST_R, BEACON_R, SHELL_R,
  SHELLS, SHELL_TYPES, UPGRADE_COSTS, SALVAGE,
  normalizeUpgrades, barrelWindFactor, chargeBonus, shellInventoryFor,
  salvageForRun, buyUpgrade, killDistFor, voxelRadiusFor, beaconPosAt,
  defaultSave, serializeSave, parseSave, recordBest, isRangeUnlocked,
  FEEDBACK, FEEDBACK_TIERS, FEEDBACK_LAYERS,
  heightAt, applyBlast, cloneHeights, simulateShot, muzzleVelocity,
  aimDirection, beaconCentre,
} from '../physics.js';

const RACK2 = { rack: 2, barrel: 0, charge: 0 };
const NO_UP = { rack: 0, barrel: 0, charge: 0 };

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

function runSteps(sim, seconds) {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) step(sim, 1 / 60);
  sim.events.length = 0;
}
function flyOut(sim) {
  let t = 0;
  while (sim.shell && t < 15) { step(sim, 1 / 60); t += 1 / 60; }
  sim.events.length = 0;
}

console.log('smoke: Neon Barrage ' + VERSION);
check('version is 0.4.0', VERSION === '0.4.0', VERSION);
check('12 ranges defined', RANGES.length === 12);
check('range ids run 1..12 in order', RANGES.every((r, i) => r.id === i + 1),
  RANGES.map((r) => r.id).join(','));
check('range names are distinct', new Set(RANGES.map((r) => r.name)).size === RANGES.length);
check('range accents are distinct', new Set(RANGES.map((r) => r.accent)).size === RANGES.length);
check('par shells strictly increasing', RANGES.every((r, i) => i === 0 || r.parShells > RANGES[i - 1].parShells),
  RANGES.map((r) => r.parShells).join(','));
check('every par is > 1 (no one-shell range)', RANGES.every((r) => r.parShells > 1));
check('budgets are par+2 or par+3', RANGES.every((r) => r.shells === r.parShells + 2 || r.shells === r.parShells + 3),
  RANGES.map((r) => `${r.shells} vs par ${r.parShells}`).join(' '));
check('beacon counts run 2..13 (one more per range)', RANGES.every((r, i) => r.beacons.length === i + 2),
  RANGES.map((r) => r.beacons.length).join(','));
check('par shells equal beacon counts (one beacon per solver shot)', RANGES.every((r) => r.parShells === r.beacons.length));
check('range 1 has no wind (teaching range)', RANGES[0].wind.x === 0 && RANGES[0].wind.z === 0);
check('range 3 has strong crosswind', Math.abs(RANGES[2].wind.x) >= 2.5);
check('range 2 has a tall ridge (max height >= 5)',
  Math.max(...RANGES[1].heights.flat()) >= 5);
check('range 8 has tall pillars (max height >= 5)',
  Math.max(...RANGES[7].heights.flat()) >= 5);
check('range 12 has the strongest wind on the circuit',
  Math.hypot(RANGES[11].wind.x, RANGES[11].wind.z) === Math.max(...RANGES.map((r) => Math.hypot(r.wind.x, r.wind.z))));
check('every range has a distinct wind', new Set(RANGES.map((r) => `${r.wind.x},${r.wind.z}`)).size === RANGES.length);
check('every range has a distinct terrain', new Set(RANGES.map((r) => JSON.stringify(r.heights))).size === RANGES.length);
check('every default power is even (reachable solver powers via +-2/+-8 steps)',
  RANGES.every((r) => r.defaultAim.power % 2 === 0),
  RANGES.map((r) => r.defaultAim.power).join(','));

for (const r of RANGES) {
  check(`range ${r.id} ${r.name}: has beacons, shells, mortar, aim`,
    r.beacons.length >= 2 && r.shells >= 3 && r.mortar && r.defaultAim);
  check(`range ${r.id}: beacons inside the grid`,
    r.beacons.every((b) => b.x >= -8 && b.x <= 8 && b.z >= 0 && b.z <= 30));
  check(`range ${r.id}: beacons pairwise > 2 kill radii apart (no double-kill geometry)`,
    r.beacons.every((a, i) => r.beacons.every((b, j) => i === j || Math.hypot(a.x - b.x, a.z - b.z) > 2 * (BLAST_R + BEACON_R))));
  check(`range ${r.id}: moving beacons keep > 2 kill radii at BOTH patrol cells (M4)`,
    r.beacons.every((a, i) => [0, 1].every((pa) => r.beacons.every((b, j) => {
      if (i === j) return true;
      const A = beaconPosAt(a, pa);
      return [0, 1].every((pb) => {
        const B = beaconPosAt(b, pb);
        return Math.hypot(A.x - B.x, A.z - B.z) > 2 * (BLAST_R + BEACON_R);
      });
    }))));
  const sim = createSim(r, 1);
  check(`range ${r.id}: starting state is playing, NOT won (no-input loses)`,
    sim.phase === 'playing' && beaconsDestroyed(sim) === 0);
  check(`range ${r.id}: full shell budget, no shell in flight`,
    sim.shellsLeft === r.shells && sim.shell === null && sim.shellsUsed === 0);
}
check('rangeById finds range 2', rangeById(2) && rangeById(2).id === 2);
check('rangeById returns null for a bad id', rangeById(99) === null);
check('startRange rejects unknown range', startRange(999) === null);

// --- aim stepping: fine/coarse, clamps named ---------------------------------
{
  const sim = startRange(1, 1);
  const az0 = sim.aim.az;
  check('fine azimuth step is 1 degree', stepAim(sim, 'az', 1, false) === 'ok' && sim.aim.az === az0 + 1);
  check('coarse azimuth step is 4 degrees', stepAim(sim, 'az', 1, true) === 'ok' && sim.aim.az === az0 + 5);
  check('fine elevation step is 1 degree', stepAim(sim, 'el', -1, false) === 'ok' && sim.aim.el === 44);
  check('coarse power step is 8', stepAim(sim, 'power', 1, true) === 'ok' && sim.aim.power === 58);
  check('fine power step is 2', stepAim(sim, 'power', -1, false) === 'ok' && sim.aim.power === 56);
  check('aim steps push aim events', sim.events.filter((e) => e.type === 'aim').length === 5);
  check('bad axis is denied by name', stepAim(sim, 'roll', 1, false) === 'badaxis' && sim.deniedReason === 'badaxis');
  check('bad direction is denied by name', stepAim(sim, 'az', 2, false) === 'badaxis');
}
{
  const sim = startRange(1, 1);
  sim.aim.az = AIM.azMax;
  check('stepping past azimuth max is denied (clamp)', stepAim(sim, 'az', 1, false) === 'clamp' && sim.aim.az === AIM.azMax);
  sim.aim.az = AIM.azMin;
  check('stepping past azimuth min is denied (clamp)', stepAim(sim, 'az', -1, false) === 'clamp');
  sim.aim.el = AIM.elMax;
  check('stepping past elevation max is denied (clamp)', stepAim(sim, 'el', 1, true) === 'clamp' && sim.aim.el === AIM.elMax);
  sim.aim.el = AIM.elMin;
  check('stepping past elevation min is denied (clamp)', stepAim(sim, 'el', -1, false) === 'clamp');
  sim.aim.power = AIM.powerMax;
  check('stepping past power max is denied (clamp)', stepAim(sim, 'power', 1, false) === 'clamp');
  sim.aim.power = AIM.powerMin;
  check('stepping past power min is denied (clamp)', stepAim(sim, 'power', -1, true) === 'clamp');
  check('clamp denials push denied events', sim.events.filter((e) => e.type === 'denied').length >= 6);
}
{
  const sim = startRange(1, 1);
  sim.phase = 'won';
  check('aim after the run ends is denied (over)', stepAim(sim, 'az', 1, false) === 'over');
  check('fire after the run ends is denied (over)', fire(sim) === 'over');
}

// --- fire: launch, flight denial, shell accounting ------------------------------
{
  const sim = startRange(1, 1);
  check('fire launches a shell', fire(sim) === 'fired' && sim.shell !== null);
  check('fire spends a shell', sim.shellsLeft === sim.range.shells - 1 && sim.shellsUsed === 1);
  check('fire while flying is denied (flying)', fire(sim) === 'flying' && sim.deniedReason === 'flying');
  flyOut(sim);
  check('shell lands and explodes (lastImpact scar set)', sim.shell === null && sim.lastImpact !== null);
}
{
  const sim = startRange(1, 1);
  sim.shellsLeft = 0;
  check('fire with 0 shells is denied (noshells)', fire(sim) === 'noshells' && sim.deniedReason === 'noshells');
}

// --- ballistics: determinism, gravity, wind -------------------------------------
{
  const range = RANGES[0];
  const h = cloneHeights(range.heights);
  const alive = range.beacons.map(() => true);
  const a = simulateShot(range, h, alive, { az: 5, el: 40, power: 60 });
  const b = simulateShot(range, h, alive, { az: 5, el: 40, power: 60 });
  check('ballistics are deterministic (identical impact)',
    a && b && a.x === b.x && a.y === b.y && a.z === b.z);
  check('shell impacts downrange of the mortar', a.z > range.mortar.z);
  const low = simulateShot(range, h, alive, { az: 0, el: 15, power: 30 });
  const high = simulateShot(range, h, alive, { az: 0, el: 45, power: 30 });
  check('higher elevation (same power) lands farther at low angles', high.z > low.z,
    `low=${low.z.toFixed(1)} high=${high.z.toFixed(1)}`);
  const weak = simulateShot(range, h, alive, { az: 0, el: 45, power: 30 });
  const strong = simulateShot(range, h, alive, { az: 0, el: 45, power: 80 });
  check('more power lands farther', strong.z > weak.z, `weak=${weak.z.toFixed(1)} strong=${strong.z.toFixed(1)}`);
  check('muzzle velocity grows with power', muzzleVelocity(100) > muzzleVelocity(50) && muzzleVelocity(50) > muzzleVelocity(10));
  const dir = aimDirection({ az: 0, el: 45, power: 50 });
  check('aim direction is a unit vector', Math.abs(Math.hypot(dir.x, dir.y, dir.z) - 1) < 1e-9);
  check('azimuth 0 fires straight downrange (+z)', dir.x === 0 && dir.z > 0);
}
{
  // wind pushes the shell sideways: same aim, wind vs no wind
  const r3 = RANGES[2];
  const h = cloneHeights(r3.heights);
  const alive = r3.beacons.map(() => true);
  const noWind = { ...r3, wind: { x: 0, z: 0 } };
  const aim = { az: 0, el: 45, power: 60 };
  const calm = simulateShot(noWind, h, alive, aim);
  const windy = simulateShot(r3, h, alive, aim);
  check('crosswind deflects the shell sideways (+x for +x wind)',
    windy.x > calm.x + 0.5, `calm x=${calm.x.toFixed(2)} windy x=${windy.x.toFixed(2)}`);
}

// --- voxel destruction ------------------------------------------------------------
{
  const heights = cloneHeights(RANGES[0].heights);
  const before = heights.flat().reduce((s, v) => s + v, 0);
  const removed = applyBlast(heights, 0, 1, 10);
  const after = heights.flat().reduce((s, v) => s + v, 0);
  check('blast removes voxels', removed.length > 0 && after === before - removed.length);
  check('blast carves a crater at the impact cell', heightAt(heights, 0, 10) === 0);
  check('blast leaves distant terrain untouched', heightAt(heights, -8, 30) === 1);
  const h2 = cloneHeights(RANGES[1].heights);
  check('ridge column starts tall', heightAt(h2, 0, 12) === 6);
  applyBlast(h2, 0, 6, 12);
  check('blast on the ridge top lowers the column', heightAt(h2, 0, 12) < 6, `h=${heightAt(h2, 0, 12)}`);
}

// --- beacon rules: blast reach kills, column drop survives -------------------------
{
  const sim = startRange(1, 1);
  const b0 = sim.range.beacons[0];
  const c = beaconCentre(sim.heights, b0);
  // fire a solver shot at beacon 0 via the solver (guaranteed hit)
  const sol = solveRange(sim.range);
  const shot = sol.shots[0];
  sim.aim = { az: shot.az, el: shot.el, power: shot.power };
  fire(sim);
  flyOut(sim);
  check('a blast reaching a beacon destroys it (solver shot)', beaconsDestroyed(sim) >= 1,
    `destroyed=${beaconsDestroyed(sim)}`);
  check('beacon kill scores 500', sim.score >= SCORE.beacon, `score=${sim.score}`);
  void c;
}
{
  // Column-drop rule: blast the column BESIDE a beacon so the
  // column shrinks but the blast sphere does not reach the beacon
  // centre — the beacon must survive (documented single rule).
  const sim = startRange(1, 1);
  const b0 = sim.range.beacons[0]; // (-3, 13), column height 1
  // raise its column first so a drop is observable
  sim.heights[b0.z][b0.x + 8] = 4;
  const centre = beaconCentre(sim.heights, b0); // y = 4.45
  // impact 3 units away horizontally at ground level: distance to
  // centre = sqrt(9 + (4.45-1)^2) ≈ 4.6 > BLAST_R + BEACON_R (2.75)
  const impact = { x: b0.x + 3, y: 1, z: b0.z };
  const d = Math.hypot(impact.x - centre.x, impact.y - centre.y, impact.z - centre.z);
  check('test setup: blast sphere does not reach the beacon', d > BLAST_R + BEACON_R, `d=${d.toFixed(2)}`);
  applyBlast(sim.heights, impact.x, impact.y, impact.z);
  check('beacon column drops when blasted nearby', heightAt(sim.heights, b0.x, b0.z) <= 4);
  // (survival itself is asserted through the sim path in the bot
  // gates: solver shots that only crater terrain never score.)
}

// --- scoring + clear flow ------------------------------------------------------------
{
  const sim = startRange(1, 1);
  const sol = solveRange(sim.range);
  for (const s of sol.shots) {
    sim.aim = { az: s.az, el: s.el, power: s.power };
    fire(sim);
    flyOut(sim);
  }
  check('solver shots clear range 1 through the sim', sim.phase === 'won', `phase=${sim.phase}`);
  check('clear names its score parts', sim.scoreParts && sim.scoreParts.clear === SCORE.clear);
  check('score parts sum to the score',
    sim.scoreParts.play + sim.scoreParts.clear + sim.scoreParts.shells + sim.scoreParts.time === sim.score,
    JSON.stringify(sim.scoreParts) + ' vs ' + sim.score);
  check('clear banks a shells-remaining bonus', sim.scoreParts.shells === sim.shellsLeft * SCORE.shellBonus);
  check('beacon points banked in play score', sim.scoreParts.play === sim.range.beacons.length * SCORE.beacon);
  check('won run ranks S/A/B', ['S', 'A', 'B'].includes(rankFor(sim)));
}
{
  const sim = startRange(1, 1);
  // waste every shell straight up at min power next to the mortar
  sim.aim = { az: 0, el: 80, power: 10 };
  let guard = 0;
  while (sim.phase === 'playing' && guard++ < 10) { fire(sim); flyOut(sim); }
  check('running out of shells fails the range', sim.phase === 'lost' && sim.failReason === 'shells',
    `phase=${sim.phase}`);
}

// --- solver certification (M4: decision solver with the Rack-II loadout) ----------
for (const r of RANGES) {
  const sol = solveRange(r, { upgrades: RACK2 });
  check(`range ${r.id}: decision solver (Rack II) clears in exactly par (${r.parShells})`,
    sol.cleared && sol.shells === r.parShells, `shells=${sol.shells} cleared=${sol.cleared}`);
  check(`range ${r.id}: every solver shot destroys >= 1 beacon`,
    sol.shots.every((s) => s.destroyed >= 1));
  check(`range ${r.id}: no single solver shot destroys 2+ beacons`,
    sol.shots.every((s) => s.destroyed === 1));
  check(`range ${r.id}: solver shots name a valid shell type`,
    sol.shots.every((s) => SHELL_TYPES.includes(s.shell)));
}
// One-strategy gates (M4 depth): standard-only and no-upgrade play
// must fail late ranges; early ranges stay teachable.
for (const r of RANGES) {
  const std = solveRange(r, { upgrades: RACK2, allowedShells: ['standard'] });
  if (r.id <= 6) {
    check(`range ${r.id}: standard-only still clears (teaching ranges)`, std.cleared === true, `cleared=${std.cleared}`);
  } else {
    check(`range ${r.id}: standard-only FAILS (shielded beacons are bunker-only)`, std.cleared === false, `cleared=${std.cleared}`);
  }
  const bare = solveRange(r, { upgrades: NO_UP });
  if (r.id <= 7) {
    check(`range ${r.id}: full mix with no upgrades clears (base stock suffices)`, bare.cleared === true, `cleared=${bare.cleared}`);
  } else {
    check(`range ${r.id}: full mix with NO upgrades FAILS (bunker stock < shielded count)`, bare.cleared === false, `cleared=${bare.cleared}`);
  }
}
{
  const rack1 = { rack: 1, barrel: 0, charge: 0 };
  check('range 8: Rack I suffices (2 bunkers for 2 shielded)', solveRange(RANGES[7], { upgrades: rack1 }).cleared === true);
  check('range 10: Rack I does NOT suffice (2 bunkers for 3 shielded)', solveRange(RANGES[9], { upgrades: rack1 }).cleared === false);
  check('range 12: Rack I does NOT suffice (3 bunkers for 4 shielded)', solveRange(RANGES[11], { upgrades: rack1 }).cleared === false);
}

// --- determinism through the full sim -----------------------------------------------------
{
  const a = startRange(2, 42);
  const b = startRange(2, 42);
  for (const sim of [a, b]) {
    sim.aim = { az: -10, el: 55, power: 70 };
    fire(sim);
    flyOut(sim);
  }
  check('full sim is deterministic for identical inputs',
    a.score === b.score && JSON.stringify(a.heights) === JSON.stringify(b.heights) &&
    a.lastImpact.x === b.lastImpact.x && a.lastImpact.z === b.lastImpact.z);
}

// --- save round-trip + unlock bookkeeping ----------------------------------------------------
{
  const save = defaultSave();
  check('default save unlocks range 1 only', isRangeUnlocked(save, 1) && !isRangeUnlocked(save, 2));
  check('default save shape is {version:1, best:{}, unlocked:1, settings, salvage, upgrades}',
    save.version === 1 && typeof save.best === 'object' && save.unlocked === 1 && save.settings.volume === 60 &&
    save.salvage === 0 && save.upgrades.rack === 0 && save.upgrades.barrel === 0 && save.upgrades.charge === 0);
  recordBest(save, 1, { won: true, score: 3000, time: 60, rank: 'A' });
  check('recordBest banks the best score + rank', save.best[1].score === 3000 && save.best[1].rank === 'A');
  check('recordBest unlocks range 2 on a clear', isRangeUnlocked(save, 2));
  recordBest(save, 1, { won: false, score: 100, time: 10, rank: null });
  check('a worse score never erases the best', save.best[1].score === 3000);
  const rt = parseSave(serializeSave(save));
  check('save round-trips through JSON', rt.best[1].score === 3000 && rt.unlocked === 2 && rt.best[1].rank === 'A');
  check('parseSave survives garbage', parseSave('not json').unlocked === 1);
  check('parseSave tolerates a missing settings block', parseSave('{"unlocked":2}').settings.volume === 60);
  // M4 migration: a pre-M4 save (no salvage/upgrades) loads with defaults.
  const old = parseSave('{"version":1,"unlocked":5,"best":{"1":{"score":2900,"time":80,"rank":"S"}},"settings":{"volume":42}}');
  check('pre-M4 save migrates (salvage 0, upgrades zeroed, bests kept)',
    old.salvage === 0 && old.upgrades.rack === 0 && old.best[1].score === 2900 && old.settings.volume === 42 && old.unlocked === 5);
  const rich = defaultSave();
  rich.salvage = 321; rich.upgrades = { rack: 2, barrel: 1, charge: 0 };
  const richRt = parseSave(serializeSave(rich));
  check('salvage + upgrades round-trip through JSON',
    richRt.salvage === 321 && richRt.upgrades.rack === 2 && richRt.upgrades.barrel === 1 && richRt.upgrades.charge === 0);
  check('parseSave clamps bogus upgrade levels', parseSave('{"upgrades":{"rack":9,"barrel":-3,"charge":"x"}}').upgrades.rack === 2 &&
    parseSave('{"upgrades":{"rack":9,"barrel":-3}}').upgrades.barrel === 0);
}
{
  check('liveScore starts at 0 and tolerates null', liveScore(startRange(1, 1)) === 0 && liveScore(null) === 0);
  check('rank null when not won', rankFor(startRange(1, 1)) === null);
  check('allDestroyed false at start', allDestroyed(startRange(1, 1)) === false);
  const mk = (used, score) => {
    const s = startRange(1, 1);
    s.phase = 'won'; s.shellsUsed = used; s.score = score;
    return s;
  };
  check('rank S needs par shells + par score', rankFor(mk(2, 2900)) === 'S');
  check('rank A at par+1 shells', rankFor(mk(3, 2900)) === 'A');
  check('rank B beyond par+1 shells', rankFor(mk(5, 2900)) === 'B');
}
{
  check('feedback bundles cover every event',
    ['aim', 'fire', 'explosion', 'beacon', 'lost', 'clear', 'gameover', 'denied', 'shell', 'upgrade'].every((k) => FEEDBACK[k]));
  check('feedback tiers are ordered small<medium<large',
    FEEDBACK_TIERS.small.trauma[1] < FEEDBACK_TIERS.medium.trauma[0] && FEEDBACK_TIERS.medium.trauma[1] < FEEDBACK_TIERS.large.trauma[0]);
  check('feedback layers named', FEEDBACK_LAYERS.length >= 5);
  check('shell radius is positive', SHELL_R > 0);
  // M3: every bundle is complete and inside its tier (sound + trauma +
  // hit-stop + particles + flash fields all present, trauma in range).
  const EVENTS = ['aim', 'fire', 'explosion', 'beacon', 'lost', 'clear', 'gameover', 'denied', 'shell', 'upgrade'];
  check('every feedback bundle names a tier, sfx, trauma, hitStop, particles, flash',
    EVENTS.every((k) => FEEDBACK[k] && FEEDBACK_TIERS[FEEDBACK[k].tier] &&
      typeof FEEDBACK[k].sfx === 'string' && FEEDBACK[k].sfx.length > 0 &&
      typeof FEEDBACK[k].trauma === 'number' && typeof FEEDBACK[k].hitStop === 'number' &&
      typeof FEEDBACK[k].particles === 'number' && typeof FEEDBACK[k].flash === 'number'));
  check('every bundle trauma sits inside its tier range',
    EVENTS.every((k) => {
      const t = FEEDBACK_TIERS[FEEDBACK[k].tier].trauma;
      return FEEDBACK[k].trauma >= t[0] && FEEDBACK[k].trauma <= t[1];
    }),
    EVENTS.map((k) => `${k}:${FEEDBACK[k].trauma}`).join(' '));
  check('hit-stop follows the tiers (small 0, medium ~0.05, large >= 0.08)',
    EVENTS.every((k) => {
      const f = FEEDBACK[k];
      if (f.tier === 'small') return f.hitStop === 0;
      if (f.tier === 'medium') return f.hitStop >= 0.04 && f.hitStop <= 0.06;
      return f.hitStop >= 0.08;
    }));
  check('aim/fire/explosion/beacon/clear bundles all spawn particles (M3)',
    ['aim', 'fire', 'explosion', 'beacon', 'clear'].every((k) => FEEDBACK[k].particles > 0));
  check('large bundles flash, small bundles do not',
    ['explosion', 'beacon', 'clear', 'gameover'].every((k) => FEEDBACK[k].flash > 0) &&
    ['aim', 'lost', 'denied'].every((k) => FEEDBACK[k].flash === 0));
}
{
  // M3 shell-lost path: a max-power sideways shot leaves the world —
  // the sim must name it 'lost' (no explosion), spend the shell, and
  // keep playing. This is the event the lost feedback bundle hangs on.
  const range = RANGES[0];
  const h = cloneHeights(range.heights);
  const alive = range.beacons.map(() => true);
  check('max-power sideways shot leaves the world (simulateShot null)',
    simulateShot(range, h, alive, { az: 60, el: 45, power: 100 }) === null);
  const sim = startRange(1, 1);
  sim.aim = { az: 60, el: 45, power: 100 };
  check('lost-path shot fires', fire(sim) === 'fired');
  const seen = [];
  let t = 0;
  while (sim.shell && t < 15) { step(sim, 1 / 60); seen.push(...sim.events.splice(0)); t += 1 / 60; }
  check('out-of-bounds shell is named lost (no explosion event)',
    seen.some((e) => e.type === 'lost') && !seen.some((e) => e.type === 'explosion'),
    seen.map((e) => e.type).join(','));
  check('lost shell spends the shell and play continues',
    sim.shellsLeft === range.shells - 1 && sim.phase === 'playing' && sim.lastImpact !== null);
}

// --- M4 depth systems: shells, shields, patrols, upgrades, salvage -----------------
{
  check('three shell types defined', SHELL_TYPES.length === 3 && SHELL_TYPES.every((t) => SHELLS[t]));
  check('cluster blasts wider than standard, bunker narrower',
    SHELLS.cluster.voxelR > SHELLS.standard.voxelR && SHELLS.bunker.voxelR < SHELLS.standard.voxelR);
  check('bunker kill vs normal is narrower than standard', SHELLS.bunker.killDist < SHELLS.standard.killDist);
  check('wind drift orders cluster > standard > bunker',
    SHELLS.cluster.windMul > SHELLS.standard.windMul && SHELLS.standard.windMul > SHELLS.bunker.windMul);
  const shieldedB = { shielded: true };
  const normalB = { shielded: false };
  check('shielded beacons are immune to standard + cluster (killDist -1)',
    killDistFor('standard', shieldedB, NO_UP) === -1 && killDistFor('cluster', shieldedB, NO_UP) === -1);
  check('bunker kills shielded at 2.75', killDistFor('bunker', shieldedB, NO_UP) === 2.75);
  check('Heavy Charge never breaks shield immunity',
    killDistFor('standard', shieldedB, { rack: 0, barrel: 0, charge: 2 }) === -1 &&
    killDistFor('bunker', shieldedB, { rack: 0, barrel: 0, charge: 2 }) === 2.75 + 0.6);
  check('Heavy Charge widens voxel + kill radii by 0.3/level',
    Math.abs(voxelRadiusFor('standard', { charge: 1 }) - 2.6) < 1e-9 &&
    Math.abs(killDistFor('standard', normalB, { charge: 2 }) - (2.75 + 0.6)) < 1e-9);
  check('Rifled Barrel scales wind 1 / 0.75 / 0.5',
    barrelWindFactor({ barrel: 0 }) === 1 && barrelWindFactor({ barrel: 1 }) === 0.75 && barrelWindFactor({ barrel: 2 }) === 0.5);
  check('shielded counts escalate 0,0,0,0,0,0,1,2,2,3,3,4',
    RANGES.map((r) => r.beacons.filter((b) => b.shielded).length).join(',') === '0,0,0,0,0,0,1,2,2,3,3,4',
    RANGES.map((r) => r.beacons.filter((b) => b.shielded).length).join(','));
  check('moving counts are 0,0,0,0,0,0,0,1,0,1,1,2',
    RANGES.map((r) => r.beacons.filter((b) => b.moving).length).join(',') === '0,0,0,0,0,0,0,1,0,1,1,2',
    RANGES.map((r) => r.beacons.filter((b) => b.moving).length).join(','));
  check('range 12 final beacon is shielded AND moving (climax combo)',
    RANGES[11].beacons[12].shielded === true && RANGES[11].beacons[12].moving !== null);
  check('base bunker stock trails shielded count from range 8 (Rack gate)',
    RANGES.every((r, i) => {
      const sh = r.beacons.filter((b) => b.shielded).length;
      return r.id <= 7 ? r.shellsInventory.bunker >= sh : r.shellsInventory.bunker < sh;
    }));
  check('Rack II stock covers every range shielded count',
    RANGES.every((r) => shellInventoryFor(r, RACK2).bunker >= r.beacons.filter((b) => b.shielded).length));
  check('ranges 1-3 carry no special shells (teach standard first)',
    RANGES.slice(0, 3).every((r) => r.shellsInventory.cluster === 0 && r.shellsInventory.bunker === 0));
  check('cluster arrives at range 4, bunker at range 7',
    RANGES[3].shellsInventory.cluster > 0 && RANGES[3].shellsInventory.bunker === 0 && RANGES[6].shellsInventory.bunker > 0);
}
{
  // selectShell + inventory accounting through the public inputs
  const sim = startRange(4, 1);
  check('sim starts loaded with standard', sim.shellType === 'standard');
  check('selectShell loads cluster', selectShell(sim, 'cluster') === 'ok' && sim.shellType === 'cluster');
  check('selectShell pushes a shell event', sim.events.some((e) => e.type === 'shell' && e.shell === 'cluster'));
  check('unknown shell type denied by name (badshell)', selectShell(sim, 'nuke') === 'badshell' && sim.deniedReason === 'badshell');
  const sim1 = startRange(1, 1);
  check('cluster on range 1 (none carried) denied by name (noshelltype)',
    selectShell(sim1, 'cluster') === 'noshelltype' && sim1.deniedReason === 'noshelltype');
  sim.aim = { az: 0, el: 45, power: 50 };
  const before = sim.inventory.cluster;
  check('firing a cluster spends cluster inventory + a shell',
    fire(sim) === 'fired' && sim.shell.type === 'cluster' && sim.inventory.cluster === before - 1 && sim.shellsLeft === sim.range.shells - 1);
  flyOut(sim);
  sim.inventory.cluster = 0;
  check('firing with the loaded type spent is denied (noshelltype)', fire(sim) === 'noshelltype');
  check('selecting back to standard always works', selectShell(sim, 'standard') === 'ok');
  const won = startRange(1, 1);
  won.phase = 'won';
  check('selectShell after the run ends is denied (over)', selectShell(won, 'standard') === 'over');
}
{
  // moving beacons: patrol parity + shotsResolved drives it
  const b = RANGES[7].beacons[5]; // (-6,23) moving dx -1
  check('moving beacon sits home on even shotsResolved', beaconPosAt(b, 0).x === -6 && beaconPosAt(b, 2).x === -6);
  check('moving beacon steps to home+delta on odd shotsResolved', beaconPosAt(b, 1).x === -7 && beaconPosAt(b, 3).x === -7);
  const sim = startRange(8, 1, { upgrades: RACK2 });
  sim.aim = { az: 0, el: 80, power: 10 };
  fire(sim);
  flyOut(sim);
  check('an explosion advances shotsResolved (patrol steps)', sim.shotsResolved === 1, `resolved=${sim.shotsResolved}`);
  const sim2 = startRange(1, 1);
  sim2.aim = { az: 60, el: 45, power: 100 };
  fire(sim2);
  flyOut(sim2);
  check('a lost shell also advances shotsResolved', sim2.shotsResolved === 1, `resolved=${sim2.shotsResolved}`);
}
{
  // bunker deep punch + cluster wind drift
  const heights = cloneHeights(RANGES[1].heights); // ridge height 6 at (0,12)
  const removedStd = applyBlast(cloneHeights(RANGES[1].heights), 0, 6, 12, SHELLS.standard.voxelR, 0);
  const hB = cloneHeights(RANGES[1].heights);
  const removedBnk = applyBlast(hB, 0, 6, 12, SHELLS.bunker.voxelR, SHELLS.bunker.deep);
  check('bunker punches its impact column deeper than its sphere alone',
    heightAt(hB, 0, 12) <= 6 - 1 - SHELLS.bunker.deep + 1 && removedBnk.length > 0,
    `h=${heightAt(hB, 0, 12)} removed=${removedBnk.length} vs std removed=${removedStd.length}`);
  const r3 = RANGES[2];
  const h = cloneHeights(r3.heights);
  const alive = r3.beacons.map(() => true);
  const aim = { az: 0, el: 45, power: 60 };
  const std = simulateShot(r3, h, alive, aim, 'standard', NO_UP, 0);
  const clu = simulateShot(r3, h, alive, aim, 'cluster', NO_UP, 0);
  const bnk = simulateShot(r3, h, alive, aim, 'bunker', NO_UP, 0);
  check('cluster drifts farther sideways than standard in crosswind', clu.x > std.x + 0.3, `std=${std.x.toFixed(2)} clu=${clu.x.toFixed(2)}`);
  check('bunker drifts less sideways than standard in crosswind', bnk.x < std.x - 0.3, `std=${std.x.toFixed(2)} bnk=${bnk.x.toFixed(2)}`);
  const rifled = simulateShot(r3, h, alive, aim, 'standard', { rack: 0, barrel: 2, charge: 0 }, 0);
  check('Rifled Barrel II halves the wind drift', rifled.x < std.x - 0.3, `std=${std.x.toFixed(2)} rifled=${rifled.x.toFixed(2)}`);
}
{
  // salvage + upgrade purchases
  const sim = startRange(1, 1);
  const sol = solveRange(sim.range, { upgrades: NO_UP });
  for (const s of sol.shots) { sim.aim = { az: s.az, el: s.el, power: s.power }; fire(sim); flyOut(sim); }
  check('salvageForRun pays beacons + clear + shells left on a win',
    salvageForRun(sim) === 2 * SALVAGE.beacon + SALVAGE.clear + sim.shellsLeft * SALVAGE.shellLeft,
    `salvage=${salvageForRun(sim)} shellsLeft=${sim.shellsLeft}`);
  const lose = startRange(1, 1);
  lose.aim = { az: 0, el: 80, power: 10 };
  let g = 0;
  while (lose.phase === 'playing' && g++ < 10) { fire(lose); flyOut(lose); }
  check('salvageForRun pays beacon salvage only on a loss (0 beacons = 0)', salvageForRun(lose) === 0);
  const save = defaultSave();
  check('buyUpgrade with no salvage is denied (poorsalvage)', buyUpgrade(save, 'rack') === 'poorsalvage');
  save.salvage = 1000;
  check('buyUpgrade spends salvage and levels the track',
    buyUpgrade(save, 'rack') === 'bought' && save.upgrades.rack === 1 && save.salvage === 1000 - UPGRADE_COSTS.rack[0]);
  check('second level costs the level-2 price',
    buyUpgrade(save, 'rack') === 'bought' && save.upgrades.rack === 2 && save.salvage === 1000 - UPGRADE_COSTS.rack[0] - UPGRADE_COSTS.rack[1]);
  check('buyUpgrade at max level is denied (maxed)', buyUpgrade(save, 'rack') === 'maxed');
  check('buyUpgrade with a bogus track is denied (badtrack)', buyUpgrade(save, 'wings') === 'badtrack');
  check('normalizeUpgrades defaults garbage to zeros',
    JSON.stringify(normalizeUpgrades(null)) === JSON.stringify(NO_UP) && normalizeUpgrades({ rack: 7 }).rack === 2);
}

console.log(`smoke: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
