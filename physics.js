// Neon Barrage v0.3.0 — pure simulation core (no DOM, no Three.js).
//
// A 3D neon artillery game: a mortar sits on voxel terrain. The
// player steps azimuth, elevation and power in discrete taps
// (each tap = one step; coarse or fine), then taps FIRE. The shell
// flies under gravity + wind, explodes on impact, destroys voxel
// blocks and target beacons within its blast radius. Destroy every
// beacon before shells run out to clear the range.
//
// STEPPED AIMING is the skill. There is NO trajectory preview or
// oracle of any kind (no arc line, no predicted impact point —
// Orbit lesson). A "last impact" scar marker shows where the
// player's own previous shell landed: feedback, never prediction.
// Every input is a discrete tap, never a hold (Tide/Cycle lesson),
// so tap-only playtest tooling can genuinely play it.
//
// Coordinates: world units. x = lateral (west..east), y = up,
// z = downrange (mortar near z=1, targets at larger z). Terrain is
// a heightfield grid of unit voxels: cell (gx, gz) covers
// x in [gx-0.5, gx+0.5], z in [gz-0.5, gz+0.5] and has an integer
// height in voxels (voxel k occupies y in [k, k+1]).
//
// Beacon rule (documented, single rule): a beacon is a glowing
// octahedron of radius BEACON_R sitting on top of its terrain
// column (centre at column height + BEACON_R). It is destroyed
// iff the blast sphere (radius BLAST_R around the impact point)
// intersects the beacon sphere: distance(impact, beaconCentre)
// <= BLAST_R + BEACON_R. Blasting the column out from under a
// beacon drops it to the new column height; it survives unless
// the blast sphere itself reached it.
//
// Deterministic: fixed-step integration (STEP_DT = 1/120), no
// randomness in the sim, so identical (range, inputs) always
// produce identical runs.

export const VERSION = '0.3.0';

// ---------------------------------------------------------------- helpers
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- constants
export const GRID_X_MIN = -8;
export const GRID_X_MAX = 8;    // 17 columns
export const GRID_Z_MIN = 0;
export const GRID_Z_MAX = 30;   // 31 rows
export const GRAVITY = 9.8;
export const STEP_DT = 1 / 120; // fixed ballistic substep
export const SHELL_R = 0.22;
export const BLAST_R = 2.3;
export const BEACON_R = 0.45;
export const MUZZLE_H = 0.9;    // muzzle height above mortar base top
export const MAX_SHELL_TIME = 12; // seconds before a shell is retired (out of bounds)

export const AIM = {
  azMin: -60, azMax: 60,
  elMin: 10, elMax: 80,
  powerMin: 10, powerMax: 100,
  coarseDeg: 4, fineDeg: 1,
  coarsePower: 8, finePower: 2,
};

// Muzzle velocity from power: v0 = 4 + power * 0.18
// (power 10 -> 5.8, 50 -> 13.0, 100 -> 22.0 units/s).
export function muzzleVelocity(power) { return 4 + power * 0.18; }

export const SCORE = {
  clear: 1000,
  beacon: 500,
  shellBonus: 100,    // per shell remaining at clear
  timeBonusPerSec: 10,
};

// ---------------------------------------------------------------- ranges
// Terrain builders return heights[gz][gxIndex] with gxIndex 0..16
// for gx = GRID_X_MIN..GRID_X_MAX, gz = GRID_Z_MIN..GRID_Z_MAX.
function buildHeights(fn) {
  const rows = [];
  for (let gz = GRID_Z_MIN; gz <= GRID_Z_MAX; gz++) {
    const row = [];
    for (let gx = GRID_X_MIN; gx <= GRID_X_MAX; gx++) row.push(Math.max(0, Math.round(fn(gx, gz))));
    rows.push(row);
  }
  return rows;
}

function parseRange(def) {
  const beacons = (def.beacons || []).map((b, i) => ({ x: b.x, z: b.z, index: i }));
  return { ...def, beacons };
}

