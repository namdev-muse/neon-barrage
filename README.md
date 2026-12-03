# Neon Barrage

A 3D neon artillery game built with Three.js. A mortar sits on voxel terrain. Step its azimuth, elevation and power tap by tap, then FIRE — shells arc under gravity and wind, exploding on impact to blast voxel blocks apart and destroy target beacons. Destroy every beacon before your shells run out. Stepped aiming is the skill.

**Status: v0.4.1 — M4 depth systems (+ azimuth control fix).** Play it live: https://namdev-muse.github.io/neon-barrage/ M4 adds interacting depth over the 12-range circuit: three shell types with real tradeoffs (Standard / Cluster / Bunker-Buster), an upgrade economy between ranges (salvage buys Munitions Rack / Rifled Barrel / Heavy Charge in the Armory), and range modifiers (shielded beacons only a bunker-buster can kill; patrolling beacons that step a cell after every shot). Systems interact: late ranges carry more shielded beacons than the base bunker stock, so the Rack upgrade is mandatory there — a one-strategy bot (standard-only, or no upgrades) provably fails late ranges while the decision solver clears all 12 in par. Underneath: the M3 feedback pass (per-event tier bundles, muzzle flash + recoil, shell trail, shockwave, scar pulse, music lift), solver-certified pars (strictly increasing, 2→13 shells), a live 3D menu, screen stack, per-range S/A/B clear ranks, settings, and an FPS guard.

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Step the aim** (on-screen buttons or keys): azimuth ◀ ▶, elevation ▲ ▼, power − +. Single arrows are fine steps (1° / 2 power), double arrows are coarse steps (4° / 8 power). Every tap is one discrete step — never a hold.
- **FIRE** (button or Space): the shell flies under gravity and the range's wind, then explodes. The blast destroys voxel blocks and any beacon caught in it. Terrain is destructible — blast through a ridge or blow cover away.
- **Beacons**: destroy every beacon before your shells run out to clear the range. A beacon is destroyed when the blast sphere reaches it; blasting the ground out from under one drops it but does not kill it.
- **No trajectory preview.** Judging the arc is the skill. The glowing scar ring marks where your **last shell landed** — feedback so you can walk your fire onto the target, never a prediction.
- Score: 1000 for the clear, 500 per beacon, 100 per shell remaining, plus a time bonus. Best score and rank (S/A/B) are saved per range; clearing unlocks the next.

## Shells & upgrades (M4)

- **Standard** (key 1): balanced blast, limited only by the range's shell budget.
- **Cluster** (key 2, from Range 4): a wider crater for clearing cover and ridges, but the light submunitions drift 1.5× more in wind. Limited stock per range.
- **Bunker-Buster** (key 3, from Range 7): heavy and narrow, barely drifts (0.6× wind), punches deep down its impact column — and the **only** shell that can destroy a **shielded beacon** (grey armor ring). Limited stock per range.
- **Patrolling beacons** (from Range 8) step one cell after every shot you fire. Aim at where they stand now.
- **Salvage & the Armory**: beacons pay +10 salvage each (even on a failed run), clears +50, leftover shells +5 each. Spend it between ranges on **Munitions Rack** (+1/+2 bunker shells per range, +1 cluster at level 2), **Rifled Barrel** (wind drift ×0.75/×0.5) and **Heavy Charge** (+0.3/+0.6 blast radius). Ranges 8–12 carry more shielded beacons than the base bunker stock — without the Rack they cannot be cleared at all.

## Feel (M3)

Every event fires a complete feedback bundle within ~100ms, tiered small/medium/large (trauma-squared shake; hit-stop on medium+ only):

- **Aim step**: tick sound, gold tick on the stepped readout, barrel kick, muzzle sparks. A denied step shakes the readout and names the reason.
- **Fire**: muzzle-flash pop + light spike (dimmed under reduce-flashing), barrel recoil, shell trail (line + gold particles — where the shell *is*, never a predicted arc).
- **Explosion**: shockwave ring to blast radius, orange + voxel-blue debris, crater scar.
- **Beacon kill**: the beacon dies on screen (scale-up + fade + ring burst), +500 pop, HUD pulses, music-lift sting.
- **Shell lost / budget fail**: named pop + toast; at ≤2 shells the HUD pips go red with a warning toast before the fail.
- **Scar**: a fresh impact expands in with a fading depth beam, then settles into the steady pulse — feedback for walking fire home, never a prediction.

## Ranges (M2 — 12 ranges)

