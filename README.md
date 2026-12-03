# Iron Salvo

A 3D desert-canyon artillery game built with Three.js. A mortar sits on rock terrain in a sun-bleached canyon range. Step its azimuth, elevation and power tap by tap, then FIRE — shells arc under gravity and wind, exploding on impact to blast rock apart and destroy signal flares. Destroy every flare before your shells run out. Stepped aiming is the skill.

(Formerly Neon Barrage — rethemed mid-sprint per user, 2026-12-02. Same repo and URL; saves carry over.)

**Status: v1.0.0 — release.** Play it live: https://namdev-muse.github.io/neon-barrage/ Iron Salvo is a desert-canyon artillery range in late-afternoon sun (sand / terracotta / rust / gunmetal / olive, ember only for explosions and flares), with authored mortar hardware, signal flares on tripods, layered mesas, ACES tone mapping with a shadow-casting sun, and a custom stencil-military UI kit over the live animated menu. The game: stepped-aim mortar fire over 12 solver-certified ranges (pars strictly increasing, 2→13 shells), three shell types with real tradeoffs, a salvage Armory whose upgrades gate the late ranges, armored + patrolling flares, per-range S/A/B ranks, accessibility settings, and an FPS guard. v1.0.0 ships the exact M5 playtested build (visual scorecard 2.6 average, no category below 2) with a version bump only — no gameplay changes.

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Step the aim** (on-screen buttons or keys): azimuth ◀ ▶, elevation ▲ ▼, power − +. Single arrows are fine steps (1° / 2 power), double arrows are coarse steps (4° / 8 power). Every tap is one discrete step — never a hold.
- **FIRE** (button or Space): the shell flies under gravity and the range's wind, then explodes. The blast destroys rock blocks and any signal flare caught in it. Terrain is destructible — blast through a ridge or blow cover away.
- **Signal flares**: destroy every flare before your shells run out to clear the range. A flare is destroyed when the blast sphere reaches it; blasting the ground out from under one drops it but does not kill it.
- **No trajectory preview.** Judging the arc is the skill. The scorch scar marks where your **last shell landed** — feedback so you can walk your fire onto the target, never a prediction.
- Score: 1000 for the clear, 500 per flare, 100 per shell remaining, plus a time bonus. Best score and rank (S/A/B) are saved per range; clearing unlocks the next.

## Shells & upgrades (M4)

- **Standard** (key 1): balanced blast, limited only by the range's shell budget.
- **Cluster** (key 2, from Range 4): a wider crater for clearing cover and ridges, but the light submunitions drift 1.5× more in wind. Limited stock per range.
- **Bunker-Buster** (key 3, from Range 7): heavy and narrow, barely drifts (0.6× wind), punches deep down its impact column — and the **only** shell that can destroy an **armored flare** (steel shroud). Limited stock per range.
- **Patrolling flares** (from Range 8) step one cell after every shot you fire. Aim at where they stand now.
- **Salvage & the Armory**: flares pay +10 salvage each (even on a failed run), clears +50, leftover shells +5 each. Spend it between ranges on **Munitions Rack** (+1/+2 bunker shells per range, +1 cluster at level 2), **Rifled Barrel** (wind drift ×0.75/×0.5) and **Heavy Charge** (+0.3/+0.6 blast radius). Ranges 8–12 carry more armored flares than the base bunker stock — without the Rack they cannot be cleared at all.

## The Iron Salvo look (M5)

- **World**: sun-bleached desert canyon at late afternoon — sand plain, packed-dirt range pad, layered rock-strata terrain, fg/mg/bg canyon mesas, drifting dust motes, heat-haze fog for depth only, dusk-gradient sky.
- **Mortar**: authored field hardware — baseplate, bipod, stencilled "M-81" tube, breech, elevation arc, sight, carry handle — in worn gunmetal/olive canvas textures.
- **Signal flares**: tripod + canister + flickering ember flame with glow sprite, smoke column and scorch ring; armored flares wear a riveted steel shroud.
- **Render**: ACES filmic tone mapping, shadow-casting warm sun key + hemisphere fill + downrange rim, PMREM environment light, soft shadows on terrain and hardware.
- **UI**: custom stencil-military kit — brass + olive riveted plates, gunmetal instrument buttons, brass shell casings, the big rust FIRE plate, stamped title over the live animated range. No glow text, no stock styling.
- **Sound**: deep mortar thump, canyon rumble, flare pop + crackle, ratchet-click aim steps; generative music at a desert-march tempo that lifts as flares fall.

## Feel (M3)

Every event fires a complete feedback bundle within ~100ms, tiered small/medium/large (trauma-squared shake; hit-stop on medium+ only):

