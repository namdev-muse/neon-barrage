// Iron Salvo v0.5.0 — pure simulation core (no DOM, no Three.js).
// (Formerly Neon Barrage; rethemed in M5 per user 2026-12-02 —
// same repo/URL, same save key, sim rules unchanged.)
//
// A 3D desert-canyon artillery game: a mortar sits on voxel terrain. The
// player steps azimuth, elevation and power in discrete taps
// (each tap = one step; coarse or fine), then taps FIRE. The shell
// flies under gravity + wind, explodes on impact, destroys voxel
// blocks and signal flares within its blast radius. Destroy every
// flare before shells run out to clear the range.
//
// M4 depth systems (user, 2026-12-02 — depth or it doesn't ship):
// three shell types with real tradeoffs (standard / cluster /
// bunker-buster), an upgrade economy between ranges (salvage buys
// Munitions Rack / Rifled Barrel / Heavy Charge), and range
// modifiers (shielded beacons only a bunker-buster can kill;
// moving beacons that patrol one cell after every resolved shot).
// Systems interact: shielded counts outgrow the base bunker
// inventory in late ranges, so the Rack upgrade is mandatory
// there; barrel/charge change which shell and route is optimal.
// A one-strategy bot (standard-only, or no upgrades) fails late
// ranges; the decision solver clears all 12 in par.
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

export const VERSION = '0.5.0';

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

// ---------------------------------------------------------------- M4 depth
// Shell types. voxelR = voxel-removal sphere radius; killDist =
// blast-to-beacon-centre distance that destroys a normal beacon;
// killShielded = same vs a shielded beacon (Infinity = immune: a
// shielded beacon can ONLY be destroyed by a bunker-buster — direct
// shell contact included). windMul scales wind acceleration for the
// shell (cluster submunitions drift, the heavy bunker shell barely
// does). deep = extra voxels punched down the impact column.
export const SHELL_TYPES = ['standard', 'cluster', 'bunker'];
export const SHELLS = {
  standard: { voxelR: 2.3, killDist: 2.75, killShielded: Infinity, windMul: 1.0, deep: 0 },
  cluster: { voxelR: 3.0, killDist: 2.75, killShielded: Infinity, windMul: 1.5, deep: 0 },
  bunker: { voxelR: 1.5, killDist: 2.0, killShielded: 2.75, windMul: 0.6, deep: 3 },
};
export const SHELL_NAMES = { standard: 'Standard', cluster: 'Cluster', bunker: 'Bunker-Buster' };

// Upgrades, bought with salvage between ranges (2 levels per track).
// rack: +1/+2 bunker shells per range (and +1 cluster at level 2).
// barrel: wind effect x0.75 / x0.5. charge: +0.3/+0.6 voxel + kill
// radius on every shell (shielded immunity is unaffected).
export const UPGRADE_TRACKS = ['rack', 'barrel', 'charge'];
export const UPGRADE_COSTS = { rack: [60, 120], barrel: [50, 110], charge: [50, 110] };
export const UPGRADE_NAMES = { rack: 'Munitions Rack', barrel: 'Rifled Barrel', charge: 'Heavy Charge' };
export const ZERO_UPGRADES = { rack: 0, barrel: 0, charge: 0 };

export function normalizeUpgrades(u) {
  const out = { ...ZERO_UPGRADES };
  if (u && typeof u === 'object') {
    for (const t of UPGRADE_TRACKS) {
      if (typeof u[t] === 'number') out[t] = clamp(Math.floor(u[t]), 0, 2);
    }
  }
  return out;
}
export function barrelWindFactor(upgrades) {
  return 1 - 0.25 * normalizeUpgrades(upgrades).barrel;
}
export function chargeBonus(upgrades) {
  return 0.3 * normalizeUpgrades(upgrades).charge;
}
// Per-range special-shell inventory: the range's base counts plus
// the Rack bonus. Standard shells are limited only by the range's
// total shell budget.
export function shellInventoryFor(range, upgrades) {
  const up = normalizeUpgrades(upgrades);
  const base = range.shellsInventory || { cluster: 0, bunker: 0 };
  return {
    cluster: base.cluster + (up.rack >= 2 ? 1 : 0),
    bunker: base.bunker + up.rack,
  };
}