export const RANGES = [
  parseRange({
    id: 1,
    name: 'First Salvo',
    hint: 'Step the aim with the buttons (or arrows), then FIRE. Watch where your shell lands — the scar marks your last impact. Destroy both beacons.',
    accent: '#22e6ff',
    shells: 5,
    parShells: 2,
    parTime: 90,
    parScore: 2900,
    wind: { x: 0, z: 0 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 0, el: 45, power: 50 },
    heights: buildHeights(() => 1),
    beacons: [
      { x: -3, z: 13 }, { x: 3, z: 20 },
    ],
  }),
  parseRange({
    id: 2,
    name: 'The Ridge',
    hint: 'A tall ridge guards the beacons. Arc high over it — or blast a notch through and shoot the gap. Light crosswind.',
    accent: '#ff3df0',
    shells: 6,
    parShells: 3,
    parTime: 120,
    parScore: 3400,
    wind: { x: 0.9, z: 0 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 0, el: 50, power: 60 },
    heights: buildHeights((gx, gz) => {
      if (gz >= 11 && gz <= 13) return 6; // the ridge
      if (gz === 10 || gz === 14) return 3;
      if (gz === 9 || gz === 15) return 2;
      return 1;
    }),
    beacons: [
      { x: -4, z: 19 }, { x: 0, z: 23 }, { x: 4, z: 27 },
    ],
  }),
  parseRange({
    id: 3,
    name: 'Crosswind',
    hint: 'Strong crosswind pushes every shell sideways. Aim off to compensate — and blast the cover blocks out of the way.',
    accent: '#ffb02e',
    shells: 7,
    parShells: 4,
    parTime: 150,
    parScore: 3900,
    wind: { x: 2.8, z: -0.4 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: -10, el: 45, power: 60 },
    heights: buildHeights((gx, gz) => {
      // destructible cover blocks in front of the beacon line
      if (gz === 15 && (gx === -4 || gx === 0 || gx === 4)) return 4;
      if (gz === 15 && (gx === -5 || gx === -3 || gx === -1 || gx === 1 || gx === 3 || gx === 5)) return 2;
      if (gz === 21 && (gx === -2 || gx === 2)) return 3;
      return 1;
    }),
    beacons: [
      { x: -5, z: 17 }, { x: -1, z: 22 }, { x: 3, z: 18 }, { x: 5, z: 26 },
    ],
  }),
  parseRange({
    id: 4,
    name: 'Twin Peaks',
    hint: 'Two ridges guard the range. Arc over the first, then judge the second — light west wind nudges shells left.',
    accent: '#7dff4d',
    shells: 8,
    parShells: 5,
    parTime: 180,
    parScore: 4400,
    wind: { x: -0.9, z: 0 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 0, el: 55, power: 62 },
    heights: buildHeights((gx, gz) => {
      if ((gz >= 10 && gz <= 12) || (gz >= 19 && gz <= 21)) return 5; // twin ridges
      if (gz === 9 || gz === 13 || gz === 18 || gz === 22) return 3;
      if (gz === 8 || gz === 14 || gz === 17 || gz === 23) return 2;
      return 1;
    }),
    beacons: [
      { x: -5, z: 14 }, { x: 1, z: 17 }, { x: 6, z: 14 }, { x: -3, z: 24 }, { x: 4, z: 27 },
    ],
  }),
  parseRange({
    id: 5,
    name: 'The Bowl',
    hint: 'A crater bowl with a high rim. A tailwind carries shells farther than you expect — ease off the power.',
    accent: '#9d4dff',
    shells: 9,
    parShells: 6,
    parTime: 210,
    parScore: 4900,
    wind: { x: 0, z: 1.2 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 0, el: 45, power: 56 },
    heights: buildHeights((gx, gz) => {
      if (gz <= 3) return 1; // keep the mortar pad clear
      const rim = Math.abs(gx) >= 6 || gz >= 27 || (gz >= 4 && gz <= 6);
      if (rim) return 4;
      if (Math.abs(gx) >= 5 || gz >= 25 || gz === 7) return 2;
      return 1;
    }),
    beacons: [
      { x: -6, z: 13 }, { x: 0, z: 16 }, { x: 6, z: 13 }, { x: -4, z: 23 }, { x: 2, z: 25 }, { x: 6, z: 29 },
    ],
  }),
  parseRange({
    id: 6,
    name: 'Terraces',
    hint: 'Stepped terraces climb downrange, and a headwind steals distance. High arcs carry best — add power for the far steps.',
    accent: '#ffdf2e',
    shells: 10,
    parShells: 7,
    parTime: 240,
    parScore: 5400,
    wind: { x: 0, z: -1.5 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 0, el: 52, power: 66 },
    heights: buildHeights((gx, gz) => {
      if (gz < 8) return 1;
      if (gz < 13) return 2;
      if (gz < 18) return 3;
      if (gz < 23) return 4;
      if (gz < 28) return 5;
      return 6;
    }),
    beacons: [
      { x: -6, z: 12 }, { x: 0, z: 15 }, { x: 6, z: 12 }, { x: -5, z: 21 }, { x: 1, z: 23 }, { x: 6, z: 26 }, { x: -2, z: 28 },
    ],
  }),
  parseRange({
    id: 7,
    name: 'Canyon Run',
    hint: 'A canyon channels every shot — beacons zigzag along the floor and one sits atop the wall. Diagonal wind pushes right and short.',
    accent: '#ff5470',
    shells: 11,
    parShells: 8,
    parTime: 270,
    parScore: 5900,
    wind: { x: 1.5, z: -1.0 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: -6, el: 48, power: 60 },
    heights: buildHeights((gx, gz) => {
      const ax = Math.abs(gx);
      if (ax >= 5) return gz % 4 === 0 ? 6 : 5; // canyon walls
      if (ax === 4) return 3;
      return 1;
    }),
    beacons: [
      { x: -3, z: 10 }, { x: 3, z: 11 }, { x: -3, z: 16 }, { x: 3, z: 17 },
      { x: -3, z: 22 }, { x: 3, z: 23 }, { x: -3, z: 28 }, { x: 6, z: 29 },
    ],
  }),
  parseRange({
    id: 8,
    name: 'The Pillars',
    hint: 'Beacons crown tall pillars. Land shells on the pillar tops — ground bursts will not reach them. Strong west wind.',
    accent: '#4dffd2',
    shells: 12,
    parShells: 9,
    parTime: 300,
    parScore: 6400,
    wind: { x: -2.8, z: 0.4 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 10, el: 55, power: 64 },
    heights: buildHeights((gx, gz) => {
      const pillars = [[-6, 11], [0, 12], [6, 11], [-3, 17], [3, 18]];
      for (const [px, pz] of pillars) {
        if (gx === px && gz === pz) return 5;
        if (Math.abs(gx - px) + Math.abs(gz - pz) === 1) return 3;
      }
      if (gz === 16 && (gx === -3 || gx === 3)) return 3; // cover blocks
      return 1;
    }),
    beacons: [
      { x: -6, z: 11 }, { x: 0, z: 12 }, { x: 6, z: 11 }, { x: -3, z: 17 }, { x: 3, z: 18 },
      { x: -6, z: 23 }, { x: 0, z: 24 }, { x: 6, z: 23 }, { x: -3, z: 29 },
    ],
  }),
  parseRange({
    id: 9,
    name: 'High Plateau',
    hint: 'Most beacons sit on a high plateau. Lob shells up onto it — flat shots smack the cliff face. Fresh east wind with a tail push.',
    accent: '#ff8a3d',
    shells: 13,
    parShells: 10,
    parTime: 330,
    parScore: 6900,
    wind: { x: 1.8, z: 0.8 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: -8, el: 58, power: 66 },
    heights: buildHeights((gx, gz) => {
      if (gz >= 17) return 4; // plateau
      if (gz >= 15) return 2; // ramp
      return 1;
    }),
    beacons: [
      { x: -7, z: 10 }, { x: -1, z: 12 }, { x: 5, z: 10 }, { x: -4, z: 17 }, { x: 2, z: 18 },
      { x: -6, z: 24 }, { x: 0, z: 24 }, { x: 6, z: 24 }, { x: -3, z: 29 }, { x: 3, z: 29 },
    ],
  }),
  parseRange({
    id: 10,
    name: 'The Fortress',
    hint: 'Fortress walls with narrow gaps guard the beacons. Arc over the walls or blast a breach. Strong wind drives shells left and short.',
    accent: '#6e8bff',
    shells: 14,
    parShells: 11,
    parTime: 360,
    parScore: 7400,
    wind: { x: -2.0, z: -2.0 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 8, el: 60, power: 70 },
    heights: buildHeights((gx, gz) => {
      if (gz === 15 && gx !== -3 && gx !== 3) return 5; // first wall, two gaps
      if (gz === 22 && gx !== 0) return 5; // second wall, one gap
      if (Math.abs(gx) === 7 && gz >= 16 && gz <= 21) return 4; // side walls
      if (gz === 14 || gz === 16 || gz === 21 || gz === 23) return 2;
      return 1;
    }),
    beacons: [
      { x: -7, z: 11 }, { x: -1, z: 12 }, { x: 5, z: 11 }, { x: -5, z: 18 }, { x: 1, z: 18 },
      { x: 8, z: 18 }, { x: -6, z: 24 }, { x: 0, z: 24 }, { x: 6, z: 24 }, { x: -3, z: 29 }, { x: 3, z: 29 },
    ],
  }),
  parseRange({
    id: 11,
    name: 'Crossfire Valley',
    hint: 'A valley crossfire: side ridges, cover blocks and a strong tail-cross wind. Every shot needs its own correction.',
    accent: '#ff3d7e',
    shells: 15,
    parShells: 12,
    parTime: 390,
    parScore: 7900,
    wind: { x: 2.2, z: 1.5 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: -10, el: 50, power: 58 },
    heights: buildHeights((gx, gz) => {
      const ax = Math.abs(gx);
      if (ax >= 7) return 4; // valley sides
      if (ax === 6) return 2;
      if ((gz === 14 && (gx === -3 || gx === 2)) || (gz === 20 && (gx === -1 || gx === 4)) || (gz === 25 && gx === -4)) return 3; // cover
      return 1;
    }),
    beacons: [
      { x: -7, z: 10 }, { x: -1, z: 11 }, { x: 5, z: 10 }, { x: -4, z: 16 }, { x: 2, z: 17 }, { x: 8, z: 16 },
      { x: -7, z: 22 }, { x: -1, z: 23 }, { x: 5, z: 22 }, { x: -5, z: 28 }, { x: 1, z: 29 }, { x: 7, z: 28 },
    ],
  }),
  parseRange({
    id: 12,
    name: 'Void Crown',
    hint: 'The final barrage: ridge, plateau and pillars under the strongest wind on the circuit. Thirteen beacons — walk every shot home.',
    accent: '#3dff9e',
    shells: 16,
    parShells: 13,
    parTime: 420,
    parScore: 8400,
    wind: { x: -3.0, z: -1.2 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: 12, el: 58, power: 72 },
    heights: buildHeights((gx, gz) => {
      const pillars = [[-4, 14], [2, 14], [-1, 19]];
      for (const [px, pz] of pillars) {
        if (gx === px && gz === pz) return 5;
        if (Math.abs(gx - px) + Math.abs(gz - pz) === 1) return 3;
      }
      if (gz >= 12 && gz <= 13 && gx !== 0) return 5; // ridge with a centre gap
      if (gz === 11 || gz === 14) return 3;
      if (gz >= 22) return 3; // rear plateau
      if (gz === 21) return 2;
      return 1;
    }),
    beacons: [
      { x: -7, z: 9 }, { x: -1, z: 9 }, { x: 5, z: 9 }, { x: -4, z: 14 }, { x: 2, z: 14 }, { x: 8, z: 14 },
      { x: -7, z: 19 }, { x: -1, z: 19 }, { x: 5, z: 19 }, { x: -4, z: 24 }, { x: 2, z: 24 }, { x: 8, z: 24 }, { x: -1, z: 29 },
    ],
  }),
];

