# Neon Barrage

A 3D neon artillery game built with Three.js. A mortar sits on voxel terrain. Step its azimuth, elevation and power tap by tap, then FIRE — shells arc under gravity and wind, exploding on impact to blast voxel blocks apart and destroy target beacons. Destroy every beacon before your shells run out. Stepped aiming is the skill.

**Status: v0.1.0 — M1 core.** Play it live: https://namdev-muse.github.io/neon-barrage/ M1 ships 3 hand-crafted ranges with a solver-certified par for each, a live 3D menu, screen stack, HUD, Web Audio SFX + generative music, particles/trauma shake/hit-stop, per-range S/A/B clear ranks, settings, and an FPS guard.

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Step the aim** (on-screen buttons or keys): azimuth ◀ ▶, elevation ▲ ▼, power − +. Single arrows are fine steps (1° / 2 power), double arrows are coarse steps (4° / 8 power). Every tap is one discrete step — never a hold.
- **FIRE** (button or Space): the shell flies under gravity and the range's wind, then explodes. The blast destroys voxel blocks and any beacon caught in it. Terrain is destructible — blast through a ridge or blow cover away.
- **Beacons**: destroy every beacon before your shells run out to clear the range. A beacon is destroyed when the blast sphere reaches it; blasting the ground out from under one drops it but does not kill it.
- **No trajectory preview.** Judging the arc is the skill. The glowing scar ring marks where your **last shell landed** — feedback so you can walk your fire onto the target, never a prediction.
- Score: 1000 for the clear, 500 per beacon, 100 per shell remaining, plus a time bonus. Best score and rank (S/A/B) are saved per range; clearing unlocks the next.

## Ranges (M1 — 3 ranges)

| # | Range | Beacons | Shells | Par shells | Wind | Identity |
|---|-------|---------|--------|------------|------|----------|
| 1 | First Salvo | 2 | 5 | 2 | none | Teaching range — flat ground, two beacons, generous budget |
| 2 | The Ridge | 3 | 6 | 3 | light E | A 6-voxel ridge guards the beacons — arc over it or blast through |
| 3 | Crosswind | 4 | 7 | 4 | strong E | Strong crosswind deflects every shell; destructible cover blocks |

Par shells are certified by the stepped-grid solver (coarse-to-fine search over azimuth/elevation/power) and replayed through the public `stepAim`/`fire` inputs in the bot harness. Budgets are par+3.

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
npm run smoke       # sim rules (104 checks)
npm run bot         # anti-slop gates: solver clears all 3 ranges in exactly
                    # par shells via public inputs; random-aim 0/50 per range;
                    # spam-fire and no-input fail
npm run render-check  # headless Chromium: menu, aim steps move barrel,
                      # fire explodes, autopilot clears, FPS guard, portrait
npm run screenshots   # size sweep 1280x720 / 2560x1080 / 1080x2340
npm run serve         # local server on port 8951
```

## Playtest path (not in the player UI)

- `?range=N` jumps straight into range N; `?unlock=1` unlocks all ranges; `?seed=N` fixes the run seed.
- `window.__barrage` exposes `version`, `state`, `ranges()`, `startRange(n)`, `stepAim(axis, dir, coarse)`, `fire()`, `autopilot(on)`, `info()`, `feel()`, `audio()`, `fps()` for tests and playtests.

## Known issues (v0.1.0)

- **Live FUN playtest pending at deploy.** Gates so far: solver clears all 3 ranges headlessly at par, render check + size-sweep eye-checks pass. The tap-only live playtest verdict is recorded in the sprint milestone log.
- **Portrait framing.** On tall phone aspect ratios the range fits the width, leaving vertical bands above/below — a geometry limit of fitting a deep range in a narrow viewport.
- **Menu demo visibility (landscape).** The menu panel hugs the left and the demo range renders right of centre, but the mortar end of the demo sits partly behind the panel.

## License

MIT — see [LICENSE](LICENSE).
