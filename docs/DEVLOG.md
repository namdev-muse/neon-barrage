# Iron Salvo — devlog

(Formerly Neon Barrage — rethemed mid-sprint per user, 2026-12-02. Same repo and URL; entries below v0.5.0 keep their original wording.)


## v1.0.0 — release (2026-12-03)

Release-only milestone (M6, PEAK gate): the exact M5 playtested build ships as v1.0.0 — version bump in `physics.js`/`package.json` and the test version asserts, README status refresh, fresh screenshots, and one test-hardening change (the render check's budget-fail waits were lengthened after a slow-software-rendering timeout flake; no gameplay code changed). The M5 visual scorecard (2.6 average, no category below 2; hero/lighting/UI at 3) and the live FUN playtest GO carried the gate; M6 re-verified smoke, bot, render check and the size sweep on the release build, pushed via browser upload, verified the live site serves v1.0.0, and ran a final live playthrough before tagging the GitHub release.

## v0.5.0 — M5 IRON SALVO retheme + PEAK graphics/menu pass (2026-12-03)

The game is now **Iron Salvo**: a sun-bleached desert-canyon artillery range in late-afternoon light (user decision 2026-12-02 — the all-neon rut ends here). Same repo, same URL, same save key: existing bests, ranks, salvage and upgrades load unchanged. The sim is untouched except per-range accent colours, range names (Twin Mesas / The Stronghold / Iron Crown), hint wording, and parTime pacing (see below).

**Identity**: sand / terracotta / rust / gunmetal / olive drab, ember orange only for explosions and signal flares. Beacons are now signal flares on tripods (flickering ember flame, glow sprite, smoke column, scorch ring); shielded beacons wear a riveted steel shroud. The mortar is authored field hardware — baseplate, bipod, stencilled "M-81" tube, breech, elevation arc, sight, carry handle — in worn gunmetal/olive canvas textures. Terrain is layered rock strata (canvas texture + per-level palette + jitter) on a packed-dirt pad over a sand plain, inside layered canyon mesas (fg/mg/bg) with drifting dust motes and heat-haze fog for depth only.

**Render**: ACES filmic tone mapping, shadow-casting warm sun key + hemisphere fill + downrange rim, PMREM environment light from a warm sky scene, dusk-gradient sky dome. Voxels and hardware cast/receive soft shadows.

**UI kit** (custom-authored, no generic defaults): stencil type, brass + olive riveted plates, gunmetal instrument buttons, brass shell casings in the HUD, the big rust riveted FIRE plate, stamped title treatment with unit stars over the live animated range. Zero glow text anywhere.

**Sound**: deep mortar thump, canyon rumble, flare pop + crackle, ratchet-click aim steps; generative music slowed to a desert march.

**Nits closed**: muzzle flash 90ms → 120ms (freezable in stills); portrait HUD mid plate wraps instead of squeezing and the aim readout clears the wrapped controls; parTime re-paced ×~1.7 (150s → 710s across the circuit) against realistic tap-stepping time — budgets, pars and par scores unchanged, so solver gates are unaffected.

## v0.4.1 — azimuth control fix (2026-12-03)

The M4 live playtest hand-cleared Range 1 (Rank A) but caught a control-mapping defect: the ◀/▶ azimuth buttons (and A/D / arrow keys) moved impacts opposite to their labels — the camera looks down +z, so sim +az lands screen-left. Fixed at the UI layer only (buttons/keys step az with flipped sign; sim, solver and saved data untouched), so "right" now walks fire right on screen. Gates re-run: smoke, bot, render check.

## v0.4.0 — M4 depth systems (2026-12-03)

M4 is the depth pass (user, 2026-12-02: gameplay depth or it doesn't ship — a core mechanic plus interacting supporting systems, not a single trick). Three systems land on the stepped-aim core, layered one at a time so each is taught where failure is cheap:

**Shell types** (keys 1/2/3, discrete taps like every input): Standard (balanced), Cluster from Range 4 (voxel radius 3.0 for clearing cover, 1.5× wind drift, limited stock), Bunker-Buster from Range 7 (narrow 1.5 voxel radius, 2.0 kill vs normal beacons, 0.6× wind drift, punches 3 extra voxels down its impact column, limited stock). Shell colour in flight names the type.

**Range modifiers**: shielded beacons (grey armor ring, counts 1→4 across ranges 7–12) are immune to standard and cluster blasts — only a bunker-buster kills them, direct contact included. Patrolling beacons (ranges 8, 10, 11, and two on 12) step one cell after every resolved shot, deterministically, keeping >2 kill radii from every other beacon at both patrol cells so par stays geometry. Range 12's final beacon is shielded *and* patrolling — the climax combination.

**Upgrade economy**: beacons pay +10 salvage each (even on a failed run, so failed runs still advance), clears +50, leftover shells +5 each. The Armory (menu + end screens) sells Munitions Rack (+1/+2 bunker shells per range, +1 cluster at level 2; 60/120 salvage), Rifled Barrel (wind ×0.75/×0.5; 50/110) and Heavy Charge (+0.3/+0.6 blast radius; 50/110). The systems interact by construction: base bunker stock trails the shielded count from Range 8, Rack I suffices for 8–9, Rack II is required for 10–12; barrel/charge change which shell and route is optimal per range (a rifled cluster in crosswind, a charged standard for cover). Saves migrate: pre-M4 saves load with salvage 0 / upgrades zeroed, bests and unlocks untouched.

**Gates**: the solver now searches aim × shell type under a loadout. Decision solver (Rack II) clears all 12 ranges in exactly par, replayed through the public `selectShell`/`stepAim`/`fire` inputs. One-strategy bots fail as designed: standard-only fails ranges 7–12 (shield immunity), the full mix with no upgrades fails 8–12 (stock < shielded), Rack I fails 10–12. Random aim+shell 0/50 per range; spam-fire and no-input fail everywhere. Smoke covers shell profiles, immunity (including the Infinity-kill-distance trap: immunity is −1, never Infinity), patrol parity, inventory denials by name, salvage math, purchase flow and save migration. New UI is styled in the existing button language only (no new neon-specific visuals) so the M5 Iron Salvo retheme stays cheap.

## v0.3.0 — M3 feel & juice (2026-12-02)

M3 is the feedback pass: every event now fires a complete tier bundle within ~100ms, and the HUD/music react to the run instead of sitting static.

**Per-event bundles** (small/medium/large tiers from the game-feel skill, trauma-squared shake, hit-stop only on medium+):
- **Aim step** (small): tick sound, gold tick on the stepped readout, barrel kick, 3 muzzle sparks. A denied step shakes the readout and names the reason in the toast.
- **Fire** (medium): muzzle-flash pop + point-light spike at the barrel tip (dimmed under reduce-flashing), barrel recoil, shell trail (line + gold trail particles — where the shell *is*, never a predicted arc).
- **Explosion** (large): shockwave ring expanding to blast radius, orange + voxel-blue debris, crater scar.
- **Beacon kill** (large): the beacon now dies on screen — scale-up + fade + ring burst over 0.45s instead of vanishing — plus the +500 pop, HUD beacon/score pulses, and a music-lift sting whose pitch climbs with beacons destroyed.
- **Shell lost** (small): SHELL LOST pop clamped on screen + named toast.
- **Range clear** (large): confetti bursts over every beacon position.
- **Budget fail** (large): OUT OF SHELLS pop; before that, the HUD names the squeeze — pips go red at ≤2 shells with a warning toast at 2 and at 1.

**Scar pulse**: a fresh impact expands in over 0.5s with a fading vertical depth beam (~2s), then settles into the steady ring pulse — the last-impact feedback reads in depth without ever predicting the next shot.

**Music lift**: the generative loop already lifted with beacons destroyed (pad notes, density, octave); M3 adds the per-kill sting and asserts the lift in the render check (0 → 1 → 2 across a range-1 clear).

**Framing**: tall ranges (height ≥ 5: The Ridge, Twin Peaks, Canyon Run, The Pillars, The Fortress, Void Crown) pull the camera back 7% and aim it higher, fixing the M2 nit where Void Crown's pillar-top beacons clipped the top edge.

**Gates**: smoke 191 checks (bundle-shape/tier assertions + the shell-lost sim path), bot gates unchanged (no sim-rule changes), render check asserts every M3 bundle by hook (muzzle flash timer, trail visibility, scar pulse, lost pop/toast, HUD score pulse, music lift, low-shell danger, budget-fail gameover), size sweep inspected by eye.

## v0.2.0 — M2 range craft (2026-12-02)

M2 grows the circuit from 3 ranges to 12, each with its own terrain, beacon placement, wind and solver-certified par. Pars strictly increase 2→13 (one more beacon per range), budgets par+3 throughout.

**New ranges**: Twin Peaks (twin ridges, light W), The Bowl (crater rim, tailwind), Terraces (climbing steps, headwind), Canyon Run (canyon zigzag + wall-top beacon, diagonal wind), The Pillars (beacons on 5-voxel pillars, strong W), High Plateau (plateau lob shots, fresh E + tail), The Fortress (gapped walls, strong head-cross), Crossfire Valley (valley sides + cover, strong tail-cross), Void Crown (ridge + plateau + pillars, strongest wind, 13 beacons).

**Geometry fix during tuning**: first-draft beacon spacing (>2 blast radii = 4.6) still allowed double-kills, because the kill radius is BLAST_R + BEACON_R = 2.75 — two beacons 5.0 apart can both sit inside one blast. All ranges respaced to >2 kill radii apart (≥5.66), and the smoke gate now asserts the tighter rule. Solver then clears every range in exactly par with one beacon per shot.

**Replay bug caught by the bot gate**: Range 5's default power (55, odd) could never reach the solver's even power targets through ±2/±8 steps, so the public-input replay fired off-target. Default set to 56; smoke now asserts every default power is even.

**Gates**: smoke + bot (solver clears all 12 in exactly par via public `stepAim`/`fire`; random-aim 0/50 per range; spam-fire default + best-single-aim fail; no-input never clears), render check (12 cards, pars 2..13, `?range=12` loads 13 beacons/16 shells and fires), size sweep inspected by eye. Live tap-only FUN playtest on an early/mid/late spread recorded in the sprint milestone log.

## v0.1.0 — M1 core (2026-12-02, local build)

First build of Neon Barrage, game #23 in the sprint chain (first 3D game of the next loop). Built locally by the Neon Trace finale run; the GitHub repo, Pages deploy and live FUN playtest land at the first milestone run.

**The game**: 3D neon artillery. A mortar sits on voxel terrain. Step azimuth, elevation and power in discrete taps (fine 1°/2, coarse 4°/8), then FIRE. Shells fly under gravity + wind, explode on impact, destroy voxel blocks and target beacons within the blast radius. Destroy every beacon before shells run out. Score: 1000 clear + 500/beacon + 100/shell remaining + time bonus; best + S/A/B rank saved per range.

**What's in M1**:
- Pure deterministic sim (`physics.js`): fixed 1/120s ballistic substeps, gravity + per-range wind, voxel heightfield terrain (17×31 cells), blast-sphere voxel destruction, single documented beacon rule (blast sphere intersects beacon sphere; column drops don't kill).
- Stepped-grid solver (coarse-to-fine over azimuth/elevation/power) certifying par: Range 1 par 2, Range 2 par 3, Range 3 par 4; budgets par+3. Solver shots replayed through the public `stepAim`/`fire` inputs in the bot harness.
- 3 hand-crafted ranges (First Salvo / The Ridge / Crosswind) with distinct terrain, wind and accent.
- Live 3D menu with the solver brain firing range 1 behind it (attract mode), screen stack, HUD (range/beacons/shells/wind/aim/time/score), aim step buttons + keyboard, last-impact scar marker.
- Feedback bundles per event (sound/particles/shake/flash/pop/hit-stop), Web Audio synth SFX + generative music lifting with beacons destroyed, accessibility toggles, FPS guard.
- Tests: smoke (104 checks), bot anti-slop gates, headless render check, size-sweep screenshots.

**Design rules kept**: NO trajectory preview or predicted impact point of any kind (Orbit lesson) — the scar marks the player's own last impact only. Discrete taps only, never holds (Tide/Cycle lessons). Every denied input names its reason.

**Gates (local)**: smoke 104/104; solver clears all 3 ranges in exactly par (2/3/4); random-aim bot 0/50 per range; spam-fire (default aim and best single aim) fails every range; no-input never clears; render check PASS (menu over live demo, aim steps move barrel/readouts, fire explodes, autopilot clears range 1 in par, denied names reason, pause/resume, ?range=3 deep link, zero console errors); size sweep inspected by eye at 1280×720 / 2560×1080 / 1080×2340.

**Honest limits**: no human hand has played this yet. The FUN verdict rests on the solver + eye-checks until the first milestone live playtest. Watch in that playtest: whether fine/coarse step sizes feel right for walking fire onto a beacon, and whether the scar marker alone is enough feedback without any trajectory aid.