export function rangeById(id) {
  return RANGES.find((r) => r.id === id) || null;
}

// ---------------------------------------------------------------- terrain
export function cellIndexX(gx) { return gx - GRID_X_MIN; }
export function cellIndexZ(gz) { return gz - GRID_Z_MIN; }

export function heightAt(heights, x, z) {
  const gx = Math.round(x);
  const gz = Math.round(z);
  if (gx < GRID_X_MIN || gx > GRID_X_MAX || gz < GRID_Z_MIN || gz > GRID_Z_MAX) return 0;
  return heights[cellIndexZ(gz)][cellIndexX(gx)];
}

export function beaconCentre(heights, beacon) {
  return { x: beacon.x, y: heightAt(heights, beacon.x, beacon.z) + BEACON_R, z: beacon.z };
}

// Remove every voxel whose centre lies within BLAST_R of the
// impact point. Returns the list of removed voxels {gx, gz, level}.
export function applyBlast(heights, ix, iy, iz) {
  const removed = [];
  const r2 = BLAST_R * BLAST_R;
  const gx0 = Math.max(GRID_X_MIN, Math.floor(ix - BLAST_R - 0.5));
  const gx1 = Math.min(GRID_X_MAX, Math.ceil(ix + BLAST_R + 0.5));
  const gz0 = Math.max(GRID_Z_MIN, Math.floor(iz - BLAST_R - 0.5));
  const gz1 = Math.min(GRID_Z_MAX, Math.ceil(iz + BLAST_R + 0.5));
  for (let gz = gz0; gz <= gz1; gz++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const row = heights[cellIndexZ(gz)];
      const col = cellIndexX(gx);
      let h = row[col];
      // voxels are removed from the top down while their centre is in the sphere
      while (h > 0) {
        const cy = h - 0.5; // centre of the top voxel
        const d2 = (gx - ix) * (gx - ix) + (cy - iy) * (cy - iy) + (gz - iz) * (gz - iz);
        if (d2 <= r2) { removed.push({ gx, gz, level: h - 1 }); h--; }
        else break;
      }
      row[col] = h;
    }
  }
  return removed;
}