// Salvage: the upgrade currency. Beacon salvage banks even on a
// failed run (failed runs still advance — itch.io study rule 7);
// the clear bonus only pays on a win.
export const SALVAGE = { beacon: 10, clear: 50, shellLeft: 5 };
export function salvageForRun(sim) {
  if (!sim) return 0;
  let s = beaconsDestroyed(sim) * SALVAGE.beacon;
  if (sim.phase === 'won') s += SALVAGE.clear + sim.shellsLeft * SALVAGE.shellLeft;
  return s;
}
export function buyUpgrade(save, track) {
  if (!save || !UPGRADE_TRACKS.includes(track)) return 'badtrack';
  save.upgrades = normalizeUpgrades(save.upgrades);
  const level = save.upgrades[track];
  if (level >= 2) return 'maxed';
  const cost = UPGRADE_COSTS[track][level];
  if ((save.salvage || 0) < cost) return 'poorsalvage';
  save.salvage -= cost;
  save.upgrades[track] = level + 1;
  return 'bought';
}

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
  const beacons = (def.beacons || []).map((b, i) => ({
    x: b.x, z: b.z, index: i,
    shielded: !!b.shielded,
    // moving: {dx, dz} — the beacon patrols between its home cell
    // and home+delta, stepping after every resolved shot (discrete,
    // deterministic: shotsResolved 0 -> home, 1 -> home+delta,
    // 2 -> home, ...). Both cells keep >2 kill radii from every
    // other beacon (smoke-asserted), so par stays geometry.
    moving: b.moving ? { dx: b.moving.dx || 0, dz: b.moving.dz || 0 } : null,
  }));
  return { shellsInventory: { cluster: 0, bunker: 0 }, ...def, beacons };
}

