// Iron Salvo v1.0.0 — headless browser render check.
// Serves the game dir over local HTTP, loads it in a headless browser,
// and asserts the M3 build by hook and by eye:
//   - the menu renders over a LIVE 3D demo (the solver brain fires
//     range 1 behind the menu), with no version/engine text
//     anywhere the player can see, one clear primary Play action,
//     and 12 range cards
//   - Play starts range 1 with the HUD; stepping the aim moves the
//     barrel + readouts; FIRE launches a shell that explodes on
//     screen (last-impact scar set, voxel destruction)
//   - named denied cues: stepping past the aim clamp and firing
//     with no shells name the reason (Tide lesson), never silence
//   - M3 feel: aim tick + barrel kick, muzzle flash on FIRE, shell
//     trail in flight, scar pulse after impact, shell-lost bundle
//     (pop + toast), HUD score pulse + music lift on beacon kill,
//     low-shell danger state + warning, budget-fail gameover bundle
//   - the autopilot (solver shots replayed through the public
//     stepAim/fire inputs) clears range 1 in the real browser; the
//     complete screen shows score + parts + rank; the best score
//     is saved; range 2 unlocks
//   - pause focuses Resume; Enter resumes
//   - ?range=3 jumps straight into range 3 (the playtest path);
//     ?range=12 loads the final range (13 beacons, 16 shells, strongest wind)
//   - feel state returns to rest; shake/flash/music toggles work;
//     the FPS guard steps the DPR cap down on a 2x-DPI page
//   - portrait layout fits with the HUD visible
//   - zero console errors and zero page errors
//
// State assertions wait with waitForFunction (polling), never fixed
// sleeps. Run: node tests/render-check.js (chromium headless shell;
// Three.js is fulfilled from a local curl cache via page.route so
// the check does not depend on CDN reachability from the browser —
// the shipped game still loads Three.js from the CDN, same setup
// as neon-magnet).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'neon-barrage-render-check');
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const THREE_CACHE = path.join(os.tmpdir(), 'neon-barrage-three-0.160.0.module.js');
const THREE_CACHE_FALLBACK = path.join(os.tmpdir(), 'neon-magnet-three-0.160.0.module.js');