export function cloneHeights(heights) {
  return heights.map((row) => [...row]);
}

// ---------------------------------------------------------------- run state
export function createSim(range, seed = 1) {
  return {
    range,
    phase: 'playing', // 'playing' | 'won' | 'lost'
    heights: cloneHeights(range.heights),
    beaconsAlive: range.beacons.map(() => true),
    aim: { ...range.defaultAim },
    shellsLeft: range.shells,
    shellsUsed: 0,
    score: 0,
    scoreParts: null,
    time: 0,
    shell: null, // {x,y,z,vx,vy,vz,age} while flying
    lastImpact: null, // {x,y,z} scar of the player's own last shell
    events: [],
    deniedReason: 'none',
    failReason: null,
    seed: seed >>> 0,
    acc: 0,
  };
}

export function startRange(id, seed = 1) {
  const range = rangeById(id);
  if (!range) return null;
  return createSim(range, seed);
}

export function beaconsDestroyed(sim) {
  return sim.beaconsAlive.filter((a) => !a).length;
}
export function allDestroyed(sim) {
  return sim.beaconsAlive.every((a) => !a);
}
export function liveScore(sim) { return sim ? sim.score : 0; }

function pushEvent(sim, type, x, y, z, extra = {}) {
  sim.events.push({ type, x, y, z, ...extra });
}