- **Aim step**: ratchet click, brass tick on the stepped readout, barrel kick, muzzle sparks. A denied step shakes the readout and names the reason.
- **Fire**: 120ms muzzle-flash pop + light spike (dimmed under reduce-flashing), barrel recoil, shell trail (line + dust particles — where the shell *is*, never a predicted arc).
- **Explosion**: dust shockwave ring to blast radius, ember + rock debris, crater scar.
- **Flare kill**: the flare dies on screen (scale-up + fade + ring burst), +500 pop, HUD pulses, music-lift sting.
- **Shell lost / budget fail**: named pop + toast; at ≤2 shells the HUD casings go ember with a warning toast before the fail.
- **Scar**: a fresh impact expands in with a fading dust column, then settles into the steady pulse — feedback for walking fire home, never a prediction.

## Ranges (M2 — 12 ranges)

| # | Range | Flares | Shells | Par shells | Wind | Identity |
|---|-------|--------|--------|------------|------|----------|
| 1 | First Salvo | 2 | 5 | 2 | none | Teaching range — flat ground, two flares, generous budget |
| 2 | The Ridge | 3 | 6 | 3 | light E | A 6-voxel ridge guards the flares — arc over it or blast through |
| 3 | Crosswind | 4 | 7 | 4 | strong E | Strong crosswind deflects every shell; destructible cover blocks |
| 4 | Twin Mesas | 5 | 8 | 5 | light W | Two ridges in series — judge both arcs |
| 5 | The Bowl | 6 | 9 | 6 | tailwind | Crater bowl with a high rim; tailwind carries shells long |
| 6 | Terraces | 7 | 10 | 7 | headwind | Stepped terraces climb downrange; headwind steals distance |
| 7 | Canyon Run | 8 | 11 | 8 | diagonal | Canyon zigzag; the wall-top flare is **armored** (bunker intro, exactly 1 carried) |
| 8 | The Pillars | 9 | 12 | 9 | strong W | Pillar tops; 2 **armored**, 1 **patrolling** — first Rack gate |
| 9 | High Plateau | 10 | 13 | 10 | fresh E + tail | Plateau lob shots; 2 **armored** on the plateau |
| 10 | The Stronghold | 11 | 14 | 11 | strong head-cross | Gapped walls; 3 **armored** inside, 1 patrolling outside — needs Rack II |
| 11 | Crossfire Valley | 12 | 15 | 12 | strong tail-cross | Cover blocks; 3 **armored**, 1 patrolling — cluster clears, bunker cracks |
| 12 | Iron Crown | 13 | 16 | 13 | strongest | Ridge + plateau + pillars; 4 **armored**, 2 patrolling, the last flare both at once |

Par shells are certified by the stepped-grid solver (coarse-to-fine search over azimuth/elevation/power **and shell type**, Rack-II loadout) and replayed through the public `selectShell`/`stepAim`/`fire` inputs in the bot harness. Budgets are par+3. Flares sit more than two kill radii apart — at both patrol cells for moving flares — so no single shell can destroy two: par is geometry, not luck. The bot harness also proves the depth gates: a standard-only bot fails ranges 7–12, and the full shell mix with no upgrades fails ranges 8–12.

## Design rules

- **One mechanic: stepped aiming.** Discrete taps only, never holds — so tap-only playtest tooling can genuinely play it.
- **No oracle**: no trajectory arc, no predicted impact point, no aim assist. The shell trail shows where the shell *is*; the scar shows where your last shell *landed*.
- **Every denied input names its reason** (aim clamp, shell in flight, no shells left, range over) — never silence.
- Deterministic ballistics: fixed 1/120s substeps, gravity + per-range wind, voxel heightfield terrain.

## Tech

- Three.js 0.160.0 via import map (pinned CDN module), no build step, static files.
- `physics.js` is a pure, deterministic simulation core (no DOM/Three.js). `game.js` is the presentation layer (rendering, input, audio, feel, screen stack).
- Web Audio synth SFX + generative music that lifts as flares fall. Accessibility toggles: shake %, reduce flashing, text size, high contrast, plus a performance readout and an FPS guard.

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

## Known issues (v1.0.0)

- **First-attempt aiming is steep.** The M1 live playtest cleared Range 1 by taps in par, but a genuine by-eye first attempt missed — fixed-camera depth/azimuth mapping takes a few shells to learn. The scar marker is the teacher; there is deliberately no trajectory preview.
- **Late ranges are long.** Range 12 asks for 13 successful shots (par 13, budget 16) — solver-certified, but a full clear is a multi-minute run of stepped aiming.
- **Portrait framing.** On tall phone aspect ratios the range fits the width, leaving vertical bands above/below — a geometry limit of fitting a deep range in a narrow viewport.
- **Menu demo visibility (landscape).** The menu panel hugs the left and the demo range renders right of centre, but the mortar end of the demo sits partly behind the panel.

## License

MIT — see [LICENSE](LICENSE).
