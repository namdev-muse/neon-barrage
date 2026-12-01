# Neon Barrage — devlog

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