export const RANGES = [
  parseRange({
    id: 1,
    name: 'First Salvo',
    hint: 'Step the aim with the buttons (or arrows), then FIRE. Watch where your shell lands — the scar marks your last impact. Destroy both signal flares.',
    accent: '#d98e4a',
    shells: 5,
    parShells: 2,
    parTime: 150,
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
    hint: 'A tall ridge guards the flares. Arc high over it — or blast a notch through and shoot the gap. Light crosswind.',
    accent: '#b5563c',
    shells: 6,
    parShells: 3,
    parTime: 200,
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
    accent: '#c9a227',
    shells: 7,
    parShells: 4,
    parTime: 260,
    parScore: 3900,
    wind: { x: 2.8, z: -0.4 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: -10, el: 45, power: 60 },
    heights: buildHeights((gx, gz) => {
      // destructible cover blocks in front of the flare line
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
    name: 'Twin Mesas',
    hint: 'Two ridges guard the range. Arc over the first, then judge the second — light west wind nudges shells left. NEW: Cluster shells (key 2) blast a wider crater but drift more in wind.',
    accent: '#7a8450',
    shells: 8,
    parShells: 5,
    parTime: 310,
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
    shellsInventory: { cluster: 2, bunker: 0 },
    beacons: [
      { x: -5, z: 14 }, { x: 1, z: 17 }, { x: 6, z: 14 }, { x: -3, z: 24 }, { x: 4, z: 27 },
    ],
  }),
  parseRange({
    id: 5,
    name: 'The Bowl',
    hint: 'A crater bowl with a high rim. A tailwind carries shells farther than you expect — ease off the power.',
    accent: '#a9714b',
    shells: 9,
    parShells: 6,
    parTime: 360,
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
    shellsInventory: { cluster: 2, bunker: 0 },
    beacons: [
      { x: -6, z: 13 }, { x: 0, z: 16 }, { x: 6, z: 13 }, { x: -4, z: 23 }, { x: 2, z: 25 }, { x: 6, z: 29 },
    ],
  }),
  parseRange({
    id: 6,
    name: 'Terraces',
    hint: 'Stepped terraces climb downrange, and a headwind steals distance. High arcs carry best — add power for the far steps.',
    accent: '#d4b06a',
    shells: 10,
    parShells: 7,
    parTime: 410,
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
    shellsInventory: { cluster: 3, bunker: 0 },
    beacons: [
      { x: -6, z: 12 }, { x: 0, z: 15 }, { x: 6, z: 12 }, { x: -5, z: 21 }, { x: 1, z: 23 }, { x: 6, z: 26 }, { x: -2, z: 28 },
    ],
  }),
  parseRange({
    id: 7,
    name: 'Canyon Run',
    hint: 'A canyon channels every shot — flares zigzag along the floor and one sits atop the wall. Diagonal wind pushes right and short. NEW: the wall-top flare is ARMORED (steel shroud) — only a Bunker-Buster shell (key 3) can kill it. You have one: make it count.',
    accent: '#9c4a2f',
    shells: 11,
    parShells: 8,
    parTime: 460,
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
    shellsInventory: { cluster: 3, bunker: 1 },
    beacons: [
      { x: -3, z: 10 }, { x: 3, z: 11 }, { x: -3, z: 16 }, { x: 3, z: 17 },
      { x: -3, z: 22 }, { x: 3, z: 23 }, { x: -3, z: 28 }, { x: 6, z: 29, shielded: true },
    ],
  }),
  parseRange({
    id: 8,
    name: 'The Pillars',
    hint: 'Flares crown tall pillars. Land shells on the pillar tops — ground bursts will not reach them. Strong west wind. Two flares are ARMORED and one PATROLS a cell after every shot — check the Armory for more bunker shells.',
    accent: '#6b7c5e',
    shells: 12,
    parShells: 9,
    parTime: 510,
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
    shellsInventory: { cluster: 3, bunker: 1 },
    beacons: [
      { x: -6, z: 11 }, { x: 0, z: 12, shielded: true }, { x: 6, z: 11 }, { x: -3, z: 17 }, { x: 3, z: 18 },
      { x: -6, z: 23, moving: { dx: -1, dz: 0 } }, { x: 0, z: 24, shielded: true }, { x: 6, z: 23 }, { x: -3, z: 29 },
    ],
  }),
  parseRange({
    id: 9,
    name: 'High Plateau',
    hint: 'Most flares sit on a high plateau. Lob shells up onto it — flat shots smack the cliff face. Fresh east wind with a tail push. Two plateau flares are ARMORED — bunker shells only.',
    accent: '#c17c4a',
    shells: 13,
    parShells: 10,
    parTime: 560,
    parScore: 6900,
    wind: { x: 1.8, z: 0.8 },
    mortar: { x: 0, z: 1 },
    defaultAim: { az: -8, el: 58, power: 66 },
    heights: buildHeights((gx, gz) => {
      if (gz >= 17) return 4; // plateau
      if (gz >= 15) return 2; // ramp
      return 1;
    }),
    shellsInventory: { cluster: 3, bunker: 1 },
    beacons: [
      { x: -7, z: 10 }, { x: -1, z: 12 }, { x: 5, z: 10 }, { x: -4, z: 17 }, { x: 2, z: 18, shielded: true },
      { x: -6, z: 24 }, { x: 0, z: 24 }, { x: 6, z: 24 }, { x: -3, z: 29 }, { x: 3, z: 29, shielded: true },
    ],
  }),
  parseRange({
    id: 10,
    name: 'The Stronghold',
    hint: 'Stronghold walls with narrow gaps guard the flares. Arc over the walls or blast a breach. Strong wind drives shells left and short. Three ARMORED flares inside the walls and one patrol outside — bring a full Munitions Rack.',
    accent: '#5e6b73',
    shells: 14,
    parShells: 11,
    parTime: 610,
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
    shellsInventory: { cluster: 4, bunker: 1 },
    beacons: [
      { x: -7, z: 11, moving: { dx: -1, dz: 0 } }, { x: -1, z: 12 }, { x: 5, z: 11 }, { x: -5, z: 18 }, { x: 1, z: 18, shielded: true },
      { x: 8, z: 18 }, { x: -6, z: 24 }, { x: 0, z: 24, shielded: true }, { x: 6, z: 24 }, { x: -3, z: 29 }, { x: 3, z: 29, shielded: true },
    ],
  }),
  parseRange({
    id: 11,
    name: 'Crossfire Valley',
    hint: 'A valley crossfire: side ridges, cover blocks and a strong tail-cross wind. Every shot needs its own correction. Three ARMORED flares, one on patrol — cluster shells clear the cover, bunkers crack the shields.',
    accent: '#b03a2e',
    shells: 15,
    parShells: 12,
    parTime: 660,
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
    shellsInventory: { cluster: 4, bunker: 1 },
    beacons: [
      { x: -7, z: 10, moving: { dx: -1, dz: 0 } }, { x: -1, z: 11 }, { x: 5, z: 10 }, { x: -4, z: 16 }, { x: 2, z: 17, shielded: true }, { x: 8, z: 16 },
      { x: -7, z: 22 }, { x: -1, z: 23, shielded: true }, { x: 5, z: 22 }, { x: -5, z: 28 }, { x: 1, z: 29, shielded: true }, { x: 7, z: 28 },
    ],
  }),
  parseRange({
    id: 12,
    name: 'Iron Crown',
    hint: 'The final barrage: ridge, plateau and pillars under the strongest wind on the circuit. Thirteen flares — four ARMORED, two on patrol, the last both at once. Walk every shot home.',
    accent: '#e0a458',
    shells: 16,
    parShells: 13,
    parTime: 710,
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
    shellsInventory: { cluster: 4, bunker: 2 },
    beacons: [
      { x: -7, z: 9, moving: { dx: -1, dz: 0 } }, { x: -1, z: 9 }, { x: 5, z: 9 }, { x: -4, z: 14 }, { x: 2, z: 14, shielded: true }, { x: 8, z: 14 },
      { x: -7, z: 19 }, { x: -1, z: 19, shielded: true }, { x: 5, z: 19 }, { x: -4, z: 24 }, { x: 2, z: 24, shielded: true }, { x: 8, z: 24 }, { x: -1, z: 29, shielded: true, moving: { dx: 0, dz: 1 } },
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

// A moving beacon patrols home <-> home+delta, one step per
// resolved shot: even shotsResolved -> home, odd -> home+delta.
export function beaconPosAt(beacon, shotsResolved = 0) {
  if (beacon.moving && shotsResolved % 2 === 1) {
    return { x: beacon.x + beacon.moving.dx, z: beacon.z + beacon.moving.dz };
  }
  return { x: beacon.x, z: beacon.z };
}

export function beaconCentreAt(heights, beacon, shotsResolved = 0) {
  const p = beaconPosAt(beacon, shotsResolved);
  return { x: p.x, y: heightAt(heights, p.x, p.z) + BEACON_R, z: p.z };
}

export function beaconCentre(heights, beacon) {
  return beaconCentreAt(heights, beacon, 0);
}

// Remove every voxel whose centre lies within `radius` of the
// impact point. With deep > 0 (bunker-buster), up to `deep` extra
// voxels are punched down the impact column below the sphere.
// Returns the list of removed voxels {gx, gz, level}.
export function applyBlast(heights, ix, iy, iz, radius = BLAST_R, deep = 0) {
  const removed = [];
  const r2 = radius * radius;
  const gx0 = Math.max(GRID_X_MIN, Math.floor(ix - radius - 0.5));
  const gx1 = Math.min(GRID_X_MAX, Math.ceil(ix + radius + 0.5));
  const gz0 = Math.max(GRID_Z_MIN, Math.floor(iz - radius - 0.5));
  const gz1 = Math.min(GRID_Z_MAX, Math.ceil(iz + radius + 0.5));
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
  if (deep > 0) {
    const gx = Math.round(ix);
    const gz = Math.round(iz);
    if (gx >= GRID_X_MIN && gx <= GRID_X_MAX && gz >= GRID_Z_MIN && gz <= GRID_Z_MAX) {
      const row = heights[cellIndexZ(gz)];
      const col = cellIndexX(gx);
      let h = row[col];
      for (let n = 0; n < deep && h > 0; n++) {
        removed.push({ gx, gz, level: h - 1 });
        h--;
      }
      row[col] = h;
    }
  }
  return removed;
}

// Kill distance for a shell type against a beacon (charge bonus
// widens every shell; shielded immunity is absolute for non-bunker
// and returns -1 — never Infinity, which would kill at any range).
export function killDistFor(shellType, beacon, upgrades) {
  const spec = SHELLS[shellType] || SHELLS.standard;
  const base = beacon.shielded ? spec.killShielded : spec.killDist;
  return base === Infinity ? -1 : base + chargeBonus(upgrades);
}
export function voxelRadiusFor(shellType, upgrades) {
  const spec = SHELLS[shellType] || SHELLS.standard;
  return spec.voxelR + chargeBonus(upgrades);
}

export function cloneHeights(heights) {
  return heights.map((row) => [...row]);
}

// ---------------------------------------------------------------- run state
export function createSim(range, seed = 1, loadout = null) {
  const upgrades = normalizeUpgrades(loadout && loadout.upgrades);
  return {
    range,
    phase: 'playing', // 'playing' | 'won' | 'lost'
    heights: cloneHeights(range.heights),
    beaconsAlive: range.beacons.map(() => true),
    aim: { ...range.defaultAim },
    shellsLeft: range.shells,
    shellsUsed: 0,
    shotsResolved: 0, // explosions + lost shells; drives moving beacons
    score: 0,
    scoreParts: null,
    time: 0,
    shell: null, // {x,y,z,vx,vy,vz,age,type} while flying
    shellType: 'standard', // currently loaded shell (M4)
    inventory: shellInventoryFor(range, upgrades), // special shells left
    upgrades,
    lastImpact: null, // {x,y,z} scar of the player's own last shell
    events: [],
    deniedReason: 'none',
    failReason: null,
    seed: seed >>> 0,
    acc: 0,
  };
}

export function startRange(id, seed = 1, loadout = null) {
  const range = rangeById(id);
  if (!range) return null;
  return createSim(range, seed, loadout);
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

// Load a shell type (M4 public input, discrete tap like every
// input). Denials name their reason — never silence.
export function selectShell(sim, type) {
  if (!sim) return 'over';
  if (sim.phase === 'won' || sim.phase === 'lost') {
    sim.deniedReason = 'over';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'over' });
    return 'over';
  }
  if (!SHELL_TYPES.includes(type)) {
    sim.deniedReason = 'badshell';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'badshell' });
    return 'badshell';
  }
  if (type !== 'standard' && sim.inventory[type] <= 0) {
    sim.deniedReason = 'noshelltype';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'noshelltype', shell: type });
    return 'noshelltype';
  }
  sim.shellType = type;
  sim.deniedReason = 'none';
  pushEvent(sim, 'shell', sim.range.mortar.x, 1, sim.range.mortar.z, { shell: type });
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
  const type = sim.shellType || 'standard';
  if (type !== 'standard' && sim.inventory[type] <= 0) {
    sim.deniedReason = 'noshelltype';
    pushEvent(sim, 'denied', sim.range.mortar.x, 1, sim.range.mortar.z, { reason: 'noshelltype', shell: type });
    return 'noshelltype';
  }
  const aim = sim.aim;
  const dir = aimDirection(aim);
  const v = muzzleVelocity(aim.power);
  const m = muzzlePos(sim, aim);
  sim.shell = {
    x: m.x, y: m.y, z: m.z,
    vx: dir.x * v, vy: dir.y * v, vz: dir.z * v,
    age: 0,
    type,
  };
  sim.shellsLeft--;
  sim.shellsUsed++;
  if (type !== 'standard') sim.inventory[type]--;
  sim.deniedReason = 'none';
  pushEvent(sim, 'fire', m.x, m.y, m.z, { az: aim.az, el: aim.el, power: aim.power, shell: type });
  return 'fired';
}

// ---------------------------------------------------------------- ballistics
// Pure single-shot simulation on a heights copy: returns the impact
// point (or null if the shell leaves the world / times out). Wind
// acceleration scales with the shell type and the Rifled Barrel
// upgrade; moving beacons sit at their shotsResolved position.
export function simulateShot(range, heights, beaconsAlive, aim, shellType = 'standard', upgrades = null, shotsResolved = 0) {
  const base = { x: range.mortar.x, y: heightAt(heights, range.mortar.x, range.mortar.z), z: range.mortar.z };
  const dir = aimDirection(aim);
  const v = muzzleVelocity(aim.power);
  let x = base.x + dir.x * 0.7;
  let y = base.y + MUZZLE_H + dir.y * 0.7;
  let z = base.z + dir.z * 0.7;
  let vx = dir.x * v;
  let vy = dir.y * v;
  let vz = dir.z * v;
  const spec = SHELLS[shellType] || SHELLS.standard;
  const windMul = spec.windMul * barrelWindFactor(upgrades);
  const wind = range.wind;
  const maxSteps = Math.round(MAX_SHELL_TIME / STEP_DT);
  for (let i = 0; i < maxSteps; i++) {
    vx += wind.x * windMul * STEP_DT;
    vz += wind.z * windMul * STEP_DT;
    vy -= GRAVITY * STEP_DT;
    x += vx * STEP_DT;
    y += vy * STEP_DT;
    z += vz * STEP_DT;
    // beacon contact: shell sphere vs beacon sphere
    for (let b = 0; b < range.beacons.length; b++) {
      if (!beaconsAlive[b]) continue;
      const c = beaconCentreAt(heights, range.beacons[b], shotsResolved);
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
function scoreShot(range, heights, beaconsAlive, aim, shellType = 'standard', upgrades = null, shotsResolved = 0) {
  const impact = simulateShot(range, heights, beaconsAlive, aim, shellType, upgrades, shotsResolved);
  if (!impact) return { score: -1, impact: null, destroyed: [] };
  const test = cloneHeights(heights);
  const spec = SHELLS[shellType] || SHELLS.standard;
  const removed = applyBlast(test, impact.x, impact.y, impact.z, voxelRadiusFor(shellType, upgrades), spec.deep);
  const destroyed = [];
  for (let b = 0; b < range.beacons.length; b++) {
    if (!beaconsAlive[b]) continue;
    const c = beaconCentreAt(heights, range.beacons[b], shotsResolved);
    if (Math.hypot(impact.x - c.x, impact.y - c.y, impact.z - c.z) <= killDistFor(shellType, range.beacons[b], upgrades)) destroyed.push(b);
  }
  // tie-break: prefer impacts closer to the nearest surviving beacon
  // this shell type could actually kill (shielded beacons only count
  // for bunker shots — walking standard fire at a shield is wasted).
  let nearest = Infinity;
  for (let b = 0; b < range.beacons.length; b++) {
    if (!beaconsAlive[b] || destroyed.includes(b)) continue;
    if (killDistFor(shellType, range.beacons[b], upgrades) < 0) continue;
    const c = beaconCentreAt(heights, range.beacons[b], shotsResolved);
    nearest = Math.min(nearest, Math.hypot(impact.x - c.x, impact.y - c.y, impact.z - c.z));
  }
  const score = destroyed.length * 1000 + removed.length - (Number.isFinite(nearest) ? nearest * 0.1 : 0);
  return { score, impact, destroyed, removed: removed.length };
}

// ---------------------------------------------------------------- solver
// Greedy stepped-grid search with coarse-to-fine refinement, over
// aim AND shell type (M4). Deterministic: fixed grid order,
// strict-greater comparisons. opts: { upgrades, allowedShells,
// maxShells }. Inventory limits are honoured: a shot needing a
// special shell with none left is never chosen. Bunker shots are
// only searched while a shielded beacon lives (standard dominates
// bunker vs normal beacons: wider kill radius).
export function solveRange(range, opts = {}) {
  const upgrades = normalizeUpgrades(opts.upgrades);
  const allowed = (opts.allowedShells || SHELL_TYPES).filter((t) => SHELL_TYPES.includes(t));
  const maxShells = opts.maxShells ?? range.shells;
  const inventory = shellInventoryFor(range, upgrades);
  const heights = cloneHeights(range.heights);
  const alive = range.beacons.map(() => true);
  const shots = [];
  let shotsResolved = 0;
  const azGrid = [];
  for (let az = AIM.azMin; az <= AIM.azMax; az += 4) azGrid.push(az);
  const elGrid = [];
  for (let el = AIM.elMin; el <= AIM.elMax; el += 4) elGrid.push(el);
  const pwGrid = [];
  for (let pw = AIM.powerMin; pw <= AIM.powerMax; pw += 8) pwGrid.push(pw);
  if (pwGrid[pwGrid.length - 1] !== AIM.powerMax) pwGrid.push(AIM.powerMax);

  while (alive.some((a) => a) && shots.length < maxShells) {
    const shieldedAlive = range.beacons.some((b, i) => alive[i] && b.shielded);
    // Provable dead end: shielded beacons only die to bunker shells.
    const shieldedCount = range.beacons.filter((b, i) => alive[i] && b.shielded).length;
    if (shieldedCount > 0 && (!allowed.includes('bunker') || inventory.bunker < shieldedCount)) break;
    const shellsNow = allowed.filter((t) =>
      (t === 'standard' || inventory[t] > 0) && (t !== 'bunker' || shieldedAlive || !allowed.includes('standard')));
    // coarse pass
    let best = null;
    let bestScore = -Infinity;
    for (const shell of shellsNow) {
      for (const az of azGrid) {
        for (const el of elGrid) {
          for (const power of pwGrid) {
            const s = scoreShot(range, heights, alive, { az, el, power }, shell, upgrades, shotsResolved);
            if (s.score > bestScore) { bestScore = s.score; best = { az, el, power, shell }; }
          }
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
            const s = scoreShot(range, heights, alive, { az, el, power }, best.shell, upgrades, shotsResolved);
            if (s.score > bestScore) { bestScore = s.score; best = { az, el, power, shell: best.shell }; }
          }
        }
      }
    }
    // apply the winning shot for real
    const applied = scoreShot(range, heights, alive, best, best.shell, upgrades, shotsResolved);
    if (!applied.impact) break;
    const spec = SHELLS[best.shell];
    applyBlast(heights, applied.impact.x, applied.impact.y, applied.impact.z, voxelRadiusFor(best.shell, upgrades), spec.deep);
    for (const b of applied.destroyed) alive[b] = false;
    if (best.shell !== 'standard') inventory[best.shell]--;
    shots.push({ ...best, destroyed: applied.destroyed.length });
    shotsResolved++;
    if (applied.destroyed.length === 0 && shots.length >= maxShells) break;
  }
  return {
    shots,
    shells: shots.length,
    cleared: alive.every((a) => !a),
  };
}

// ---------------------------------------------------------------- step
function explode(sim, ix, iy, iz, shellType = 'standard') {
  // Beacon centres are captured BEFORE the blast: the documented
  // rule tests the blast sphere against where the beacon stood
  // (moving beacons at their pre-shot patrol position).
  const centres = sim.range.beacons.map((b) => beaconCentreAt(sim.heights, b, sim.shotsResolved));
  const spec = SHELLS[shellType] || SHELLS.standard;
  const removed = applyBlast(sim.heights, ix, iy, iz, voxelRadiusFor(shellType, sim.upgrades), spec.deep);
  sim.lastImpact = { x: ix, y: iy, z: iz };
  sim.shotsResolved++;
  pushEvent(sim, 'explosion', ix, iy, iz, { removed: removed.length, voxels: removed, shell: shellType });
  for (let b = 0; b < sim.range.beacons.length; b++) {
    if (!sim.beaconsAlive[b]) continue;
    const c = centres[b];
    if (Math.hypot(ix - c.x, iy - c.y, iz - c.z) <= killDistFor(shellType, sim.range.beacons[b], sim.upgrades)) {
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
  const spec = SHELLS[s.type] || SHELLS.standard;
  const windMul = spec.windMul * barrelWindFactor(sim.upgrades);
  s.vx += wind.x * windMul * dt;
  s.vz += wind.z * windMul * dt;
  s.vy -= GRAVITY * dt;
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;
  s.age += dt;
  // beacon contact
  for (let b = 0; b < sim.range.beacons.length; b++) {
    if (!sim.beaconsAlive[b]) continue;
    const c = beaconCentreAt(sim.heights, sim.range.beacons[b], sim.shotsResolved);
    if (Math.hypot(s.x - c.x, s.y - c.y, s.z - c.z) <= SHELL_R + BEACON_R) {
      const { x, y, z } = s;
      const type = s.type;
      sim.shell = null;
      explode(sim, x, y, z, type);
      return;
    }
  }
  // terrain contact
  if (s.y - SHELL_R <= heightAt(sim.heights, s.x, s.z)) {
    const { x, y, z } = s;
    const type = s.type;
    sim.shell = null;
    explode(sim, x, y, z, type);
    return;
  }
  // out of bounds / timeout: shell is lost, no explosion
  if (s.y < -2 || s.x < GRID_X_MIN - 6 || s.x > GRID_X_MAX + 6 || s.z < GRID_Z_MIN - 6 || s.z > GRID_Z_MAX + 12 || s.age > MAX_SHELL_TIME) {
    sim.lastImpact = { x: s.x, y: Math.max(0, s.y), z: s.z };
    sim.shotsResolved++;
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
    salvage: 0,
    upgrades: { ...ZERO_UPGRADES },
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
    if (typeof data.salvage === 'number' && Number.isFinite(data.salvage)) {
      base.salvage = Math.max(0, Math.floor(data.salvage));
    }
    // M4 migration: pre-M4 saves have no upgrades block — defaults apply.
    base.upgrades = normalizeUpgrades(data.upgrades);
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
  shell: { tier: 'small', trauma: 0.10, hitStop: 0, sfx: 'ui', particles: 4, flash: 0 },
  upgrade: { tier: 'medium', trauma: 0.30, hitStop: 0.04, sfx: 'clear', particles: 24, flash: 0.15 },
  fire: { tier: 'medium', trauma: 0.34, hitStop: 0.05, sfx: 'fire', particles: 18, flash: 0.15 },
  explosion: { tier: 'large', trauma: 0.72, hitStop: 0.08, sfx: 'explosion', particles: 44, flash: 0.4 },
  beacon: { tier: 'large', trauma: 0.80, hitStop: 0.12, sfx: 'beacon', particles: 52, flash: 0.5 },
  lost: { tier: 'small', trauma: 0.14, hitStop: 0, sfx: 'lost', particles: 10, flash: 0 },
  clear: { tier: 'large', trauma: 0.85, hitStop: 0.12, sfx: 'clear', particles: 60, flash: 0.5 },
  gameover: { tier: 'large', trauma: 0.70, hitStop: 0.10, sfx: 'gameover', particles: 30, flash: 0.3 },
  denied: { tier: 'small', trauma: 0.12, hitStop: 0, sfx: 'denied', particles: 4, flash: 0 },
};