export function mortarPos(sim) {
  const m = sim.range.mortar;
  return { x: m.x, y: heightAt(sim.heights, m.x, m.z), z: m.z };
}

export function muzzlePos(sim, aim = sim.aim) {
  const base = mortarPos(sim);
  const dir = aimDirection(aim);
  return {
    x: base.x + dir.x * 0.7,
    y: base.y + MUZZLE_H + dir.y * 0.7,
    z: base.z + dir.z * 0.7,
  };
}

export function aimDirection(aim) {
  const az = (aim.az * Math.PI) / 180;
  const el = (aim.el * Math.PI) / 180;
  return {
    x: Math.cos(el) * Math.sin(az),
    y: Math.sin(el),
    z: Math.cos(el) * Math.cos(az),
  };
}

// ---------------------------------------------------------------- inputs
// Every input either acts or names its denial — never silence.
export function stepAim(sim, axis, dir, coarse = false) {
  if (!sim) return 'over';
  if (sim.phase === 'won' || sim.phase === 'lost') {
    sim.deniedReason = 'over';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'over' });
    return 'over';
  }
  if (!['az', 'el', 'power'].includes(axis) || (dir !== 1 && dir !== -1)) {
    sim.deniedReason = 'badaxis';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'badaxis' });
    return 'badaxis';
  }
  const aim = sim.aim;
  let next;
  if (axis === 'az') next = aim.az + dir * (coarse ? AIM.coarseDeg : AIM.fineDeg);
  else if (axis === 'el') next = aim.el + dir * (coarse ? AIM.coarseDeg : AIM.fineDeg);
  else next = aim.power + dir * (coarse ? AIM.coarsePower : AIM.finePower);
  const lo = axis === 'az' ? AIM.azMin : axis === 'el' ? AIM.elMin : AIM.powerMin;
  const hi = axis === 'az' ? AIM.azMax : axis === 'el' ? AIM.elMax : AIM.powerMax;
  if (next < lo || next > hi) {
    sim.deniedReason = 'clamp';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'clamp', axis });
    return 'clamp';
  }
  aim[axis] = next;
  sim.deniedReason = 'none';
  pushEvent(sim, 'aim', sim.range.mortar.x, 1, sim.range.mortar.z, { axis, value: next });
  return 'ok';
}

export function fire(sim) {
  if (!sim) return 'over';
  if (sim.phase === 'won' || sim.phase === 'lost') {
    sim.deniedReason = 'over';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'over' });
    return 'over';
  }
  if (sim.shell) {
    sim.deniedReason = 'flying';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'flying' });
    return 'flying';
  }
  if (sim.shellsLeft <= 0) {
    sim.deniedReason = 'noshells';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'noshells' });
    return 'noshells';
  }
  const aim = sim.aim;
  const dir = aimDirection(aim);
  const v = muzzleVelocity(aim.power);
  const m = muzzlePos(sim, aim);
  sim.shell = {
    x: m.x, y: m.y, z: m.z,
    vx: dir.x * v, vy: dir.y * v, vz: dir.z * v,
    age: 0,
  };
  sim.shellsLeft--;
  sim.shellsUsed++;
  sim.deniedReason = 'none';
  pushEvent(sim, 'fire', m.x, m.y, m.z, { az: aim.az, el: aim.el, power: aim.power });
  return 'fired';
}