async function fetchThreeModule() {
  for (const candidate of [THREE_CACHE, THREE_CACHE_FALLBACK]) {
    try {
      const st = fs.statSync(candidate);
      if (st.size > 100000) return candidate;
    } catch { /* not cached yet */ }
  }
  await new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-o', THREE_CACHE, THREE_URL], (err) => (err ? reject(err) : resolve()));
  });
  const st = fs.statSync(THREE_CACHE);
  if (st.size < 100000) throw new Error('downloaded Three.js module is unexpectedly small');
  return THREE_CACHE;
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
function findHeadlessShell() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const entry of fs.readdirSync(base)) {
      const candidate = path.join(base, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* cache dir missing */ }
  return null;
}
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    '../node_modules/playwright-core',
    '../../neon-magnet/node_modules/playwright-core',
    '../../neon-pinball/node_modules/playwright-core',
    '../../neon-tumble/node_modules/playwright-core',
    '../../neon-surge/node_modules/playwright-core',
    '../../neon-hexfall/node_modules/playwright-core',
  ];
  for (const c of candidates) {
    try { return require(fileURLToPath(new URL(c, import.meta.url))); } catch { /* try next */ }
  }
  throw new Error('playwright-core not found (looked in neon-barrage, neon-magnet, neon-pinball, neon-tumble, neon-surge and neon-hexfall node_modules)');
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(GAME_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(GAME_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { chromium } = loadPlaywright();
const errors = [];
const failures = [];
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failures.push(name); console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

let browser;
try {
  const cached = await fetchThreeModule();
  const executablePath = findHeadlessShell();
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  async function newPage(context, tag) {
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${tag} console: ${msg.text()}`); });
    page.on('pageerror', (err) => errors.push(`${tag} pageerror: ${String(err)}`));
    await page.route(THREE_URL, (route) => route.fulfill({ path: cached }));
    return page;
  }

  // --- menu ---------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page = await newPage(context, 'menu');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__barrage, null, { timeout: 30000 });
  check('hook version is 1.0.0', await page.evaluate(() => window.__barrage.version === '1.0.0'),
    await page.evaluate(() => window.__barrage.version));
  await page.waitForTimeout(1500);
  const menuText = await page.evaluate(() => document.body.innerText);
  check('menu shows the game title', /IRON\s*SALVO/i.test(menuText));
  check('menu carries no neon identity (M5 retheme)', !/NEON/i.test(menuText));
  check('menu has one clear primary Play action', await page.evaluate(() => {
    const b = document.getElementById('btn-play');
    return b && !b.classList.contains('hidden') && b.textContent.includes('Play');
  }));
  check('Play label names the selected range', await page.evaluate(() =>
    /Play — Range 1/.test(document.getElementById('btn-play').textContent) &&
    document.getElementById('menu-hint').textContent.includes('Next up: Range 1')),
    await page.evaluate(() => document.getElementById('btn-play').textContent + ' / ' + document.getElementById('menu-hint').textContent));
  check('no version text on the player-facing menu', !/v0\.\d+\.\d+|0\.\d+\.\d+/.test(menuText), menuText.slice(0, 200));
  check('no engine text on the player-facing menu', !/three\.js|canvas 2d|webgl/i.test(menuText));
  check('menu lists 12 ranges', await page.evaluate(() => window.__barrage.ranges().length === 12));
  check('range pars strictly increase 2..13', await page.evaluate(() => {
    const rs = window.__barrage.ranges();
    return rs.every((r, i) => r.parShells === i + 2 && r.beacons === i + 2);
  }));
  check('M4 modifiers escalate (shielded 0..4, moving 0..2, shells from R4/R7)', await page.evaluate(() => {
    const rs = window.__barrage.ranges();
    return rs.map((r) => r.shielded).join(',') === '0,0,0,0,0,0,1,2,2,3,3,4' &&
      rs.map((r) => r.moving).join(',') === '0,0,0,0,0,0,0,1,0,1,1,2' &&
      rs[3].shellsInventory.cluster > 0 && rs[6].shellsInventory.bunker > 0;
  }), await page.evaluate(() => JSON.stringify(window.__barrage.ranges().map((r) => [r.shielded, r.moving]))));
  const demo1 = await page.evaluate(() => window.__barrage.info());
  check('live demo exists behind the menu', demo1.phase === 'menu' && demo1.aim !== null, JSON.stringify(demo1));
  await page.waitForFunction((s) => window.__barrage.info().demoStep > s, demo1.demoStep, { timeout: 30000 }).catch(() => {});
  const demo2 = await page.evaluate(() => window.__barrage.info());
  check('live demo plays behind the menu (demo steps advance)', demo2.demoStep > demo1.demoStep,
    `step ${demo1.demoStep} -> ${demo2.demoStep}`);
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'menu-1280x720.png') });
  console.log('render-check: menu shot captured');

  // --- range select ---------------------------------------------------------
  await page.click('#btn-ranges');
  await page.waitForFunction(() => !document.getElementById('ranges').classList.contains('hidden'), null, { timeout: 5000 });
  check('range select shows 12 range cards', await page.evaluate(() => document.querySelectorAll('#range-grid .track-card').length === 12));
  check('range 1 unlocked, ranges 2-12 locked on a fresh save', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#range-grid .track-card')];
    return !cards[0].disabled && cards.slice(1).every((c) => c.disabled);
  }));
  check('locked cards show no rank badge', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#range-grid .track-card')];
    return cards.slice(1).every((c) => !c.querySelector('.tc-rank') && c.textContent.includes('Locked'));
  }));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'ranges-1280x720.png') });
  await page.click('#btn-ranges-back');
  await page.waitForFunction(() => window.__barrage.state.phase === 'menu', null, { timeout: 5000 });

  // --- play: step aim moves barrel/readouts, fire explodes --------------------
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__barrage.state.phase === 'playing', null, { timeout: 5000 });
  check('Play starts range 1', await page.evaluate(() => window.__barrage.state.rangeId === 1));
  check('HUD is visible while playing', await page.evaluate(() => !document.getElementById('hud').classList.contains('hidden')));
  check('aim controls are visible while playing', await page.evaluate(() => !document.getElementById('aim-controls').classList.contains('hidden')));
  check('aim readout is visible while playing', await page.evaluate(() => !document.getElementById('aim-readout').classList.contains('hidden')));
  check('M4 shell selector is visible with standard loaded', await page.evaluate(() =>
    document.getElementById('btn-shell-standard').classList.contains('loaded') &&
    window.__barrage.info().shellType === 'standard'));
  check('loading cluster on range 1 (none carried) is denied by name (M4)', await page.evaluate(() =>
    window.__barrage.selectShell('cluster') === 'noshelltype' &&
    window.__barrage.info().lastDenied === 'noshelltype' &&
    document.getElementById('hud-toast').textContent.includes('No shells of that type')),
    await page.evaluate(() => document.getElementById('hud-toast').textContent));
  check('cluster/bunker buttons are disabled with zero stock on range 1 (M4)', await page.evaluate(() =>
    document.getElementById('btn-shell-cluster').disabled && document.getElementById('btn-shell-bunker').disabled));
  const audio = await page.evaluate(() => window.__barrage.audio());
  check('music loop runs after Play (audio live, scheduler on)', audio.hasAudio && audio.musicOn && audio.musicPlaying, JSON.stringify(audio));
  const before = await page.evaluate(() => window.__barrage.info());
  check('range 1 starts with full shells and no beacons destroyed',
    before.shellsLeft === 5 && before.destroyed === 0, JSON.stringify(before));
  // Step azimuth twice (coarse) via the hook: readout + barrel must follow.
  await page.evaluate(() => { window.__barrage.stepAim('az', 1, true); window.__barrage.stepAim('az', 1, true); });
  const afterAim = await page.evaluate(() => window.__barrage.info());
  check('stepping aim changes the aim state', afterAim.aim.az === before.aim.az + 8,
    `${before.aim.az} -> ${afterAim.aim.az}`);
  check('aim readout follows the steps', await page.evaluate(() =>
    document.getElementById('aim-az').textContent.includes('AZ 8°')),
    await page.evaluate(() => document.getElementById('aim-az').textContent));
  check('barrel direction follows the aim (points right of downrange)',
    afterAim.barrelDir.x > 0.05 && afterAim.barrelDir.z > 0, JSON.stringify(afterAim.barrelDir));
  check('aim bundle fired (aim counter)', await page.evaluate(() => window.__barrage.feel().fxCounts.aim >= 2));
  // v0.4.1: the ▶ button must walk fire screen-RIGHT. The camera looks
  // down +z, so screen-right is -az: one fine ▶ tap decrements az by 1.
  const azBeforeBtn = await page.evaluate(() => window.__barrage.info().aim.az);
  await page.click('#btn-az-right');
  check('azimuth right button steps toward screen-right (-az) (v0.4.1)',
    await page.evaluate((a0) => window.__barrage.info().aim.az === a0 - 1, azBeforeBtn),
    `${azBeforeBtn} -> ${await page.evaluate(() => window.__barrage.info().aim.az)}`);
  const aimKick = await page.evaluate(() => {
    window.__barrage.stepAim('az', -1, true);
    return { tick: document.getElementById('aim-az').classList.contains('tick'), kick: window.__barrage.feel().barrelKick };
  });
  check('aim step ticks the stepped readout + kicks the barrel (M3)', aimKick.tick && aimKick.kick > 0,
    JSON.stringify(aimKick));
  // Denied cue: step azimuth past the clamp (60).
  await page.evaluate(() => { for (let i = 0; i < 20; i++) window.__barrage.stepAim('az', 1, true); });
  check('stepping past the clamp is denied by name (toast, never silence)', await page.evaluate(() =>
    window.__barrage.info().lastDenied === 'clamp' &&
    document.getElementById('hud-toast').textContent.includes('Aim limit')),
    await page.evaluate(() => window.__barrage.info().lastDenied + ' / ' + document.getElementById('hud-toast').textContent));
  check('denied bundle fired (denied counter)', await page.evaluate(() => window.__barrage.feel().fxCounts.denied >= 1));
  check('denied step shakes the aim readout (M3)', await page.evaluate(() =>
    document.getElementById('aim-readout').classList.contains('shake')));
  // Fire: shell flies, explodes, scar is set.
  await page.evaluate(() => window.__barrage.startRange(1));
  const muzzle = await page.evaluate(() => { window.__barrage.fire(); return window.__barrage.feel(); });
  check('FIRE pops the muzzle flash + barrel recoil (M3)', muzzle.muzzleFlashT > 0 && muzzle.barrelKick > 0.5,
    JSON.stringify({ flash: muzzle.muzzleFlashT, kick: muzzle.barrelKick }));
  await page.waitForFunction(() => window.__barrage.info().shellFlying === true, null, { timeout: 10000 }).catch(() => {});
  check('FIRE launches a shell', await page.evaluate(() => window.__barrage.info().shellFlying === true));
  await page.waitForFunction(() => window.__barrage.feel().trailVisible === true, null, { timeout: 10000 }).catch(() => {});
  check('shell trail is visible in flight (M3)', await page.evaluate(() => window.__barrage.feel().trailVisible === true));
  check('fire bundle fired (fire counter)', await page.evaluate(() => window.__barrage.feel().fxCounts.fire >= 1));
  check('fire while flying is denied by name', await page.evaluate(() =>
    window.__barrage.fire() === 'flying' && window.__barrage.info().lastDenied === 'flying'));
  await page.waitForFunction(() => window.__barrage.info().shellFlying === false && window.__barrage.info().lastImpact !== null, null, { timeout: 180000 }).catch(() => {});
  const afterShot = await page.evaluate(() => window.__barrage.info());
  check('shell explodes on impact (scar marker set)', afterShot.lastImpact !== null, JSON.stringify(afterShot));
  check('explosion bundle fired (explosion counter)', await page.evaluate(() => window.__barrage.feel().fxCounts.explosion >= 1));
  check('explosion particles are alive after impact', await page.evaluate(() => window.__barrage.feel().particlesAlive > 0),
    await page.evaluate(() => String(window.__barrage.feel().particlesAlive)));
  check('shell pips follow (4 unspent after one shot)', await page.evaluate(() =>
    document.querySelectorAll('#hud-shells-pips .ball-pip:not(.spent)').length === 4));
  check('scar ring is visible and pulsing after impact (M3)', await page.evaluate(() => {
    const f = window.__barrage.feel();
    return f.scarVisible && f.scarScale > 0.8;
  }), await page.evaluate(() => JSON.stringify(window.__barrage.feel())));
  // Shell-lost bundle: a max-power sideways shot leaves the world.
  await page.evaluate(() => window.__barrage.startRange(1));
  await page.evaluate(() => {
    const b = window.__barrage;
    let g = 0;
    while (b.info().aim.az < 60 && g++ < 40) b.stepAim('az', 1, true);
    g = 0;
    while (b.info().aim.power < 100 && g++ < 40) b.stepAim('power', 1, b.info().aim.power <= 92);
    b.fire();
  });
  await page.waitForFunction(() => window.__barrage.feel().fxCounts.lost >= 1, null, { timeout: 60000 }).catch(() => {});
  check('out-of-bounds shell fires the lost bundle (M3)', await page.evaluate(() => window.__barrage.feel().fxCounts.lost >= 1));
  check('lost shell is named (toast + SHELL LOST pop, never silence)', await page.evaluate(() =>
    document.getElementById('hud-toast').textContent.includes('Shell lost') &&
    [...document.querySelectorAll('.pop')].some((p) => p.textContent.includes('SHELL LOST'))),
    await page.evaluate(() => document.getElementById('hud-toast').textContent));
  check('lost shell spends the shell, play continues', await page.evaluate(() => {
    const i = window.__barrage.info();
    return i.shellsLeft === 4 && window.__barrage.state.phase === 'playing';
  }));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'gameplay-1280x720.png') });
  console.log('render-check: gameplay shot captured');
  // Autopilot clear from a fresh range 1.
  await page.evaluate(() => window.__barrage.startRange(1));
  await page.evaluate(() => window.__barrage.autopilot(true));
  await page.waitForFunction(() => window.__barrage.info().destroyed >= 1, null, { timeout: 120000 }).catch(() => {});
  check('HUD score banks +500 and pulses on beacon kill (M3)', await page.evaluate(() =>
    document.getElementById('hud-score').textContent.includes('Score 500') &&
    document.getElementById('hud-score').classList.contains('pulse')),
    await page.evaluate(() => document.getElementById('hud-score').textContent));
  check('music lift rises with beacons destroyed (M3)', await page.evaluate(() => window.__barrage.audio().lift >= 1),
    await page.evaluate(() => JSON.stringify(window.__barrage.audio())));
  await page.waitForFunction(() => window.__barrage.state.phase === 'complete', null, { timeout: 240000 });
  check('music lift reaches 2 after both beacons fall (M3)', await page.evaluate(() => window.__barrage.audio().lift === 2),
    await page.evaluate(() => JSON.stringify(window.__barrage.audio())));
  const final = await page.evaluate(() => window.__barrage.state.sim);
  check('autopilot (solver shots via public inputs) clears range 1 in the real browser',
    final.phase === 'won' && final.range.id === 1, JSON.stringify({ phase: final.phase, score: final.score }));
  check('autopilot used exactly par shells', final.shellsUsed === 2, `used=${final.shellsUsed}`);
  check('complete screen shows the score', await page.evaluate(() => /Score \d/.test(document.getElementById('complete-score').textContent)));
  check('complete screen names the score parts', await page.evaluate(() =>
    /Flares \d+ \+ Clear \d+ \+ Shells \d+ \+ Time \d+ = \d+/.test(document.getElementById('complete-parts').textContent)),
    await page.evaluate(() => document.getElementById('complete-parts').textContent));
  check('complete screen shows the clear rank badge', await page.evaluate(() =>
    /^RANK [SAB]$/.test(document.getElementById('complete-rank').textContent.trim())));
  check('clear bundle fired (clear counter)', await page.evaluate(() => window.__barrage.feel().fxCounts.clear >= 1));
  check('beacon bundle fired (beacon counter)', await page.evaluate(() => window.__barrage.feel().fxCounts.beacon >= 2));
  check('best score is saved after the clear', await page.evaluate(() => {
    const s = window.__barrage.save;
    return s.best && s.best[1] && s.best[1].score > 0;
  }));
  check('clearing range 1 unlocks range 2', await page.evaluate(() => window.__barrage.save.unlocked >= 2));
  check('rank is saved per range (best.rank set)', await page.evaluate(() =>
    ['S', 'A', 'B'].includes(window.__barrage.save.best[1].rank)));
  check('clear banks salvage and the complete screen names it (M4)', await page.evaluate(() =>
    window.__barrage.save.salvage > 0 &&
    /\+(\d+) salvage/.test(document.getElementById('complete-salvage').textContent)),
    await page.evaluate(() => document.getElementById('complete-salvage').textContent + ' / save=' + window.__barrage.save.salvage));
  await page.evaluate(() => window.__barrage.autopilot(false));
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.__barrage.state.phase === 'playing', null, { timeout: 30000 });
  check('R restarts the range from the complete screen', true);
  // Low-shell danger + budget fail (M3): squeeze the budget to 2,
  // waste both shells straight up, and the range must fail by name.
  await page.evaluate(() => { window.__barrage.state.sim.shellsLeft = 2; });
  await page.waitForFunction(() => document.getElementById('hud-shells').classList.contains('danger'), null, { timeout: 10000 }).catch(() => {});
  check('low shells flip the HUD to the danger state (M3)', await page.evaluate(() =>
    document.getElementById('hud-shells').classList.contains('danger') && window.__barrage.feel().lowShells === true));
  check('low shells are named (warning toast, never silence)', await page.evaluate(() =>
    document.getElementById('hud-toast').textContent.includes('2 shells left')),
    await page.evaluate(() => document.getElementById('hud-toast').textContent));
  await page.evaluate(() => {
    const b = window.__barrage;
    let g = 0;
    while (b.info().aim.el < 80 && g++ < 40) b.stepAim('el', 1, b.info().aim.el <= 76);
    g = 0;
    while (b.info().aim.power > 10 && g++ < 40) b.stepAim('power', -1, b.info().aim.power >= 18);
  });
  for (let shot = 0; shot < 2; shot++) {
    await page.evaluate(() => window.__barrage.fire());
    await page.waitForFunction(() => window.__barrage.info().shellFlying === false, null, { timeout: 240000 }).catch(() => {});
  }
  await page.waitForFunction(() => window.__barrage.state.phase === 'gameover', null, { timeout: 300000 }).catch(() => {});
  check('budget fail fires the gameover bundle (M3)', await page.evaluate(() =>
    window.__barrage.state.phase === 'gameover' && window.__barrage.feel().fxCounts.gameover >= 1));
  check('budget fail shows the gameover screen naming the shells', await page.evaluate(() =>
    !document.getElementById('gameover').classList.contains('hidden') &&
    document.getElementById('gameover-detail').textContent.includes('Out of shells')),
    await page.evaluate(() => document.getElementById('gameover-detail').textContent));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'gameover-1280x720.png') });
  console.log('render-check: gameover (fail-state) shot captured');
  await page.evaluate(() => window.__barrage.quitToMenu());
  await page.waitForFunction(() => window.__barrage.state.phase === 'menu', null, { timeout: 30000 });
  await page.waitForFunction(() => {
    const f = window.__barrage.feel();
    return f.trauma === 0 && f.flashT === 0;
  }, null, { timeout: 30000 }).catch(() => {});
  const feelRest = await page.evaluate(() => window.__barrage.feel());
  check('feel state returns to rest (trauma 0, timeScale 1, flash 0)',
    feelRest.trauma === 0 && feelRest.timeScale === 1 && feelRest.flashT === 0,
    JSON.stringify(feelRest));
  check('range card shows the saved rank badge', await page.evaluate(() => {
    const card = document.querySelector('#range-select .track-card');
    const badge = card && card.querySelector('.tc-rank');
    return badge && /^RANK [SAB]$/.test(badge.textContent.trim()) && /rank-[SAB]/.test(badge.className);
  }));
  await context.close();

  // --- pause + ?range=3 playtest path -----------------------------------------
  const context2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page2 = await newPage(context2, 'pause');
  await page2.goto(`http://127.0.0.1:${port}/?range=3`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page2.waitForFunction(() => window.__barrage, null, { timeout: 30000 });
  await page2.waitForFunction(() => window.__barrage.state.phase === 'playing', null, { timeout: 5000 });
  check('?range=3 jumps straight into range 3', await page2.evaluate(() => window.__barrage.state.rangeId === 3));
  check('range 3 HUD names the crosswind', await page2.evaluate(() =>
    document.getElementById('hud-wind').textContent.includes('strong')),
    await page2.evaluate(() => document.getElementById('hud-wind').textContent));
  check('range 3 has 4 beacons', await page2.evaluate(() => window.__barrage.info().total === 4));
  await page2.evaluate(() => window.__barrage.pause());
  await page2.waitForFunction(() => window.__barrage.state.phase === 'paused', null, { timeout: 5000 });
  check('pause shows the pause screen with Resume focused', await page2.evaluate(() => document.activeElement && document.activeElement.id === 'btn-resume'));
  await page2.keyboard.press('Enter');
  await page2.waitForFunction(() => window.__barrage.state.phase === 'playing', null, { timeout: 5000 });
  check('Enter resumes the run', true);
  // HUD resets on restart (no stale max — Tide lesson).
  await page2.evaluate(() => window.__barrage.startRange(3));
  check('HUD resets on restart (beacons 0, full shells)',
    await page2.evaluate(() =>
      document.getElementById('hud-beacons').textContent.includes('Flares 0/4') &&
      document.querySelectorAll('#hud-shells-pips .ball-pip:not(.spent)').length === 7 &&
      [...document.querySelectorAll('#hud-shells-pips .ball-pip')].every((p) => p.getBoundingClientRect().width > 0)),
    await page2.evaluate(() => document.getElementById('hud-beacons').textContent));
  await page2.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'range3-1280x720.png') });
  console.log('render-check: range 3 shot captured');
  await context2.close();

  // --- ?range=12 final-range path --------------------------------------------------
  const context12 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page12 = await newPage(context12, 'range12');
  await page12.goto(`http://127.0.0.1:${port}/?range=12`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page12.waitForFunction(() => window.__barrage, null, { timeout: 30000 });
  await page12.waitForFunction(() => window.__barrage.state.phase === 'playing', null, { timeout: 5000 });
  check('?range=12 jumps straight into range 12', await page12.evaluate(() => window.__barrage.state.rangeId === 12));
  check('range 12 has 13 beacons and 16 shells', await page12.evaluate(() => {
    const i = window.__barrage.info();
    return i.total === 13 && i.shellsLeft === 16;
  }), await page12.evaluate(() => JSON.stringify(window.__barrage.info())));
  check('range 12 HUD names the strongest wind', await page12.evaluate(() =>
    document.getElementById('hud-wind').textContent.includes('strong')),
    await page12.evaluate(() => document.getElementById('hud-wind').textContent));
  check('range 12 shell pips render all 16 shells', await page12.evaluate(() =>
    document.querySelectorAll('#hud-shells-pips .ball-pip:not(.spent)').length === 16));
  await page12.evaluate(() => window.__barrage.fire());
  await page12.waitForFunction(() => window.__barrage.info().shellFlying === false && window.__barrage.info().lastImpact !== null, null, { timeout: 180000 }).catch(() => {});
  check('range 12 FIRE explodes on impact (scar marker set)', await page12.evaluate(() => window.__barrage.info().lastImpact !== null));
  await page12.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'range12-1280x720.png') });
  console.log('render-check: range 12 shot captured');
  await context12.close();

  // --- M4: shell types in play + shielded visual + Armory --------------------------
  const contextM4 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageM4 = await newPage(contextM4, 'm4');
  await pageM4.goto(`http://127.0.0.1:${port}/?range=4`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageM4.waitForFunction(() => window.__barrage && window.__barrage.state.phase === 'playing', null, { timeout: 30000 });
  check('range 4 carries cluster shells (M4)', await pageM4.evaluate(() => window.__barrage.info().inventory.cluster === 2),
    await pageM4.evaluate(() => JSON.stringify(window.__barrage.info().inventory)));
  check('cluster loads via the public input (M4)', await pageM4.evaluate(() =>
    window.__barrage.selectShell('cluster') === 'ok' && window.__barrage.info().shellType === 'cluster' &&
    document.getElementById('btn-shell-cluster').classList.contains('loaded')));
  check('shell bundle fired on load (M4)', await pageM4.evaluate(() => window.__barrage.feel().fxCounts.shell >= 1));
  await pageM4.evaluate(() => window.__barrage.fire());
  await pageM4.waitForFunction(() => window.__barrage.info().shellFlying === false && window.__barrage.info().lastImpact !== null, null, { timeout: 180000 }).catch(() => {});
  check('cluster fire spends cluster stock (M4)', await pageM4.evaluate(() => window.__barrage.info().inventory.cluster === 1),
    await pageM4.evaluate(() => JSON.stringify(window.__barrage.info().inventory)));
  await pageM4.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'range4-cluster-1280x720.png') });
  console.log('render-check: range 4 cluster shot captured');
  await pageM4.evaluate(() => window.__barrage.startRange(7));
  await pageM4.waitForFunction(() => window.__barrage.state.rangeId === 7, null, { timeout: 5000 });
  check('range 7 shows the shielded beacon armor (M4)', await pageM4.evaluate(() =>
    window.__barrage.feel().shieldedVisible === 1 && window.__barrage.info().shieldedAlive === 1),
    await pageM4.evaluate(() => JSON.stringify(window.__barrage.feel())));
  check('range 7 carries exactly 1 bunker shell (M4)', await pageM4.evaluate(() => window.__barrage.info().inventory.bunker === 1));
  await pageM4.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'range7-shielded-1280x720.png') });
  console.log('render-check: range 7 shielded shot captured');
  // Armory: seed salvage, buy Rack twice, third buy is maxed.
  await pageM4.evaluate(() => { window.__barrage.save.salvage = 500; window.__barrage.openArmory(); });
  await pageM4.waitForFunction(() => !document.getElementById('armory').classList.contains('hidden'), null, { timeout: 5000 });
  check('Armory shows the salvage balance (M4)', await pageM4.evaluate(() =>
    document.getElementById('armory-salvage').textContent.includes('500')));
  check('Armory lists all three upgrade tracks (M4)', await pageM4.evaluate(() =>
    document.querySelectorAll('#armory-tracks .armory-track').length === 3));
  check('buying Rack I spends 60 salvage (M4)', await pageM4.evaluate(() =>
    window.__barrage.buyUpgrade('rack') === 'bought' && window.__barrage.save.salvage === 440 &&
    window.__barrage.save.upgrades.rack === 1));
  check('upgrade bundle fired on purchase (M4)', await pageM4.evaluate(() => window.__barrage.feel().fxCounts.upgrade >= 1));
  check('buying Rack II spends 120 more (M4)', await pageM4.evaluate(() =>
    window.__barrage.buyUpgrade('rack') === 'bought' && window.__barrage.save.salvage === 320 &&
    window.__barrage.save.upgrades.rack === 2));
  check('buying past max is denied by name (M4)', await pageM4.evaluate(() => window.__barrage.buyUpgrade('rack') === 'maxed'));
  await pageM4.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'armory-1280x720.png') });
  console.log('render-check: armory shot captured');
  check('Rack II raises bunker stock on range 12 to 4 (M4)', await pageM4.evaluate(() => {
    window.__barrage.startRange(12);
    return window.__barrage.info().inventory.bunker === 4 && window.__barrage.info().shieldedAlive === 4;
  }), await pageM4.evaluate(() => JSON.stringify(window.__barrage.info().inventory)));
  await contextM4.close();

  // --- toggles + FPS guard -------------------------------------------------------
  const contextG = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageG = await newPage(contextG, 'fps-guard');
  await pageG.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageG.waitForFunction(() => window.__barrage, null, { timeout: 30000 });
  await pageG.evaluate(() => window.__barrage.setFlash(false));
  check('flash toggle turns flashing off (persisted)', await pageG.evaluate(() => window.__barrage.feel().flashEnabled === false && window.__barrage.save.settings.flash === false));
  check('reduce-flashing stills CSS pulses via body class', await pageG.evaluate(() => document.body.classList.contains('reduce-flashing')));
  await pageG.evaluate(() => window.__barrage.setFlash(true));
  await pageG.evaluate(() => window.__barrage.setMusic(false));
  check('music toggle stops the loop', await pageG.evaluate(() => window.__barrage.audio().musicPlaying === false));
  await pageG.evaluate(() => window.__barrage.setMusic(true));
  await pageG.evaluate(() => window.__barrage.setShake(0));
  check('shake slider at 0 gates the shake (amplitude 0)', await pageG.evaluate(() => {
    const f = window.__barrage.feel();
    return f.shakeSetting === 0 && f.shakeAmp === 0;
  }));
  await pageG.evaluate(() => window.__barrage.setShake(1));
  await pageG.evaluate(() => window.__barrage.setTextSize('large'));
  check('large text applies the text-large body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('text-large') && window.__barrage.save.settings.textSize === 'large'));
  await pageG.evaluate(() => window.__barrage.setContrast(true));
  check('high contrast applies the high-contrast body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('high-contrast') && window.__barrage.save.settings.contrast === true));
  await pageG.evaluate(() => { window.__barrage.setTextSize('normal'); window.__barrage.setContrast(false); });
  await pageG.waitForFunction(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent), null, { timeout: 30000 }).catch(() => {});
  check('perf readout names fps and render scale',
    await pageG.evaluate(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent)),
    await pageG.evaluate(() => document.getElementById('perf-line').textContent));
  const backingBefore = await pageG.evaluate(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.dispatchEvent(new Event('resize'));
    return document.querySelector('#game-container canvas').width;
  });
  const capBefore = await pageG.evaluate(() => window.__barrage.dprCap);
  check('high-DPI backing store matches the current DPR cap', backingBefore === Math.round(1280 * capBefore), `canvas width=${backingBefore} cap=${capBefore}`);
  await pageG.evaluate(() => { window.__barrage.triggerFpsGuard(); window.__barrage.triggerFpsGuard(); });
  check('FPS guard drops the DPR cap to 1', await pageG.evaluate(() => window.__barrage.dprCap === 1));
  const backingAfter = await pageG.evaluate(() => document.querySelector('#game-container canvas').width);
  check('canvas backing store shrinks to 1x after the guard', backingAfter === 1280, `canvas width=${backingAfter}`);
  check('fps hook names the active FPS guard', await pageG.evaluate(() => window.__barrage.fps().guardActive === true));
  await contextG.close();

  // --- portrait framing ------------------------------------------------------------
  const contextP = await browser.newContext({ viewport: { width: 540, height: 1170 }, timezoneId: 'Asia/Bangkok' });
  const pageP = await newPage(contextP, 'portrait');
  await pageP.goto(`http://127.0.0.1:${port}/?range=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageP.waitForFunction(() => window.__barrage && window.__barrage.state.phase === 'playing', null, { timeout: 30000 });
  check('portrait HUD is visible (no clipped HUD)',
    await pageP.evaluate(() => {
      const hud = document.getElementById('hud');
      const r = hud.getBoundingClientRect();
      return !hud.classList.contains('hidden') && r.width > 0 && r.top >= 0;
    }));
  const portraitSpan = await pageP.evaluate(() => window.__barrage.info().rangeSpanFrac);
  check('portrait range fills the width (span frac 0.7-1.02)',
    portraitSpan > 0.7 && portraitSpan < 1.02, `frac=${portraitSpan}`);
  await pageP.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'portrait-gameplay.png') });
  console.log('render-check: portrait shot captured');
  await contextP.close();

  if (errors.length > 0) {
    console.error('render-check: console/page errors:');
    for (const e of errors) console.error('  ' + e);
    failures.push(`${errors.length} console/page error(s)`);
  }
} catch (err) {
  console.error('render-check: FAIL —', err.message);
  failures.push(err.message);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

if (failures.length > 0) { console.error(`render-check: ${failures.length} failure(s)`); process.exit(1); }
console.log(`render-check: PASS — shots in ${SHOTS_DIR} — INSPECT BY EYE (menu, ranges, gameplay, range 3, range 12, portrait)`);