| # | Range | Beacons | Shells | Par shells | Wind | Identity |
|---|-------|---------|--------|------------|------|----------|
| 1 | First Salvo | 2 | 5 | 2 | none | Teaching range — flat ground, two beacons, generous budget |
| 2 | The Ridge | 3 | 6 | 3 | light E | A 6-voxel ridge guards the beacons — arc over it or blast through |
| 3 | Crosswind | 4 | 7 | 4 | strong E | Strong crosswind deflects every shell; destructible cover blocks |
| 4 | Twin Peaks | 5 | 8 | 5 | light W | Two ridges in series — judge both arcs |
| 5 | The Bowl | 6 | 9 | 6 | tailwind | Crater bowl with a high rim; tailwind carries shells long |
| 6 | Terraces | 7 | 10 | 7 | headwind | Stepped terraces climb downrange; headwind steals distance |
| 7 | Canyon Run | 8 | 11 | 8 | diagonal | Canyon zigzag; the wall-top beacon is **shielded** (bunker intro, exactly 1 carried) |
| 8 | The Pillars | 9 | 12 | 9 | strong W | Pillar tops; 2 **shielded**, 1 **patrolling** — first Rack gate |
| 9 | High Plateau | 10 | 13 | 10 | fresh E + tail | Plateau lob shots; 2 **shielded** on the plateau |
| 10 | The Fortress | 11 | 14 | 11 | strong head-cross | Gapped walls; 3 **shielded** inside, 1 patrolling outside — needs Rack II |
| 11 | Crossfire Valley | 12 | 15 | 12 | strong tail-cross | Cover blocks; 3 **shielded**, 1 patrolling — cluster clears, bunker cracks |
| 12 | Void Crown | 13 | 16 | 13 | strongest | Ridge + plateau + pillars; 4 **shielded**, 2 patrolling, the last beacon both at once |

Par shells are certified by the stepped-grid solver (coarse-to-fine search over azimuth/elevation/power **and shell type**, Rack-II loadout) and replayed through the public `selectShell`/`stepAim`/`fire` inputs in the bot harness. Budgets are par+3. Beacons sit more than two kill radii apart — at both patrol cells for moving beacons — so no single shell can destroy two: par is geometry, not luck. The bot harness also proves the depth gates: a standard-only bot fails ranges 7–12, and the full shell mix with no upgrades fails ranges 8–12.

## Design rules

- **One mechanic: stepped aiming.** Discrete taps only, never holds — so tap-only playtest tooling can genuinely play it.
- **No oracle**: no trajectory arc, no predicted impact point, no aim assist. The shell trail shows where the shell *is*; the scar shows where your last shell *landed*.
- **Every denied input names its reason** (aim clamp, shell in flight, no shells left, range over) — never silence.
- Deterministic ballistics: fixed 1/120s substeps, gravity + per-range wind, voxel heightfield terrain.

## Tech

- Three.js 0.160.0 via import map (pinned CDN module), no build step, static files.
- `physics.js` is a pure, deterministic simulation core (no DOM/Three.js). `game.js` is the presentation layer (rendering, input, audio, feel, screen stack).
- Web Audio synth SFX + generative music that lifts as beacons fall. Accessibility toggles: shake %, reduce flashing, text size, high contrast, plus a performance readout and an FPS guard.

## Tests

```sh
npm test            # smoke + bot gates
npm run smoke       # sim rules incl. M4 shells/shields/patrols/upgrades/salvage
npm run bot         # anti-slop gates: decision solver clears all 12 ranges in
                    # exactly par shells via public inputs; one-strategy bots
                    # (standard-only, no upgrades) fail late ranges; random
                    # aim+shell 0/50 per range; spam-fire and no-input fail
npm run render-check  # headless Chromium: menu, aim steps move barrel,
                      # fire explodes, shell selector + Armory, autopilot
                      # clears, ?range=12, FPS guard, portrait
npm run screenshots   # size sweep 1280x720 / 2560x1080 / 1080x2340
npm run serve         # local server on port 8951
```

## Playtest path (not in the player UI)

- `?range=N` jumps straight into range N; `?unlock=1` unlocks all ranges; `?seed=N` fixes the run seed.
- `window.__barrage` exposes `version`, `state`, `ranges()`, `startRange(n)`, `stepAim(axis, dir, coarse)`, `selectShell(type)`, `fire()`, `buyUpgrade(track)`, `autopilot(on)`, `info()`, `feel()`, `audio()`, `fps()` for tests and playtests.

## Known issues (v0.4.0)

- **First-attempt aiming is steep.** The M1 live playtest cleared Range 1 by taps in par, but a genuine by-eye first attempt missed — fixed-camera depth/azimuth mapping takes a few shells to learn. The scar marker is the teacher; there is deliberately no trajectory preview.
- **Late ranges are long.** Range 12 asks for 13 successful shots (par 13, budget 16) — solver-certified, but a full clear is a multi-minute run of stepped aiming.
- **Portrait framing.** On tall phone aspect ratios the range fits the width, leaving vertical bands above/below — a geometry limit of fitting a deep range in a narrow viewport.
- **Menu demo visibility (landscape).** The menu panel hugs the left and the demo range renders right of centre, but the mortar end of the demo sits partly behind the panel.

## License

MIT — see [LICENSE](LICENSE).