// ---------------------------------------------------------------- ballistics
// Pure single-shot simulation on a heights copy: returns the impact
// point (or null if the shell leaves the world / times out).
export function simulateShot(range, heights, beaconsAlive, aim) {
  const base = { x: range.mortar.x, y: heightAt(heights, range.mortar.x, range.mortar.z), z: range.mortar.z };
  const dir = aimDirection(aim);
  const v = muzzleVelocity(aim.power);
  let x = base.x + dir.x * 0.7;
  let y = base.y + MUZZLE_H + dir.y * 0.7;
  let z = base.z + dir.z * 0.7;
  let vx = dir.x * v;
  let vy = dir.y * v;
  let vz = dir.z * v;
  const wind = range.wind;
  const maxSteps = Math.round(MAX_SHELL_TIME / STEP_DT);
  for (let i = 0; i < maxSteps; i++) {
    vx += wind.x * STEP_DT;
    vz += wind.z * STEP_DT;
    vy -= GRAVITY * STEP_DT;
    x += vx * STEP_DT;
    y += vy * STEP_DT;
    z += vz * STEP_DT;
    // beacon contact: shell sphere vs beacon sphere
    for (let b = 0; b < range.beacons.length; b++) {
      if (!beaconsAlive[b]) continue;
      const c = beaconCentre(heights, range.beacons[b]);
      const d = Math.hypot(x - c.x, y - c.y, z - c.z);
      if (d <= SHELL_R + BEACON_R) return { x, y, z };
    }
    // terrain contact
    if (y - SHELL_R <= heightAt(heights, x, z)) return { x, y, z };
    if (y < -2 || x < GRID_X_MIN - 6 || x > GRID_X_MAX + 6 || z < GRID_Z_MIN - 6 || z > GRID_Z_MAX + 12) {
      return null;
    }
  }
  return null;
}

// Score a candidate shot on a heights copy: beacons destroyed (x1000)
// + voxels removed. Used by the solver only.
function scoreShot(range, heights, beaconsAlive, aim) {
  const impact = simulateShot(range, heights, beaconsAlive, aim);
  if (!impact) return { score: -1, impact: null, destroyed: [] };
  const test = cloneHeights(heights);
  const removed = applyBlast(test, impact.x, impact.y, impact.z);
  const destroyed = [];
  for (let b = 0; b < range.beacons.length; b++) {
    if (!beaconsAlive[b]) continue;
    const c = beaconCentre(heights, range.beacons[b]);
    if (Math.hypot(impact.x - c.x, impact.y - c.y, impact.z - c.z) <= BLAST_R + BEACON_R) destroyed.push(b);
  }
  // tie-break: prefer impacts closer to the nearest surviving beacon
  let nearest = Infinity;
  for (let b = 0; b < range.beacons.length; b++) {
    if (!beaconsAlive[b] || destroyed.includes(b)) continue;
    const c = beaconCentre(heights, range.beacons[b]);
    nearest = Math.min(nearest, Math.hypot(impact.x - c.x, impact.y - c.y, impact.z - c.z));
  }
  const score = destroyed.length * 1000 + removed.length - (Number.isFinite(nearest) ? nearest * 0.1 : 0);
  return { score, impact, destroyed, removed: removed.length };
}

// ---------------------------------------------------------------- solver
// Greedy stepped-grid search with coarse-to-fine refinement.
// Deterministic: fixed grid order, strict-greater comparisons.
export function solveRange(range, maxShells = 20) {
  const heights = cloneHeights(range.heights);
  const alive = range.beacons.map(() => true);
  const shots = [];
  const azGrid = [];
  for (let az = AIM.azMin; az <= AIM.azMax; az += 4) azGrid.push(az);
  const elGrid = [];
  for (let el = AIM.elMin; el <= AIM.elMax; el += 4) elGrid.push(el);
  const pwGrid = [];
  for (let pw = AIM.powerMin; pw <= AIM.powerMax; pw += 8) pwGrid.push(pw);
  if (pwGrid[pwGrid.length - 1] !== AIM.powerMax) pwGrid.push(AIM.powerMax);

  while (alive.some((a) => a) && shots.length < maxShells) {
    // coarse pass
    let best = null;
    let bestScore = -Infinity;
    for (const az of azGrid) {
      for (const el of elGrid) {
        for (const power of pwGrid) {
          const s = scoreShot(range, heights, alive, { az, el, power });
          if (s.score > bestScore) { bestScore = s.score; best = { az, el, power }; }
        }
      }
    }
    if (!best) break;
    // fine refinement around the coarse winner (two passes)
    for (let pass = 0; pass < 2; pass++) {
      const azR = pass === 0 ? 4 : 1;
      const elR = pass === 0 ? 4 : 1;
      const pwR = pass === 0 ? 8 : 2;
      const azS = pass === 0 ? 2 : 1;
      const elS = pass === 0 ? 2 : 1;
      const pwS = pass === 0 ? 4 : 2;
      for (let az = best.az - azR; az <= best.az + azR; az += azS) {
        if (az < AIM.azMin || az > AIM.azMax) continue;
        for (let el = best.el - elR; el <= best.el + elR; el += elS) {
          if (el < AIM.elMin || el > AIM.elMax) continue;
          for (let power = best.power - pwR; power <= best.power + pwR; power += pwS) {
            if (power < AIM.powerMin || power > AIM.powerMax) continue;
            const s = scoreShot(range, heights, alive, { az, el, power });
            if (s.score > bestScore) { bestScore = s.score; best = { az, el, power }; }
          }
        }
      }
    }
    // apply the winning shot for real
    const applied = scoreShot(range, heights, alive, best);
    if (!applied.impact) break;
    applyBlast(heights, applied.impact.x, applied.impact.y, applied.impact.z);
    for (const b of applied.destroyed) alive[b] = false;
    shots.push({ ...best, destroyed: applied.destroyed.length });
    if (applied.destroyed.length === 0 && shots.length >= maxShells) break;
  }
  return {
    shots,
    shells: shots.length,
    cleared: alive.every((a) => !a),
  };
}

// ---------------------------------------------------------------- step
function explode(sim, ix, iy, iz) {
  // Beacon centres are captured BEFORE the blast: the documented
  // rule tests the blast sphere against where the beacon stood.
  const centres = sim.range.beacons.map((b) => beaconCentre(sim.heights, b));
  const removed = applyBlast(sim.heights, ix, iy, iz);
  sim.lastImpact = { x: ix, y: iy, z: iz };
  pushEvent(sim, 'explosion', ix, iy, iz, { removed: removed.length, voxels: removed });
  for (let b = 0; b < sim.range.beacons.length; b++) {
    if (!sim.beaconsAlive[b]) continue;
    const c = centres[b];
    if (Math.hypot(ix - c.x, iy - c.y, iz - c.z) <= BLAST_R + BEACON_R) {
      sim.beaconsAlive[b] = false;
      sim.score += SCORE.beacon;
      pushEvent(sim, 'beacon', c.x, c.y, c.z, { index: b, destroyed: beaconsDestroyed(sim) });
    }
  }
  if (allDestroyed(sim)) {
    finishClear(sim);
  } else if (sim.shellsLeft <= 0) {
    sim.phase = 'lost';
    sim.failReason = 'shells';
    sim.scoreParts = { play: sim.score, clear: 0, shells: 0, time: 0 };
    pushEvent(sim, 'gameover', ix, iy, iz);
  }
}

function finishClear(sim) {
  sim.phase = 'won';
  const shellBonus = sim.shellsLeft * SCORE.shellBonus;
  const timeBonus = Math.max(0, Math.round((sim.range.parTime - sim.time) * SCORE.timeBonusPerSec));
  sim.scoreParts = {
    play: sim.score,
    clear: SCORE.clear,
    shells: shellBonus,
    time: timeBonus,
  };
  sim.score += SCORE.clear + shellBonus + timeBonus;
  const m = mortarPos(sim);
  pushEvent(sim, 'clear', m.x, m.y + 1, m.z, { score: sim.score });
}

function substep(sim, dt) {
  if (sim.phase !== 'playing') return;
  sim.time += dt;
  const s = sim.shell;
  if (!s) return;
  const wind = sim.range.wind;
  s.vx += wind.x * dt;
  s.vz += wind.z * dt;
  s.vy -= GRAVITY * dt;
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;
  s.age += dt;
  // beacon contact
  for (let b = 0; b < sim.range.beacons.length; b++) {
    if (!sim.beaconsAlive[b]) continue;
    const c = beaconCentre(sim.heights, sim.range.beacons[b]);
    if (Math.hypot(s.x - c.x, s.y - c.y, s.z - c.z) <= SHELL_R + BEACON_R) {
      const { x, y, z } = s;
      sim.shell = null;
      explode(sim, x, y, z);
      return;
    }
  }
  // terrain contact
  if (s.y - SHELL_R <= heightAt(sim.heights, s.x, s.z)) {
    const { x, y, z } = s;
    sim.shell = null;
    explode(sim, x, y, z);
    return;
  }
  // out of bounds / timeout: shell is lost, no explosion
  if (s.y < -2 || s.x < GRID_X_MIN - 6 || s.x > GRID_X_MAX + 6 || s.z < GRID_Z_MIN - 6 || s.z > GRID_Z_MAX + 12 || s.age > MAX_SHELL_TIME) {
    sim.lastImpact = { x: s.x, y: Math.max(0, s.y), z: s.z };
    pushEvent(sim, 'lost', s.x, Math.max(0, s.y), s.z);
    sim.shell = null;
    if (sim.shellsLeft <= 0 && !allDestroyed(sim)) {
      sim.phase = 'lost';
      sim.failReason = 'shells';
      sim.scoreParts = { play: sim.score, clear: 0, shells: 0, time: 0 };
      pushEvent(sim, 'gameover', s.x, 0, s.z);
    }
  }
}

export function step(sim, dt) {
  if (!sim) return;
  sim.acc += Math.min(dt, 0.25);
  while (sim.acc >= STEP_DT) {
    substep(sim, STEP_DT);
    sim.acc -= STEP_DT;
    if (sim.phase === 'won' || sim.phase === 'lost') { sim.acc = 0; break; }
  }
}

export function rankFor(sim) {
  if (!sim || sim.phase !== 'won') return null;
  if (sim.shellsUsed <= sim.range.parShells && sim.score >= sim.range.parScore) return 'S';
  if (sim.shellsUsed <= sim.range.parShells + 1) return 'A';
  return 'B';
}

// ---------------------------------------------------------------- save
export function defaultSave() {
  return {
    version: 1,
    unlocked: 1,
    best: {},
    settings: {
      volume: 60,
      shake: 100,
      music: true,
      sfx: true,
      muted: false,
      flash: true,
      textSize: 'normal',
      contrast: false,
    },
  };
}

export function serializeSave(save) {
  return JSON.stringify(save);
}

export function parseSave(text) {
  const base = defaultSave();
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') return base;
    if (typeof data.unlocked === 'number') base.unlocked = clamp(Math.floor(data.unlocked), 1, RANGES.length);
    if (data.best && typeof data.best === 'object') {
      for (const [k, v] of Object.entries(data.best)) {
        if (v && typeof v.score === 'number') {
          base.best[k] = { score: v.score, time: typeof v.time === 'number' ? v.time : 0, rank: ['S', 'A', 'B'].includes(v.rank) ? v.rank : null };
        }
      }
    }
    if (data.settings && typeof data.settings === 'object') {
      Object.assign(base.settings, data.settings);
    }
    return base;
  } catch {
    return base;
  }
}

export function recordBest(save, rangeId, result) {
  const prev = save.best[rangeId];
  if (!prev || result.score > prev.score) {
    save.best[rangeId] = { score: result.score, time: result.time || 0, rank: result.rank || null };
  }
  if (result.won) {
    save.unlocked = Math.max(save.unlocked, Math.min(RANGES.length, rangeId + 1));
  }
  return save;
}

export function isRangeUnlocked(save, rangeId) {
  return rangeId <= (save.unlocked || 1);
}

// ---------------------------------------------------------------- feedback tiers
export const FEEDBACK_TIERS = {
  small: { trauma: [0.10, 0.20], hitStop: 0 },
  medium: { trauma: [0.30, 0.50], hitStop: 0.05 },
  large: { trauma: [0.70, 1.00], hitStop: 0.12 },
};
export const FEEDBACK_LAYERS = ['sound', 'particles', 'shake', 'flash', 'pop', 'hitstop'];
export const FEEDBACK = {
  aim: { tier: 'small', trauma: 0.10, hitStop: 0, sfx: 'aim', particles: 3, flash: 0 },
  fire: { tier: 'medium', trauma: 0.34, hitStop: 0.05, sfx: 'fire', particles: 18, flash: 0.15 },
  explosion: { tier: 'large', trauma: 0.72, hitStop: 0.08, sfx: 'explosion', particles: 44, flash: 0.4 },
  beacon: { tier: 'large', trauma: 0.80, hitStop: 0.12, sfx: 'beacon', particles: 52, flash: 0.5 },
  lost: { tier: 'small', trauma: 0.14, hitStop: 0, sfx: 'lost', particles: 10, flash: 0 },
  clear: { tier: 'large', trauma: 0.85, hitStop: 0.12, sfx: 'clear', particles: 60, flash: 0.5 },
  gameover: { tier: 'large', trauma: 0.70, hitStop: 0.10, sfx: 'gameover', particles: 30, flash: 0.3 },
  denied: { tier: 'small', trauma: 0.12, hitStop: 0, sfx: 'denied', particles: 4, flash: 0 },
};
