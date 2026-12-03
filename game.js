// Iron Salvo v0.5.0 — Three.js presentation layer (M5 retheme:
// sun-bleached desert canyon artillery range; sim unchanged).
// Pure sim lives in physics.js (no DOM, no Three.js). This file owns
// rendering, input, audio, game feel and the screen stack.
//
// STEPPED AIMING: every aim change is a discrete tap (button or
// key), never a hold, so tap-only playtest tooling can genuinely
// play it. NO trajectory preview or predicted impact point of any
// kind — the shell trail shows where the shell IS, and the scar
// ring marks where the player's own last shell landed. Feedback,
// never prediction.
import * as THREE from 'three';
import {
  VERSION, RANGES, rangeById, createSim, startRange, solveRange,
  stepAim, selectShell, fire, step, beaconsDestroyed, allDestroyed, liveScore,
  rankFor, recordBest, isRangeUnlocked,
  defaultSave, parseSave, serializeSave,
  SHELL_TYPES, SHELL_NAMES, UPGRADE_TRACKS, UPGRADE_COSTS, UPGRADE_NAMES,
  buyUpgrade, salvageForRun, normalizeUpgrades, shellInventoryFor,
  FEEDBACK, clamp, mulberry32, SCORE,
  GRID_X_MIN, GRID_X_MAX, GRID_Z_MIN, GRID_Z_MAX,
  heightAt, beaconCentre, beaconCentreAt, mortarPos, aimDirection,
} from './physics.js';

const SAVE_KEY = 'neon-barrage-save-v1';
const $ = (id) => document.getElementById(id);

let save;
try {
  save = parseSave(localStorage.getItem(SAVE_KEY) || '');
} catch {
  save = defaultSave();
}
function persistSave() {
  try { localStorage.setItem(SAVE_KEY, serializeSave(save)); } catch { /* private mode */ }
}
const settings = save.settings;

const params = new URLSearchParams(location.search);
const urlRange = Number(params.get('range') || 0);
const urlUnlock = params.get('unlock') === '1';
const urlSeed = Number(params.get('seed') || 0);

// ------------------------------------------------------------------ state
const state = {
  phase: 'menu', // 'menu' | 'playing' | 'paused' | 'complete' | 'gameover'
  screenStack: ['menu'],
  rangeId: 1,
  sim: null,
  demoSim: null,
  demoStep: 0,
  timeScale: 1,
  hitStopUntil: 0,
  trauma: 0,
  flashT: 0,
  lastDenied: null,
  autopilot: false,
  readyTimer: 0,
  selectedRange: 1,
  seedCounter: 1,
};
const fxCounts = { aim: 0, fire: 0, explosion: 0, beacon: 0, lost: 0, clear: 0, gameover: 0, denied: 0, shell: 0, upgrade: 0 };

function currentRange() {
  const sim = activeSim();
  return sim ? sim.range : rangeById(1);
}
function activeSim() {
  return state.phase === 'menu' ? state.demoSim : state.sim;
}
function nextSeed() {
  state.seedCounter += 1;
  return (urlSeed > 0 ? urlSeed : 1000 + state.seedCounter * 37) >>> 0;
}

// ------------------------------------------------------------------ audio
let audioCtx = null;
let masterGain = null;
let musicOn = settings.music !== false;
let musicPlaying = false;
let musicTimer = null;
let nextNoteTime = 0;
let musicStep = 0;

function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = (settings.volume ?? 60) / 100 * 0.9;
    masterGain.connect(audioCtx.destination);
  } catch { audioCtx = null; }
}
function tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null, delay = 0) {
  if (!audioCtx || settings.sfx === false || settings.muted) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g); g.connect(masterGain);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
function noiseBurst(dur, gain = 0.25, delay = 0) {
  if (!audioCtx || settings.sfx === false || settings.muted) return;
  const t0 = audioCtx.currentTime + delay;
  const len = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
  const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audioCtx.createBufferSource();
  src.buffer = buffer;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 900;
  src.connect(filter); filter.connect(g); g.connect(masterGain);
  src.start(t0);
}
function playSfx(name) {
  if (!audioCtx) return;
  switch (name) {
    case 'aim': tone(1150, 0.03, 'square', 0.05); tone(340, 0.04, 'square', 0.04); break; // ratchet click
    case 'fire': noiseBurst(0.35, 0.35); tone(92, 0.38, 'sine', 0.38, 36); break; // deep mortar thump
    case 'explosion': noiseBurst(0.7, 0.4); tone(72, 0.65, 'sine', 0.36, 28); break; // canyon rumble
    case 'beacon': noiseBurst(0.16, 0.26); tone(480, 0.14, 'triangle', 0.16, 920); noiseBurst(0.32, 0.09, 0.05); break; // flare pop + crackle
    case 'lost': tone(220, 0.25, 'sine', 0.1, 110); break;
    case 'denied': tone(140, 0.14, 'square', 0.12, 90); break;
    case 'ui': tone(520, 0.07, 'square', 0.08, 700); break;
    case 'clear': [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.18, null, i * 0.09)); break;
    case 'gameover': [392, 311, 233, 155].forEach((f, i) => tone(f, 0.26, 'triangle', 0.16, null, i * 0.12)); break;
    default: break;
  }
}
const SCALE = [0, 3, 5, 7, 10, 12, 15];
function musicLift() {
  const sim = activeSim();
  if (!sim) return 0;
  return Math.min(4, beaconsDestroyed(sim));
}
function scheduleMusic() {
  if (!audioCtx || !musicPlaying) return;
  const lift = musicLift();
  while (nextNoteTime < audioCtx.currentTime + 0.25) {
    const beat = 60 / 96; // slow desert march
    const stepIdx = musicStep % 16;
    const root = 110; // A2
    if (stepIdx % 4 === 0) {
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = lift >= 2 && stepIdx === 8 ? root * 2 : root;
      g.gain.setValueAtTime(0.10, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 1.8);
      osc.connect(g); g.connect(masterGain);
      osc.start(t0); osc.stop(t0 + beat * 1.9);
    }
    if (stepIdx === 0) {
      const padNotes = lift >= 1 ? [0, 3, 7, 10] : [0, 3, 7];
      for (const semis of padNotes) {
        const t0 = nextNoteTime;
        const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = root * 2 * Math.pow(2, semis / 12);
        g.gain.setValueAtTime(0.035, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 8);
        osc.connect(g); g.connect(masterGain);
        osc.start(t0); osc.stop(t0 + beat * 8.1);
      }
    }
    const density = stepIdx % Math.max(1, 5 - lift) === 0;
    if (density && stepIdx % 2 === 0) {
      const semis = SCALE[(musicStep * 3 + lift) % SCALE.length] + (lift >= 3 ? 12 : 0);
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = root * 4 * Math.pow(2, semis / 12);
      g.gain.setValueAtTime(0.05, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 0.9);
      osc.connect(g); g.connect(masterGain);
      osc.start(t0); osc.stop(t0 + beat);
    }
    nextNoteTime += beat / 2;
    musicStep += 1;
  }
}
function startMusic() {
  ensureAudio();
  if (!audioCtx || !musicOn || musicPlaying) return;
  musicPlaying = true;
  nextNoteTime = audioCtx.currentTime + 0.05;
  musicTimer = setInterval(scheduleMusic, 80);
}
function stopMusic() {
  musicPlaying = false;
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}
function audioInfo() {
  return {
    hasAudio: !!audioCtx,
    musicOn,
    musicPlaying,
    lift: musicLift(),
    muted: !!settings.muted,
  };
}

// ------------------------------------------------------------------ three setup
let renderer = null;
let scene = null;
let camera = null;
let rangeGroup = null;
let voxelMesh = null;
let voxelIndex = new Map(); // "gx,gz,level" -> instance id
let voxelTotal = 0;
let mortarGroup = null;
let barrelPivot = null;
let beaconVisuals = [];
let shellMesh = null;
let shellTrail = null;
let scarMesh = null;
let scarBeam = null;
let muzzleFlashMesh = null;
let muzzleLight = null;
let shockMesh = null;
// M3 feel timers (seconds remaining / age), decayed with real dt in the loop.
let muzzleFlashT = 0;
const MUZZLE_T = 0.12; // M5: 120ms flash (90ms was unfreezable in stills)
let shockT = 0;
let scarAge = 99;
let recoilT = 0;
let lastImpactSeen = null;
let dprCap = 2;
let particleScale = 1;
let sunLight = null;
let shadowLevel = 2; // 2 = 1024 map, 1 = 512 map, 0 = shadows off (FPS guard)
const cameraTarget = new THREE.Vector3(0, 0, 14);
const cameraPos = new THREE.Vector3(0, 15, -11);
const camOffset = new THREE.Vector3();
let webglOk = true;

function initThree() {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    webglOk = false;
    $('webgl-error').classList.remove('hidden');
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  // PEAK render (M5): ACES filmic tone mapping + soft shadows.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $('game-container').appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (state.phase === 'playing') pauseGame();
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => { onResize(); });

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe8b978);
  // Heat-haze fog: depth cue only, never the style.
  scene.fog = new THREE.Fog(0xdcb287, 55, 130);
  camera = new THREE.PerspectiveCamera(50, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 160);
  camera.position.copy(cameraPos);
  camera.lookAt(cameraTarget);

  // Late-afternoon sun: warm shadow-casting key + sky/bounce fill
  // + a low rim from downrange. Environment light via PMREM from a
  // tiny warm sky scene (no addon dependency).
  const hemi = new THREE.HemisphereLight(0xffe3b3, 0x6b4a2f, 0.55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd9a0, 2.3);
  sunLight = sun;
  sun.position.set(-18, 17, -6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -24; sun.shadow.camera.right = 24;
  sun.shadow.camera.top = 30; sun.shadow.camera.bottom = -12;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 80;
  sun.shadow.bias = -0.0006;
  sun.target.position.set(0, 0, 15);
  scene.add(sun); scene.add(sun.target);
  const rim = new THREE.DirectionalLight(0xffb37a, 0.55);
  rim.position.set(10, 7, 34);
  scene.add(rim);
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0xd9b48a);
    const envSun = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffe6b8 }));
    envSun.position.set(-6, 9, -3);
    envScene.add(envSun);
    scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();
  } catch { /* environment light is an enhancement, never a blocker */ }

  // Dusk-gradient sky dome (canvas texture, BackSide).
  const skyTex = cachedTex('sky', makeSkyTexture);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(110, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false }),
  );
  sky.position.set(0, 0, 15);
  scene.add(sky);

  // Layered canyon mesas (fg/mg/bg) + scattered rocks: the range
  // sits in a canyon, never on a void. Strata-textured, unlit by
  // gameplay (no shadow casting; they are backdrop).
  const mesaTex = cachedTex('strata', makeStrataTexture).clone();
  mesaTex.repeat.set(2, 0.6);
  mesaTex.needsUpdate = true;
  const mesaMat = new THREE.MeshStandardMaterial({ map: mesaTex, color: 0xd6b98f, roughness: 0.95, metalness: 0, envMapIntensity: 0.2 });
  const mesaMatFar = new THREE.MeshStandardMaterial({ map: mesaTex, color: 0xe2c9a4, roughness: 1, metalness: 0, envMapIntensity: 0.15 });
  const mesas = [
    // [x, z, w, h, d, far]
    [-26, 62, 34, 17, 12, 1], [4, 70, 44, 21, 14, 1], [34, 60, 30, 15, 12, 1],
    [-30, 40, 20, 11, 10, 0], [30, 42, 22, 12, 10, 0], [-34, 18, 16, 8, 12, 0], [34, 16, 16, 9, 12, 0],
    [-22, 52, 16, 13, 9, 1], [22, 54, 18, 14, 9, 1],
  ];
  for (const [mx, mz, mw, mh, md, far] of mesas) {
    const mesa = new THREE.Mesh(new THREE.BoxGeometry(mw, mh, md), far ? mesaMatFar : mesaMat);
    mesa.position.set(mx, mh / 2 - 0.5, mz);
    scene.add(mesa);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(mw * 0.72, mh * 0.32, md * 0.8), far ? mesaMatFar : mesaMat);
    cap.position.set(mx + mw * 0.06, mh - 0.5 + mh * 0.14, mz);
    scene.add(cap);
  }
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x9c6a44, roughness: 0.95, envMapIntensity: 0.2 });
  const rockRand = mulberry32(20261203);
  for (let i = 0; i < 16; i++) {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.35 + rockRand() * 0.8, 0), rockMat);
    const side = rockRand() < 0.5 ? -1 : 1;
    rock.position.set(side * (11.5 + rockRand() * 6), 0.15, rockRand() * 34 - 2);
    rock.rotation.set(rockRand() * 3, rockRand() * 3, rockRand() * 3);
    rock.castShadow = true; rock.receiveShadow = true;
    scene.add(rock);
  }

  // Ambient dust motes drifting through the light (updated in loop).
  initDust();

  rangeGroup = new THREE.Group();
  scene.add(rangeGroup);

  initParticles();
  window.addEventListener('resize', onResize);
  onResize();
}

function onResize() {
  if (!renderer || !camera) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.updateProjectionMatrix();
  frameCamera(currentRange());
}

// Frame the whole range: camera behind/above the mortar looking
// downrange. Landscape fits by depth, portrait steeper + wider.
function frameCamera(range) {
  if (!camera) return;
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const tanHalfV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const portrait = aspect < 1;
  const needD = 17 / tanHalfV; // half-depth 15 + margin
  const needW = (portrait ? 9.4 : 9.0) / (tanHalfV * Math.max(0.3, aspect));
  // M3 framing fix (M2 nit): tall ranges (pillars/ridge, height >= 5)
  // pushed beacon tops off the top edge — pull back and aim higher.
  const maxH = range ? Math.max(...range.heights.flat()) : 1;
  const tall = maxH >= 5;
  const dist = Math.max(needD, needW) * 0.93 * (tall ? 1.07 : 1);
  const targetY = tall ? 1.1 : 0;
  if (portrait) {
    cameraPos.set(0, dist * 0.85 + targetY, 14 - dist * 0.55);
  } else {
    cameraPos.set(0, dist * 0.62 + targetY, 14 - dist * 0.78);
  }
  cameraTarget.set(0, targetY, 14);
  if (state.phase === 'menu' && !portrait) {
    // Panel hugs the left in landscape; aim left of centre so the
    // demo range renders right of centre, fully visible.
    // Camera looks down +z, so screen-right is -x: a POSITIVE
    // offset pushes the demo range right of the left-hugging panel.
    cameraTarget.x = 6.4;
    cameraPos.x = 6.4;
  }
}
function rangeSpanFrac() {
  if (!camera) return 0;
  const left = worldToScreen(GRID_X_MIN, 0, 15);
  const right = worldToScreen(GRID_X_MAX, 0, 15);
  return Math.abs(right.x - left.x) / Math.max(1, window.innerWidth);
}

// ------------------------------------------------------------------ textures (M5)
// Procedural canvas textures: authored surfaces, never flat colour.
// Rock strata for terrain/mesas, worn stencil metal for the mortar,
// sand for the ground, a radial glow for flare sprites, sky gradient.
const TEX_CACHE = {};
function cachedTex(name, maker) {
  if (!TEX_CACHE[name]) TEX_CACHE[name] = maker();
  return TEX_CACHE[name];
}
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function makeStrataTexture() {
  return canvasTexture(256, 256, (g, w, h) => {
    const bands = ['#c99a63', '#bd8652', '#b06a44', '#9c5638', '#8a4a30', '#a9714b'];
    let y = 0;
    let i = 0;
    while (y < h) {
      const bh = 18 + ((i * 37) % 26);
      g.fillStyle = bands[i % bands.length];
      g.fillRect(0, y, w, bh + 2);
      // soft separator (0.22, was 0.35): hard lines read as planks
      g.fillStyle = 'rgba(60,32,16,0.22)';
      g.fillRect(0, y + bh - 2, w, 2);
      y += bh; i++;
    }
    // speckle + cracks
    for (let n = 0; n < 1400; n++) {
      g.fillStyle = Math.random() < 0.5 ? 'rgba(70,40,20,0.18)' : 'rgba(240,210,160,0.14)';
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    g.strokeStyle = 'rgba(50,28,14,0.4)';
    g.lineWidth = 1;
    for (let n = 0; n < 7; n++) {
      g.beginPath();
      let x = Math.random() * w; let yy = Math.random() * h;
      g.moveTo(x, yy);
      for (let s = 0; s < 5; s++) { x += (Math.random() - 0.5) * 30; yy += Math.random() * 22; g.lineTo(x, yy); }
      g.stroke();
    }
  });
}
function makeSandTexture() {
  const tex = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#cfa06b';
    g.fillRect(0, 0, w, h);
    for (let n = 0; n < 2600; n++) {
      g.fillStyle = Math.random() < 0.5 ? 'rgba(120,80,40,0.16)' : 'rgba(245,220,170,0.16)';
      g.fillRect(Math.random() * w, Math.random() * h, 2, 1);
    }
    g.strokeStyle = 'rgba(140,95,50,0.25)';
    for (let n = 0; n < 10; n++) {
      g.beginPath();
      const yy = Math.random() * h;
      g.moveTo(0, yy);
      g.bezierCurveTo(w * 0.3, yy + 6, w * 0.7, yy - 6, w, yy + 3);
      g.stroke();
    }
  });
  tex.repeat.set(14, 14);
  return tex;
}
function makeWornMetalTexture(base, stencil) {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    // worn paint: scratches + dust patches
    for (let n = 0; n < 40; n++) {
      g.strokeStyle = 'rgba(200,180,150,0.22)';
      g.lineWidth = 1;
      g.beginPath();
      const x = Math.random() * w, yy = Math.random() * h;
      g.moveTo(x, yy);
      g.lineTo(x + (Math.random() - 0.5) * 60, yy + (Math.random() - 0.5) * 14);
      g.stroke();
    }
    for (let n = 0; n < 26; n++) {
      g.fillStyle = 'rgba(160,110,60,0.20)';
      g.beginPath();
      g.arc(Math.random() * w, Math.random() * h, 4 + Math.random() * 14, 0, Math.PI * 2);
      g.fill();
    }
    // rivet rows
    g.fillStyle = 'rgba(20,16,12,0.55)';
    for (let x = 14; x < w; x += 28) {
      g.beginPath(); g.arc(x, 14, 3, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(x, h - 14, 3, 0, Math.PI * 2); g.fill();
    }
    // stencil marking (worn white paint)
    if (stencil) {
      g.fillStyle = 'rgba(240,232,210,0.82)';
      g.font = '900 34px "Arial Narrow", sans-serif';
      g.textAlign = 'center';
      g.fillText(stencil, w / 2, h / 2 + 12);
      g.fillStyle = 'rgba(120,90,50,0.35)';
      for (let n = 0; n < 60; n++) g.fillRect(Math.random() * w, h / 2 - 30 + Math.random() * 60, 3, 2);
    }
  });
}
function makeGlowTexture() {
  return canvasTexture(128, 128, (g, w, h) => {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,210,140,0.95)');
    grad.addColorStop(0.35, 'rgba(255,140,50,0.5)');
    grad.addColorStop(1, 'rgba(255,110,30,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
}
function makeSkyTexture() {
  const tex = canvasTexture(64, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#5f7284');   // dusty zenith
    grad.addColorStop(0.45, '#b99a72');
    grad.addColorStop(0.72, '#e8b978'); // warm horizon band
    grad.addColorStop(1, '#dcb287');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
  tex.wrapS = THREE.ClampToEdgeWrapping;
  return tex;
}

// Ambient dust motes: slow drift, wrap inside the range volume.
const DUST_N = 220;
const dustPos = new Float32Array(DUST_N * 3);
let dustGeo = null;
function initDust() {
  dustGeo = new THREE.BufferGeometry();
  for (let i = 0; i < DUST_N; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 30;
    dustPos[i * 3 + 1] = 0.3 + Math.random() * 7;
    dustPos[i * 3 + 2] = -4 + Math.random() * 40;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    color: 0xffe0b0, size: 0.07, transparent: true, opacity: 0.5, depthWrite: false,
  }));
  dust.frustumCulled = false;
  scene.add(dust);
}
function updateDust(dt, t) {
  if (!dustGeo) return;
  for (let i = 0; i < DUST_N; i++) {
    dustPos[i * 3] += dt * (0.35 + Math.sin(t * 0.4 + i) * 0.15);
    dustPos[i * 3 + 1] += Math.sin(t * 0.7 + i * 1.3) * dt * 0.12;
    if (dustPos[i * 3] > 16) dustPos[i * 3] = -16;
  }
  dustGeo.attributes.position.needsUpdate = true;
}

// ------------------------------------------------------------------ particles
const P_MAX = 400;
const pPos = new Float32Array(P_MAX * 3);
const pCol = new Float32Array(P_MAX * 3);
const pVel = new Float32Array(P_MAX * 3);
const pLife = new Float32Array(P_MAX);
let pGeo = null;
let pCursor = 0;
function initParticles() {
  pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const mat = new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, opacity: 0.95 });
  const pts = new THREE.Points(pGeo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  for (let i = 0; i < P_MAX; i++) pPos[i * 3 + 1] = -100;
}
function spawnParticles(x, y, z, hex, n, spread = 2.2, up = 3.2) {
  if (!pGeo) return;
  const c = new THREE.Color(hex);
  const count = Math.max(1, Math.round(n * particleScale));
  for (let k = 0; k < count; k++) {
    const idx = pCursor; pCursor = (pCursor + 1) % P_MAX;
    pPos[idx * 3] = x; pPos[idx * 3 + 1] = y; pPos[idx * 3 + 2] = z;
    pVel[idx * 3] = (Math.random() - 0.5) * spread * 2;
    pVel[idx * 3 + 1] = Math.random() * up;
    pVel[idx * 3 + 2] = (Math.random() - 0.5) * spread * 2;
    pCol[idx * 3] = c.r; pCol[idx * 3 + 1] = c.g; pCol[idx * 3 + 2] = c.b;
    pLife[idx] = 0.5 + Math.random() * 0.6;
  }
}
function updateParticles(dt) {
  if (!pGeo) return;
  for (let i = 0; i < P_MAX; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt;
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -100; continue; }
    pVel[i * 3 + 1] -= 4.5 * dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}
function particlesAlive() {
  let n = 0;
  for (let i = 0; i < P_MAX; i++) if (pLife[i] > 0) n++;
  return n;
}

// ------------------------------------------------------------------ feel
function addTrauma(amount) { state.trauma = clamp(state.trauma + amount, 0, 1); }
function hitStop(dur) {
  if (dur <= 0) return;
  state.hitStopUntil = performance.now() + dur * 1000;
}
function flashScreen(strength) {
  if (settings.flash === false) return;
  state.flashT = Math.max(state.flashT, strength);
}
function worldToScreen(x, y, z) {
  const v = new THREE.Vector3(x, y, z);
  v.project(camera);
  return {
    x: (v.x * 0.5 + 0.5) * window.innerWidth,
    y: (-v.y * 0.5 + 0.5) * window.innerHeight,
  };
}
function scorePop(text, screenX, screenY) {
  const el = document.createElement('div');
  el.className = 'pop';
  el.textContent = text;
  // Clamp into the viewport: a shell lost out of bounds still pops on screen.
  el.style.left = clamp(screenX, 80, Math.max(80, window.innerWidth - 80)) + 'px';
  el.style.top = clamp(screenY, 70, Math.max(70, window.innerHeight - 70)) + 'px';
  $('pops').appendChild(el);
  setTimeout(() => el.remove(), 1250);
}
let toastTimer = null;
function toast(msg, seconds = 2.2) {
  const el = $('hud-toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), seconds * 1000);
}
function hideToast() {
  $('hud-toast').classList.remove('show');
}
function feedback(event, worldPos = null, popText = null, hex = null) {
  const tier = FEEDBACK[event] || FEEDBACK.denied;
  fxCounts[event] = (fxCounts[event] || 0) + 1;
  playSfx(tier.sfx);
  addTrauma(tier.trauma);
  hitStop(tier.hitStop);
  if (tier.flash > 0) flashScreen(tier.flash);
  // M3 event-specific layers on top of the tier bundle:
  if (event === 'aim') recoilT = Math.max(recoilT, 0.3); // barrel kick per tap
  if (event === 'fire') {
    recoilT = 1;
    muzzleFlashT = settings.flash === false ? 0.05 : MUZZLE_T;
    if (muzzleLight) muzzleLight.intensity = settings.flash === false ? 8 : 26;
  }
  if (event === 'explosion' && worldPos) {
    shockT = 0.35;
    if (shockMesh) shockMesh.position.set(worldPos.x, worldPos.y + 0.15, worldPos.z);
  }
  if (worldPos && tier.particles > 0) {
    spawnParticles(worldPos.x, worldPos.y + 0.3, worldPos.z, hex || currentRange().accent, tier.particles);
  }
  if (popText && worldPos) {
    const s = worldToScreen(worldPos.x, worldPos.y + 1.2, worldPos.z);
    scorePop(popText, s.x, s.y);
  }
}
function feelInfo() {
  const shakeSetting = (settings.shake ?? 100) / 100;
  const sim = activeSim();
  return {
    trauma: state.trauma,
    shakeSetting,
    shakeAmp: state.trauma * state.trauma * shakeSetting,
    timeScale: performance.now() < state.hitStopUntil ? 0.05 : 1,
    flashT: state.flashT,
    flashEnabled: settings.flash !== false,
    fxCounts: { ...fxCounts },
    particlesAlive: particlesAlive(),
    shellFlying: !!(sim && sim.shell),
    beaconsVisible: beaconVisuals.filter((v) => v.group.visible).length,
    muzzleFlashT,
    shockT,
    scarVisible: !!(scarMesh && scarMesh.visible),
    scarScale: scarMesh ? scarMesh.scale.x : 0,
    trailVisible: !!(shellTrail && shellTrail.visible),
    barrelKick: recoilT,
    lowShells: !!(sim && sim.phase === 'playing' && sim.shellsLeft <= 2),
    shellType: sim ? sim.shellType : null,
    inventory: sim ? { ...sim.inventory } : null,
    shieldedVisible: beaconVisuals.filter((v) => v.armor && v.group.visible).length,
  };
}

// ------------------------------------------------------------------ range scene
function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
  group.clear();
}

const VOXEL_PALETTE = [0xc99a63, 0xbd8652, 0xb06a44, 0x9c5638, 0x8a4a30, 0x77402c, 0x65382a, 0x54302a];

function buildRangeScene(range, sim) {
  if (!rangeGroup) return;
  disposeGroup(rangeGroup);
  beaconVisuals = [];
  voxelIndex = new Map();
  const accent = new THREE.Color(range.accent);

  // Desert floor: sand plain to the horizon + a packed-dirt range
  // pad under the voxel field (shadows land here).
  const sand = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 180),
    new THREE.MeshStandardMaterial({ map: cachedTex('sand', makeSandTexture), roughness: 1, metalness: 0, envMapIntensity: 0.15 }),
  );
  sand.rotation.x = -Math.PI / 2;
  sand.position.set(0, -0.42, 15);
  sand.receiveShadow = true;
  rangeGroup.add(sand);
  const bed = new THREE.Mesh(
    new THREE.BoxGeometry(GRID_X_MAX - GRID_X_MIN + 2.2, 0.4, GRID_Z_MAX - GRID_Z_MIN + 2.2),
    new THREE.MeshStandardMaterial({ map: cachedTex('sand', makeSandTexture), color: 0xb98d5e, roughness: 0.95, metalness: 0, envMapIntensity: 0.15 }),
  );
  bed.position.set(0, -0.21, 15);
  bed.receiveShadow = true;
  rangeGroup.add(bed);

  // voxel terrain as one InstancedMesh (shared geometry/material)
  const voxels = [];
  for (let gz = GRID_Z_MIN; gz <= GRID_Z_MAX; gz++) {
    for (let gx = GRID_X_MIN; gx <= GRID_X_MAX; gx++) {
      const h = sim.heights[gz - GRID_Z_MIN][gx - GRID_X_MIN];
      for (let level = 0; level < h; level++) voxels.push({ gx, gz, level });
    }
  }
  voxelTotal = voxels.length;
  // 0.985 (was 0.96): tighter seams so flat terrain reads as packed
  // rock, not decking; destruction still reads via missing voxels.
  const cubeGeo = new THREE.BoxGeometry(0.985, 0.985, 0.985);
  const cubeMat = new THREE.MeshStandardMaterial({ map: cachedTex('sand', makeSandTexture), roughness: 0.92, metalness: 0, envMapIntensity: 0.25 });
  voxelMesh = new THREE.InstancedMesh(cubeGeo, cubeMat, Math.max(1, voxelTotal));
  voxelMesh.castShadow = true;
  voxelMesh.receiveShadow = true;
  const m4 = new THREE.Matrix4();
  const col = new THREE.Color();
  voxels.forEach((v, i) => {
    m4.makeTranslation(v.gx, v.level + 0.5, v.gz);
    voxelMesh.setMatrixAt(i, m4);
    col.setHex(VOXEL_PALETTE[Math.min(v.level, VOXEL_PALETTE.length - 1)]);
    if (v.level >= 3) col.lerp(accent, 0.18);
    const hash = (v.gx * 31 + v.gz * 17 + v.level * 13) % 10;
    const jitter = 0.88 + hash * 0.02;
    col.multiplyScalar(jitter);
    col.offsetHSL((hash - 5) * 0.004, 0, 0); // faint warm/cool wobble per voxel
    voxelMesh.setColorAt(i, col);
    voxelIndex.set(`${v.gx},${v.gz},${v.level}`, i);
  });
  voxelMesh.instanceMatrix.needsUpdate = true;
  if (voxelMesh.instanceColor) voxelMesh.instanceColor.needsUpdate = true;
  rangeGroup.add(voxelMesh);

  // Mortar: authored field hardware (M5) — baseplate, bipod,
  // stencilled tube, breech, elevation arc, sight, carry handle.
  // Worn gunmetal/olive canvas textures; barrel yaw = azimuth,
  // pitch = elevation (pivot contract unchanged).
  mortarGroup = new THREE.Group();
  const mp = mortarPos(sim);
  mortarGroup.position.set(mp.x, mp.y, mp.z);
  mortarGroup.scale.setScalar(1.4);
  const gunmetal = new THREE.MeshStandardMaterial({ map: cachedTex('gunmetal', () => makeWornMetalTexture('#4a5058', 'M-81')), roughness: 0.55, metalness: 0.65, envMapIntensity: 0.4 });
  const oliveMetal = new THREE.MeshStandardMaterial({ map: cachedTex('olive', () => makeWornMetalTexture('#5c6b4c', null)), roughness: 0.65, metalness: 0.45, envMapIntensity: 0.35 });
  const brassMetal = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.35, metalness: 0.8, envMapIntensity: 0.5 });
  const shadowed = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
  const baseplate = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.08, 0.16, 20), oliveMetal));
  baseplate.position.y = 0.08;
  mortarGroup.add(baseplate);
  const baseRim = shadowed(new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.05, 8, 24), gunmetal));
  baseRim.position.y = 0.16;
  baseRim.rotation.x = Math.PI / 2;
  mortarGroup.add(baseRim);
  // bipod legs splayed toward downrange
  for (const s of [-1, 1]) {
    const leg = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.15, 8), gunmetal));
    leg.position.set(s * 0.42, 0.32, 0.42);
    leg.rotation.set(0.7, 0, s * 0.5);
    mortarGroup.add(leg);
    const foot = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.3), oliveMetal));
    foot.position.set(s * 0.68, 0.03, 0.78);
    mortarGroup.add(foot);
  }
  const cradle = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.6), oliveMetal));
  cradle.position.y = 0.38;
  mortarGroup.add(cradle);
  barrelPivot = new THREE.Group();
  barrelPivot.position.y = 0.55;
  const barrel = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.24, 1.7, 16), gunmetal));
  barrel.position.y = 0.62;
  barrelPivot.add(barrel);
  const muzzleRing = shadowed(new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.055, 8, 18), brassMetal));
  muzzleRing.position.y = 1.47;
  muzzleRing.rotation.x = Math.PI / 2;
  barrelPivot.add(muzzleRing);
  const breech = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.42), oliveMetal));
  breech.position.y = -0.12;
  barrelPivot.add(breech);
  const elevArc = shadowed(new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.045, 8, 20, Math.PI * 0.7), brassMetal));
  elevArc.position.set(0.3, 0.1, 0);
  elevArc.rotation.set(0, Math.PI / 2, -0.4);
  barrelPivot.add(elevArc);
  const sightPost = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.3, 0.07), gunmetal));
  sightPost.position.set(-0.3, 0.35, 0);
  barrelPivot.add(sightPost);
  const sightHead = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.2), brassMetal));
  sightHead.position.set(-0.3, 0.55, 0);
  barrelPivot.add(sightHead);
  const handle = shadowed(new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.04, 8, 16, Math.PI), gunmetal));
  handle.position.y = 0.95;
  barrelPivot.add(handle);
  mortarGroup.add(barrelPivot);
  rangeGroup.add(mortarGroup);

  // Signal flares on tripods (M5): ember flame + glow sprite +
  // smoke column + scorch ring, readable at range in one still.
  // Armored flares wear a riveted steel shroud + dimmer flame so
  // "bunker only" reads at a glance; patrolling flares step in
  // syncVisuals. Field names (gem/pillar/ring/armor) are kept so
  // the feel hooks and death-pop contract are unchanged.
  const glowTex = cachedTex('glow', makeGlowTexture);
  const steelTex = cachedTex('steel', () => makeWornMetalTexture('#6e757e', null));
  for (const b of range.beacons) {
    const group = new THREE.Group();
    // tripod legs + canister (the authored silhouette)
    const legMat = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.6, metalness: 0.6, envMapIntensity: 0.3 });
    for (let li = 0; li < 3; li++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 6), legMat);
      const ang = (li / 3) * Math.PI * 2 + 0.5;
      leg.position.set(Math.cos(ang) * 0.34, -0.85, Math.sin(ang) * 0.34);
      leg.rotation.set(Math.sin(ang) * 0.42, 0, -Math.cos(ang) * 0.42);
      leg.castShadow = true;
      group.add(leg);
    }
    const canister = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.2, 0.42, 12),
      new THREE.MeshStandardMaterial({ map: cachedTex('flare', () => makeWornMetalTexture('#5c6b4c', 'FLR')), roughness: 0.6, metalness: 0.5, envMapIntensity: 0.35 }),
    );
    canister.position.y = -0.28;
    canister.castShadow = true;
    group.add(canister);
    // ember flame (the "gem" slot): teardrop, flickers in syncVisuals
    const gem = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 14, 12),
      new THREE.MeshStandardMaterial({ color: 0xffa04d, emissive: 0xff7a1f, emissiveIntensity: b.shielded ? 0.9 : 2.0, roughness: 0.4, transparent: true }),
    );
    gem.scale.set(1, 1.5, 1);
    gem.position.y = 0.12;
    group.add(gem);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xff9a40, transparent: true, opacity: b.shielded ? 0.5 : 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.set(2.4, 2.4, 1);
    glow.position.y = 0.15;
    group.add(glow);
    let armor = null;
    if (b.shielded) {
      armor = new THREE.Mesh(
        new THREE.CylinderGeometry(0.56, 0.62, 1.05, 14, 1, true),
        new THREE.MeshStandardMaterial({ map: steelTex, color: 0x9aa3ad, roughness: 0.4, metalness: 0.8, transparent: true, side: THREE.DoubleSide, envMapIntensity: 0.45 }),
      );
      armor.position.y = 0.05;
      armor.castShadow = true;
      group.add(armor);
    }
    // smoke column (the "pillar" slot): dusty grey, drifting opacity
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.55, 4.2, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x9a8a74, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
    );
    pillar.position.y = 1.9;
    group.add(pillar);
    // scorch ring (the "ring" slot): dark burn + ember rim
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.75, 0.07, 8, 24),
      new THREE.MeshStandardMaterial({ color: 0x2b1d12, emissive: 0xff7a1f, emissiveIntensity: 0.55, roughness: 0.9, transparent: true }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.42;
    group.add(ring);
    rangeGroup.add(group);
    beaconVisuals.push({ group, gem, pillar, ring, armor, glow, index: b.index, popT: 0, deathT: 0, dead: false });
  }

  // shell + trail (trail = where the shell IS, never a prediction)
  shellMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 14, 10),
    new THREE.MeshStandardMaterial({ color: 0xd9a441, emissive: 0x8a5f14, emissiveIntensity: 0.7, roughness: 0.35, metalness: 0.7 }),
  );
  shellMesh.visible = false;
  rangeGroup.add(shellMesh);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(28 * 3), 3));
  shellTrail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xd9c4a0, transparent: true, opacity: 0.45 }));
  shellTrail.frustumCulled = false;
  shellTrail.visible = false;
  rangeGroup.add(shellTrail);

  // last-impact scar: a pulsing ring where the player's own last
  // shell landed (feedback, not prediction)
  scarMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.85, 0.07, 8, 28),
    new THREE.MeshBasicMaterial({ color: 0xff7a1f, transparent: true, opacity: 0.9 }),
  );
  scarMesh.rotation.x = Math.PI / 2;
  scarMesh.visible = false;
  rangeGroup.add(scarMesh);
  // M3: a short vertical beam on a fresh scar so the impact reads in
  // depth, fading over ~2s into the steady ring pulse.
  scarBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.16, 6, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xd9b48a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
  );
  scarBeam.visible = false;
  rangeGroup.add(scarBeam);

  // M3: muzzle flash (bright pop at the barrel tip for ~90ms on FIRE)
  // + a point light spike; dimmed when reduce-flashing is on.
  muzzleFlashMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xffc98a, transparent: true, opacity: 0.95 }),
  );
  muzzleFlashMesh.position.y = 1.55;
  muzzleFlashMesh.visible = false;
  barrelPivot.add(muzzleFlashMesh);
  muzzleLight = new THREE.PointLight(0xffa04d, 0, 14);
  muzzleLight.position.set(mp.x, mp.y + 1.6, mp.z + 0.8);
  rangeGroup.add(muzzleLight);

  // M3: explosion shockwave ring (expands to blast radius, fades).
  shockMesh = new THREE.Mesh(
    new THREE.TorusGeometry(1, 0.06, 8, 36),
    new THREE.MeshBasicMaterial({ color: 0xd9b48a, transparent: true, opacity: 0 }),
  );
  shockMesh.rotation.x = Math.PI / 2;
  shockMesh.visible = false;
  rangeGroup.add(shockMesh);

  muzzleFlashT = 0;
  shockT = 0;
  scarAge = 99;
  recoilT = 0;
  lastImpactSeen = null;

  frameCamera(range);
}

const trailPts = [];
function syncVisuals(sim, t) {
  if (!sim || !barrelPivot) return;
  // barrel follows aim: yaw around Y (azimuth), pitch (elevation)
  const az = THREE.MathUtils.degToRad(sim.aim.az);
  const el = THREE.MathUtils.degToRad(sim.aim.el);
  barrelPivot.rotation.set(0, 0, 0);
  barrelPivot.rotateY(az);
  barrelPivot.rotateX(Math.PI / 2 - el);
  // M3 barrel recoil: kicks back along the aim on FIRE (and a small
  // kick per aim tap), decaying in the loop with real dt.
  const dir = aimDirection(sim.aim);
  barrelPivot.position.set(-dir.x * 0.22 * recoilT, 0.55 - dir.y * 0.22 * recoilT, -dir.z * 0.22 * recoilT);
  // beacons sit on their columns, spin + bob; destroyed beacons play
  // a short death pop (scale up + fade + ring burst) instead of
  // vanishing instantly (M3).
  for (const v of beaconVisuals) {
    const alive = sim.beaconsAlive[v.index];
    if (!alive && !v.dead) { v.dead = true; v.deathT = 0.45; }
    if (!alive) {
      if (v.deathT > 0) {
        v.deathT = Math.max(0, v.deathT - 0.016);
        const fade = v.deathT / 0.45;
        v.group.visible = true;
        const ds = 1 + (1 - fade) * 1.6;
        v.gem.scale.set(ds, ds, ds);
        v.gem.material.opacity = fade;
        v.ring.material.opacity = fade;
        if (v.armor) v.armor.material.opacity = fade;
        if (v.glow) v.glow.material.opacity = fade * 0.85;
        v.ring.scale.set(1 + (1 - fade) * 1.8, 1 + (1 - fade) * 1.8, 1);
        v.pillar.material.opacity = 0.16 * fade;
      } else {
        v.group.visible = false;
      }
      continue;
    }
    v.group.visible = true;
    const c = beaconCentreAt(sim.heights, sim.range.beacons[v.index], sim.shotsResolved);
    if (v.popT > 0) v.popT = Math.max(0, v.popT - 0.016);
    const pop = 1 + v.popT * 0.7;
    v.group.position.set(c.x, c.y + Math.sin(t * 2.5 + v.index * 1.7) * 0.05, c.z);
    // flame flicker: layered sines, reads as a live flare in motion
    const flick = 1 + Math.sin(t * 11 + v.index * 2.3) * 0.12 + Math.sin(t * 23 + v.index) * 0.07;
    v.gem.scale.set(pop * flick, pop * 1.5 * (2 - flick), pop * flick);
    v.gem.rotation.y = t * 2 + v.index;
    if (v.glow) {
      const gs = 2.4 * (0.92 + Math.sin(t * 9 + v.index * 1.9) * 0.1);
      v.glow.scale.set(gs, gs, 1);
    }
    v.pillar.material.opacity = 0.13 + Math.sin(t * 3 + v.index * 1.4) * 0.05;
  }
  // shell + trail (line + gold trail particles: where the shell IS,
  // never a predicted arc)
  if (sim.shell && shellMesh) {
    shellMesh.visible = true;
    shellMesh.position.set(sim.shell.x, sim.shell.y, sim.shell.z);
    // M4: shell colour names the type in flight (cluster orange,
    // bunker pale steel, standard gold).
    const shellHex = sim.shell.type === 'cluster' ? 0xc25a33 : sim.shell.type === 'bunker' ? 0x9aa3ad : 0xd9a441;
    shellMesh.material.color.setHex(shellHex);
    spawnParticles(sim.shell.x, sim.shell.y, sim.shell.z, 0xd9b48a, 2, 0.15, 0.1);
    trailPts.unshift(new THREE.Vector3(sim.shell.x, sim.shell.y, sim.shell.z));
    if (trailPts.length > 28) trailPts.pop();
    if (shellTrail) {
      shellTrail.visible = true;
      const attr = shellTrail.geometry.attributes.position;
      for (let i = 0; i < 28; i++) {
        const p = trailPts[Math.min(i, trailPts.length - 1)] || shellMesh.position;
        attr.setXYZ(i, p.x, p.y, p.z);
      }
      attr.needsUpdate = true;
    }
  } else if (shellMesh) {
    shellMesh.visible = false;
    if (shellTrail) shellTrail.visible = false;
    trailPts.length = 0;
  }
  // scar marker at last impact: fresh impacts expand in (0.5s) with a
  // fading depth beam, then settle into the steady pulse.
  if (scarMesh) {
    if (sim.lastImpact) {
      if (sim.lastImpact !== lastImpactSeen) { lastImpactSeen = sim.lastImpact; scarAge = 0; }
      scarMesh.visible = true;
      const groundY = heightAt(sim.heights, sim.lastImpact.x, sim.lastImpact.z);
      const sy = Math.max(groundY, sim.lastImpact.y) + 0.08;
      scarMesh.position.set(sim.lastImpact.x, sy, sim.lastImpact.z);
      const s = scarAge < 0.5
        ? 1 + (1 - scarAge / 0.5) * 0.7
        : 1 + Math.sin(t * 4) * 0.12;
      scarMesh.scale.set(s, s, 1);
      scarMesh.material.opacity = scarAge < 0.5 ? 1 : 0.9;
      if (scarBeam) {
        const beamOn = scarAge < 2;
        scarBeam.visible = beamOn;
        if (beamOn) {
          scarBeam.position.set(sim.lastImpact.x, sy + 3, sim.lastImpact.z);
          scarBeam.material.opacity = (settings.flash === false ? 0.15 : 0.35) * (1 - scarAge / 2);
        }
      }
    } else {
      scarMesh.visible = false;
      if (scarBeam) scarBeam.visible = false;
    }
  }
  // muzzle flash pop + light spike (decayed in the loop)
  if (muzzleFlashMesh) {
    muzzleFlashMesh.visible = muzzleFlashT > 0;
    if (muzzleFlashT > 0) {
      const fs = 1 + (MUZZLE_T - muzzleFlashT) * 5;
      muzzleFlashMesh.scale.set(fs, fs, fs);
      muzzleFlashMesh.material.opacity = Math.min(0.95, muzzleFlashT / MUZZLE_T);
    }
  }
  if (muzzleLight) muzzleLight.intensity = muzzleFlashT > 0 ? (muzzleFlashT / MUZZLE_T) * (settings.flash === false ? 8 : 26) : 0;
  // explosion shockwave ring
  if (shockMesh) {
    shockMesh.visible = shockT > 0;
    if (shockT > 0) {
      const p = 1 - shockT / 0.35;
      const ss = 0.5 + p * 2.6;
      shockMesh.scale.set(ss, ss, 1);
      shockMesh.material.opacity = 0.85 * (1 - p);
    }
  }
}

function removeVoxels(removed) {
  if (!voxelMesh) return;
  const m4 = new THREE.Matrix4();
  m4.makeScale(0, 0, 0);
  for (const v of removed) {
    const id = voxelIndex.get(`${v.gx},${v.gz},${v.level}`);
    if (id !== undefined) voxelMesh.setMatrixAt(id, m4);
  }
  voxelMesh.instanceMatrix.needsUpdate = true;
}

// ------------------------------------------------------------------ solver brain
// The attract-mode / autopilot brain: the same stepped-grid solver
// the test harness certifies par with. It acts ONLY through the
// public stepAim/fire inputs, stepping the aim tap by tap.
const solutionCache = new Map();
function solutionFor(range, upgrades) {
  // Solutions depend on the sim's upgrades (inventory, wind, blast)
  // — key the cache on both so the menu demo (zero upgrades) and a
  // real run (player upgrades) never share a stale solution.
  const up = normalizeUpgrades(upgrades);
  const key = range.id + '|' + JSON.stringify(up);
  if (!solutionCache.has(key)) solutionCache.set(key, solveRange(range, { upgrades: up }).shots);
  return solutionCache.get(key);
}

const botState = { shotIndex: 0, phase: 'aim', waitUntil: 0, aimAcc: 0 };
function botReset() {
  botState.shotIndex = 0;
  botState.phase = 'aim';
  botState.waitUntil = 0;
  botState.aimAcc = 0;
}

// One tap toward the target value on an axis (coarse when far).
function botStepToward(sim, axis, target) {
  const diff = target - sim.aim[axis];
  if (diff === 0) return true;
  const dir = diff > 0 ? 1 : -1;
  const coarseStep = axis === 'power' ? 8 : 4;
  stepAim(sim, axis, dir, Math.abs(diff) >= coarseStep);
  sim.events.length = 0;
  return sim.aim[axis] === target;
}

function botTick(sim, dt, isDemo) {
  if (!sim || sim.phase !== 'playing') return;
  if (sim.shell) { botState.phase = 'wait'; return; }
  if (botState.phase === 'wait') {
    botState.phase = 'aim';
    botState.shotIndex += 1;
    botState.waitUntil = sim.time + (isDemo ? 1.6 : 0.35);
  }
  if (sim.time < botState.waitUntil) return;
  const shots = solutionFor(sim.range, sim.upgrades);
  if (botState.shotIndex >= shots.length) return;
  const target = shots[botState.shotIndex];
  // Load the solver's shell for this shot through the public input.
  if (target.shell && sim.shellType !== target.shell) {
    selectShell(sim, target.shell);
    sim.events.length = 0;
  }
  // step the aim tap by tap at a readable cadence
  botState.aimAcc += dt;
  const interval = isDemo ? 0.09 : 0.045;
  while (botState.aimAcc >= interval) {
    botState.aimAcc -= interval;
    const doneAz = botStepToward(sim, 'az', target.az);
    const doneEl = doneAz && botStepToward(sim, 'el', target.el);
    const donePw = doneEl && botStepToward(sim, 'power', target.power);
    if (donePw) {
      fire(sim);
      botState.phase = 'wait';
      return;
    }
    return; // one axis-step per interval tick
  }
}

// ------------------------------------------------------------------ screens (stack)
const SCREENS = ['menu', 'ranges', 'howto', 'settings', 'complete', 'gameover', 'pause', 'armory'];
function showScreen(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  const playing = id === null;
  $('hud').classList.toggle('hidden', !playing);
  $('aim-controls').classList.toggle('hidden', !playing);
  $('aim-readout').classList.toggle('hidden', !playing);
}
function pushScreen(id, focusId) {
  state.screenStack.push(id);
  showScreen(id);
  if (focusId && $(focusId)) $(focusId).focus();
}
function popScreen(focusId) {
  state.screenStack.pop();
  const top = state.screenStack[state.screenStack.length - 1] || null;
  showScreen(top);
  if (focusId && $(focusId)) $(focusId).focus();
  return top;
}
function resetScreens(top) {
  state.screenStack = top ? [top] : [];
  showScreen(top);
}

// ------------------------------------------------------------------ HUD
function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}
function windText(range) {
  const w = range.wind;
  const mag = Math.hypot(w.x, w.z);
  if (mag < 0.2) return 'Wind calm';
  const dirs = [];
  if (w.x > 0.2) dirs.push('E');
  else if (w.x < -0.2) dirs.push('W');
  if (w.z > 0.2) dirs.push('downrange');
  else if (w.z < -0.2) dirs.push('headwind');
  const strength = mag < 1.5 ? 'light' : mag < 2.5 ? 'fresh' : 'strong';
  return `Wind ${strength} ${dirs.join(' ')} ${mag.toFixed(1)}`;
}
let lastHudDestroyed = -1;
let lastHudShells = -1;
let lastHudScore = -1;
function pulseEl(el) {
  el.classList.remove('pulse');
  void el.offsetWidth;
  el.classList.add('pulse');
}
function updateHud() {
  const sim = state.sim;
  if (!sim) return;
  const range = sim.range;
  $('hud-range').textContent = `Range ${range.id} — ${range.name}`;
  $('hud-time').textContent = fmtTime(sim.time);
  const scoreEl = $('hud-score');
  const scoreNow = liveScore(sim);
  scoreEl.textContent = 'Score ' + scoreNow;
  if (scoreNow > lastHudScore && lastHudScore >= 0) pulseEl(scoreEl);
  lastHudScore = scoreNow;
  const destroyed = beaconsDestroyed(sim);
  const beaconsEl = $('hud-beacons');
  beaconsEl.textContent = `Flares ${destroyed}/${range.beacons.length}`;
  if (destroyed > lastHudDestroyed && lastHudDestroyed >= 0) pulseEl(beaconsEl);
  lastHudDestroyed = destroyed;
  if (sim.shellsLeft !== lastHudShells) {
    const lostShell = lastHudShells >= 0 && sim.shellsLeft < lastHudShells;
    lastHudShells = sim.shellsLeft;
    const pips = $('hud-shells-pips');
    pips.innerHTML = '';
    for (let i = 0; i < range.shells; i++) {
      const pip = document.createElement('span');
      pip.className = 'ball-pip' + (i < sim.shellsLeft ? '' : ' spent');
      pips.appendChild(pip);
    }
    if (lostShell) {
      const wrap = $('hud-shells');
      wrap.classList.remove('charge-lost');
      void wrap.offsetWidth;
      wrap.classList.add('charge-lost');
      // M3 budget warning: name the squeeze before the fail, once per threshold.
      if (sim.phase === 'playing' && sim.shellsLeft === 2) toast('Only 2 shells left — make them count.', 2.2);
      else if (sim.phase === 'playing' && sim.shellsLeft === 1) toast('Last shell — make it count!', 2.2);
    }
  }
  // Low-shell danger state: pips + label go red at <= 2 shells.
  $('hud-shells').classList.toggle('danger', sim.phase === 'playing' && sim.shellsLeft <= 2);
  $('hud-wind').textContent = windText(range);
  $('aim-az').textContent = `AZ ${sim.aim.az}°`;
  $('aim-el').textContent = `EL ${sim.aim.el}°`;
  $('aim-power').textContent = `PWR ${sim.aim.power}`;
  $('btn-fire').disabled = !!sim.shell || sim.shellsLeft <= 0;
  // M4 shell selector: loaded type + special-shell counts.
  for (const t of SHELL_TYPES) {
    const btn = $('btn-shell-' + t);
    if (!btn) continue;
    btn.classList.toggle('loaded', sim.shellType === t);
    btn.disabled = t !== 'standard' && sim.inventory[t] <= 0;
  }
  $('shell-cluster-count').textContent = sim.inventory.cluster;
  $('shell-bunker-count').textContent = sim.inventory.bunker;
}

// ------------------------------------------------------------------ flow
function startRangeById(id) {
  const range = rangeById(id);
  if (!range) return;
  state.rangeId = id;
  state.selectedRange = id;
  lastHudDestroyed = -1;
  lastHudShells = -1;
  lastHudScore = -1;
  state.sim = startRange(id, nextSeed(), { upgrades: save.upgrades });
  state.lastDenied = null;
  state.readyTimer = 0.6;
  state.phase = 'playing';
  botReset();
  trailPts.length = 0;
  resetScreens(null);
  buildRangeScene(range, state.sim);
  updateHud();
  ensureAudio();
  startMusic();
  toast(range.hint, 3.2);
}
function restartCurrent() {
  startRangeById(state.rangeId);
}
function startDemo() {
  state.demoSim = startRange(1, 7);
  state.demoStep = 0;
  botReset();
  trailPts.length = 0;
  buildRangeScene(rangeById(1), state.demoSim);
}
function quitToMenu() {
  hideToast();
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  state.phase = 'menu';
  state.autopilot = false;
  state.selectedRange = nextUnclearedId();
  resetScreens('menu');
  renderRangeCards();
  updateMenuLines();
  startDemo();
  $('btn-play').focus();
}
function pauseGame() {
  if (state.phase !== 'playing') return;
  state.phase = 'paused';
  pushScreen('pause', 'btn-resume');
}
function resumeGame() {
  if (state.phase !== 'paused') return;
  state.phase = 'playing';
  popScreen();
  showScreen(null);
}
function onRunEnd() {
  hideToast();
  const sim = state.sim;
  const range = sim.range;
  // M4: bank salvage (beacons pay even on a fail; clear bonus on a win).
  const salvage = salvageForRun(sim);
  save.salvage = (save.salvage || 0) + salvage;
  if (sim.phase === 'won') {
    recordBest(save, range.id, { won: true, score: sim.score, time: sim.time, rank: rankFor(sim) });
    persistSave();
    $('complete-salvage').textContent = `+${salvage} salvage (total ${save.salvage}) — spend it in the Armory.`;
    state.phase = 'complete';
    const last = range.id >= RANGES.length;
    $('complete-title').textContent = last ? 'All Ranges Clear' : 'Range Cleared';
    $('complete-score').textContent = 'Score ' + sim.score;
    const p = sim.scoreParts || { play: sim.score, clear: 0, shells: 0, time: 0 };
    $('complete-parts').textContent = `Flares ${p.play} + Clear ${p.clear} + Shells ${p.shells} + Time ${p.time} = ${sim.score}`;
    $('complete-detail').textContent = `${range.name} cleared in ${fmtTime(sim.time)} with ${sim.shellsUsed} shell${sim.shellsUsed === 1 ? '' : 's'} (par ${range.parShells}).`;
    const best = save.best[range.id];
    $('complete-best').textContent = best ? `Best on this range: ${best.score}` : '';
    const rank = rankFor(sim);
    const rankEl = $('complete-rank');
    rankEl.textContent = rank ? `RANK ${rank}` : '';
    rankEl.className = 'complete-best complete-rank-badge' + (rank ? ` rank-${rank}` : '');
    $('complete-rank-hint').textContent = rank === 'S'
      ? ''
      : `Rank S: clear in ${range.parShells} shells with score ${range.parScore} or more.`;
    $('btn-next').classList.toggle('hidden', last);
    pushScreen('complete', last ? 'btn-replay' : 'btn-next');
  } else {
    recordBest(save, range.id, { won: false, score: sim.score, time: sim.time, rank: null });
    persistSave();
    $('gameover-salvage').textContent = salvage > 0
      ? `+${salvage} salvage for the flares you destroyed (total ${save.salvage}).`
      : '';
    state.phase = 'gameover';
    $('gameover-title').textContent = 'Range Failed';
    $('gameover-detail').textContent = `Out of shells on ${range.name}. You destroyed ${beaconsDestroyed(sim)} of ${range.beacons.length} signal flares and scored ${sim.score}. Walk your fire with the scorch scar — small steps near the target.`;
    const best = save.best[range.id];
    $('gameover-best').textContent = best ? `Best on this range: ${best.score}` : '';
    pushScreen('gameover', 'btn-retry');
  }
}

// ------------------------------------------------------------------ armory (M4)
const UPGRADE_DESCS = {
  rack: 'More special shells every range: +1 Bunker-Buster per level (+1 Cluster at level 2). Late ranges carry more armored flares than the base stock.',
  barrel: 'Rifled barrel: wind pushes your shells 25% less per level. Cluster shells drift most; bunkers barely drift at all.',
  charge: 'Heavy charge: every blast is wider (+0.3 radius per level) — more forgiving kills and bigger craters. Armored flares still need a bunker.',
};
function renderArmory() {
  save.upgrades = normalizeUpgrades(save.upgrades);
  $('armory-salvage').textContent = 'Salvage: ' + (save.salvage || 0);
  const wrap = $('armory-tracks');
  wrap.innerHTML = '';
  for (const track of UPGRADE_TRACKS) {
    const level = save.upgrades[track];
    const maxed = level >= 2;
    const cost = maxed ? null : UPGRADE_COSTS[track][level];
    const row = document.createElement('div');
    row.className = 'armory-track';
    const pips = [0, 1].map((i) => `<span class="at-pip${i < level ? ' on' : ''}"></span>`).join('');
    row.innerHTML =
      `<div class="at-info"><span class="at-name">${UPGRADE_NAMES[track]}</span><span class="at-pips">${pips}</span>` +
      `<div class="at-desc">${UPGRADE_DESCS[track]}</div></div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn' + (maxed ? '' : ' primary');
    btn.id = 'btn-buy-' + track;
    btn.textContent = maxed ? 'MAX' : `Buy — ${cost} salvage`;
    btn.disabled = maxed || (save.salvage || 0) < cost;
    btn.addEventListener('click', () => doBuyUpgrade(track));
    row.appendChild(btn);
    wrap.appendChild(row);
  }
}
function doBuyUpgrade(track) {
  ensureAudio();
  const out = buyUpgrade(save, track);
  if (out === 'bought') {
    persistSave();
    feedback('upgrade', null);
    toast(`${UPGRADE_NAMES[track]} upgraded to level ${save.upgrades[track]}!`, 2.2);
  } else if (out === 'poorsalvage') {
    toast('Not enough salvage — destroy more flares to earn it.', 2.2);
    feedback('denied', null);
  } else if (out === 'maxed') {
    toast('That upgrade is already at max level.', 2.2);
    feedback('denied', null);
  }
  renderArmory();
  updateMenuLines();
  return out;
}
function openArmory() {
  renderArmory();
  pushScreen('armory', 'btn-armory-back');
}

// ------------------------------------------------------------------ range cards / menu lines
function rangeCard(range) {
  const unlocked = urlUnlock || isRangeUnlocked(save, range.id);
  const best = save.best[range.id];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'track-card' + (range.id === state.selectedRange ? ' selected' : '');
  btn.disabled = !unlocked;
  const rankBadge = best && best.rank ? `<span class="tc-rank rank-${best.rank}">RANK ${best.rank}</span>` : '';
  btn.innerHTML = unlocked
    ? `<span class="tc-name">${range.id}. ${range.name}${rankBadge}</span>` +
      `<span class="tc-meta">${range.beacons.length} flares · ${range.shells} shells · par ${range.parShells} shells</span>` +
      `<span class="tc-best">${best ? 'Best ' + best.score : 'Not cleared yet'}</span>`
    : `<span class="tc-name">${range.id}. ${range.name}</span><span class="tc-meta">Locked — clear range ${range.id - 1} first</span>`;
  btn.addEventListener('click', () => {
    if (!unlocked) return;
    state.selectedRange = range.id;
    renderRangeCards();
    updatePlayLabel();
    $('range-hint').textContent = range.hint;
    $('ranges-hint').textContent = range.hint;
    playSfx('ui');
  });
  btn.addEventListener('dblclick', () => { if (unlocked) startRangeById(range.id); });
  return btn;
}
function renderRangeCards() {
  const strip = $('range-select');
  const grid = $('range-grid');
  strip.innerHTML = '';
  grid.innerHTML = '';
  for (const r of RANGES) {
    strip.appendChild(rangeCard(r));
    grid.appendChild(rangeCard(r));
  }
  const sel = rangeById(state.selectedRange);
  if (sel) {
    $('range-hint').textContent = sel.hint;
    $('ranges-hint').textContent = sel.hint;
  }
}
function nextUnclearedId() {
  const next = RANGES.find((r) => !(save.best[r.id] && save.best[r.id].rank));
  return next ? next.id : RANGES.length;
}
function updatePlayLabel() {
  const sel = rangeById(state.selectedRange);
  $('btn-play').textContent = sel ? `Play — Range ${sel.id}` : 'Play';
}
function updateMenuLines() {
  const cleared = RANGES.filter((r) => save.best[r.id] && save.best[r.id].rank).length;
  const ranks = { S: 0, A: 0, B: 0 };
  for (const r of RANGES) {
    const rk = save.best[r.id] && save.best[r.id].rank;
    if (rk) ranks[rk] += 1;
  }
  const up = normalizeUpgrades(save.upgrades);
  $('menu-best').textContent = cleared > 0
    ? `${cleared} of ${RANGES.length} ranges cleared · Ranks S×${ranks.S} A×${ranks.A} B×${ranks.B} · Salvage ${save.salvage || 0} · Upgrades R${up.rack}/B${up.barrel}/C${up.charge}`
    : '';
  const next = RANGES.find((r) => !(save.best[r.id] && save.best[r.id].rank));
  $('menu-hint').textContent = next ? `Next up: Range ${next.id} — ${next.name}` : 'Every range cleared. Chase the S ranks!';
  updatePlayLabel();
}

// ------------------------------------------------------------------ input
const DENIED_TEXT = {
  clamp: 'Aim limit reached — that step would go past the stop.',
  badaxis: 'That aim control does not exist.',
  over: 'Range over — restart to play again.',
  flying: 'Shell still in flight — wait for impact.',
  noshells: 'No shells left.',
  badshell: 'That shell type does not exist.',
  noshelltype: 'No shells of that type left — load another shell.',
};
const AIM_READOUT_ID = { az: 'aim-az', el: 'aim-el', power: 'aim-power' };
function doStepAim(axis, dir, coarse) {
  const sim = state.sim;
  if (!sim || state.phase !== 'playing') return 'over';
  const out = stepAim(sim, axis, dir, coarse);
  if (out !== 'ok') {
    state.lastDenied = out;
    toast(DENIED_TEXT[out] || 'Aim step denied.', 1.6);
    feedback('denied', mortarPos(sim));
    const readout = $('aim-readout');
    readout.classList.remove('shake');
    void readout.offsetWidth;
    readout.classList.add('shake');
    sim.events.length = 0;
  } else {
    drainEvents(sim);
    const span = $(AIM_READOUT_ID[axis]);
    if (span) {
      span.classList.remove('tick');
      void span.offsetWidth;
      span.classList.add('tick');
    }
  }
  updateHud();
  return out;
}
function doSelectShell(type) {
  const sim = state.sim;
  if (!sim || state.phase !== 'playing') return 'over';
  const out = selectShell(sim, type);
  if (out !== 'ok') {
    state.lastDenied = out;
    toast(DENIED_TEXT[out] || 'Shell load denied.', 1.6);
    feedback('denied', mortarPos(sim));
    sim.events.length = 0;
  } else {
    drainEvents(sim);
  }
  updateHud();
  return out;
}
function doFire() {
  const sim = state.sim;
  if (!sim || state.phase !== 'playing') return 'over';
  const out = fire(sim);
  if (out !== 'fired') {
    state.lastDenied = out;
    toast(DENIED_TEXT[out] || 'Fire denied.', 1.6);
    feedback('denied', mortarPos(sim));
    sim.events.length = 0;
  } else {
    drainEvents(sim);
  }
  updateHud();
  return out;
}
function drainEvents(sim) {
  if (!sim) return;
  // Snapshot + clear first: one bad event can never wedge the frame loop.
  const pending = sim.events.splice(0, sim.events.length);
  for (const e of pending) {
    try {
      const w = { x: e.x ?? 0, y: e.y ?? 0, z: e.z ?? 0 };
      switch (e.type) {
        case 'aim':
          feedback('aim', { x: w.x, y: w.y + 0.9, z: w.z }, null, 0xe6c44a);
          break;
        case 'shell':
          feedback('shell', { x: w.x, y: w.y + 0.9, z: w.z }, SHELL_NAMES[e.shell] || null, 0xe6c44a);
          break;
        case 'fire':
          feedback('fire', w, null, 0xffa04d);
          break;
        case 'explosion':
          feedback('explosion', w, null, 0xff7a1f);
          spawnParticles(w.x, w.y + 0.3, w.z, 0xa9714b, 18); // rock debris
          spawnParticles(w.x, w.y + 0.3, w.z, 0xd9b48a, 14); // dust cloud
          if (e.voxels) removeVoxels(e.voxels);
          break;
        case 'beacon': {
          feedback('beacon', w, '+500', 0xff7a1f);
          const v = beaconVisuals[e.index];
          if (v) v.popT = 1;
          // music-lift sting: pitch climbs with beacons destroyed
          tone(700 + musicLift() * 120, 0.18, 'triangle', 0.14, null, 0.12);
          if (allDestroyed(sim)) toast('All signal flares destroyed — range clear!', 2.4);
          else toast(`Signal flare destroyed! ${e.destroyed}/${sim.range.beacons.length}`, 1.8);
          break;
        }
        case 'lost':
          feedback('lost', w, 'SHELL LOST', 0xc4ab84);
          toast('Shell lost — no impact. Adjust and fire again.', 1.8);
          break;
        case 'clear':
          feedback('clear', w, 'RANGE CLEAR', 0xe6c44a);
          for (const b of sim.range.beacons) {
            const c = beaconCentre(sim.heights, b);
            spawnParticles(c.x, c.y + 0.5, c.z, 0xff7a1f, 12);
          }
          break;
        case 'gameover':
          feedback('gameover', w, 'OUT OF SHELLS', 0xff5a3c);
          break;
        case 'denied':
          feedback('denied', w);
          state.lastDenied = e.reason;
          break;
        default: break;
      }
    } catch (err) { /* one bad event must never wedge the loop */ }
  }
}

// ------------------------------------------------------------------ settings wiring
function applySettings() {
  document.body.classList.toggle('text-large', settings.textSize === 'large');
  document.body.classList.toggle('text-xlarge', settings.textSize === 'xlarge');
  document.body.classList.toggle('high-contrast', !!settings.contrast);
  document.body.classList.toggle('reduce-flashing', settings.flash === false);
  $('volume-range').value = settings.volume ?? 60;
  $('volume-value').textContent = (settings.volume ?? 60) + '%';
  $('shake-range').value = settings.shake ?? 100;
  $('shake-value').textContent = (settings.shake ?? 100) + '%';
  $('shake-range-pause').value = settings.shake ?? 100;
  $('shake-value-pause').textContent = (settings.shake ?? 100) + '%';
  $('music-toggle').checked = settings.music !== false;
  $('sfx-toggle').checked = settings.sfx !== false;
  $('reduce-flashing').checked = settings.flash === false;
  $('text-size-select').value = settings.textSize || 'normal';
  $('high-contrast-toggle').checked = !!settings.contrast;
  const muteLabel = settings.muted ? 'Sound: Off' : 'Sound: On';
  $('btn-mute-menu').textContent = muteLabel;
  $('btn-mute-hud').textContent = muteLabel;
  $('btn-mute-pause').textContent = muteLabel;
  if (masterGain) masterGain.gain.value = (settings.volume ?? 60) / 100 * 0.9;
}
function setMuted(muted) {
  settings.muted = muted;
  persistSave();
  applySettings();
}
function wireSettings() {
  $('volume-range').addEventListener('input', (e) => {
    settings.volume = Number(e.target.value);
    persistSave();
    applySettings();
  });
  const shakeHandler = (e) => {
    settings.shake = Number(e.target.value);
    persistSave();
    applySettings();
  };
  $('shake-range').addEventListener('input', shakeHandler);
  $('shake-range-pause').addEventListener('input', shakeHandler);
  $('music-toggle').addEventListener('change', (e) => {
    settings.music = e.target.checked;
    musicOn = settings.music;
    persistSave();
    if (musicOn) startMusic(); else stopMusic();
  });
  $('sfx-toggle').addEventListener('change', (e) => {
    settings.sfx = e.target.checked;
    persistSave();
  });
  $('reduce-flashing').addEventListener('change', (e) => {
    settings.flash = !e.target.checked;
    persistSave();
    applySettings();
  });
  $('text-size-select').addEventListener('change', (e) => {
    settings.textSize = e.target.value;
    persistSave();
    applySettings();
  });
  $('high-contrast-toggle').addEventListener('change', (e) => {
    settings.contrast = e.target.checked;
    persistSave();
    applySettings();
  });
  const muteHandler = () => { ensureAudio(); setMuted(!settings.muted); };
  $('btn-mute-menu').addEventListener('click', muteHandler);
  $('btn-mute-hud').addEventListener('click', muteHandler);
  $('btn-mute-pause').addEventListener('click', muteHandler);
}

// ------------------------------------------------------------------ fps guard
let fpsValue = 60;
let lowFpsStreak = 0;
let fpsFrames = 0;
let fpsTime = 0;
function triggerFpsGuard() {
  // Shed cost in steps: render scale, then shadow resolution,
  // then shadows entirely — low-end/software renderers stay
  // playable instead of crawling (M5 headless lesson).
  if (dprCap > 1) {
    dprCap = Math.max(1, dprCap - 0.5);
    particleScale = Math.max(0.35, particleScale - 0.3);
    onResize();
  } else if (shadowLevel === 2 && sunLight) {
    shadowLevel = 1;
    sunLight.shadow.mapSize.set(512, 512);
    if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
  } else if (shadowLevel === 1 && renderer) {
    shadowLevel = 0;
    renderer.shadowMap.enabled = false;
    if (scene) scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }
  updatePerfLine();
}
function fpsInfo() {
  return { fps: Math.round(fpsValue), dprCap, guardActive: dprCap < 2 || shadowLevel < 2, particleScale, shadowLevel };
}
function updatePerfLine() {
  $('perf-line').textContent = `Performance: ${Math.round(fpsValue)} fps · render scale ${dprCap.toFixed(2).replace(/\.?0+$/, '')}x`;
}

// ------------------------------------------------------------------ main loop
let lastFrame = performance.now();
let elapsed = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const frameDt = (now - lastFrame) / 1000;
  const rawDt = Math.min(0.05, frameDt);
  lastFrame = now;
  fpsFrames += 1;
  fpsTime += frameDt; // honest wall-clock fps (rawDt is sim-clamped)
  if (fpsTime >= 0.5) {
    fpsValue = fpsFrames / fpsTime;
    fpsFrames = 0;
    fpsTime = 0;
    if (fpsValue < 28) {
      lowFpsStreak += 1;
      if (lowFpsStreak >= 3) { triggerFpsGuard(); lowFpsStreak = 0; }
    } else {
      lowFpsStreak = 0;
    }
    updatePerfLine();
  }
  const inHitStop = now < state.hitStopUntil;
  const dt = inHitStop ? rawDt * 0.05 : rawDt;
  elapsed += dt;
  // M3 feel timers decay with real time (settle even during hit-stop).
  muzzleFlashT = Math.max(0, muzzleFlashT - rawDt);
  shockT = Math.max(0, shockT - rawDt);
  scarAge += rawDt;
  recoilT = Math.max(0, recoilT - rawDt * 4);
  state.trauma = Math.max(0, state.trauma - rawDt * 1.6);
  if (state.flashT > 0) {
    state.flashT = Math.max(0, state.flashT - rawDt * 2.2);
    $('hit-flash').style.opacity = String(state.flashT);
  }

  if (state.phase === 'menu' && state.demoSim) {
    const demo = state.demoSim;
    if (demo.phase === 'won' || demo.phase === 'lost') {
      state.demoSim = startRange(1, nextSeed());
      botReset();
      buildRangeScene(rangeById(1), state.demoSim);
    } else {
      botTick(demo, dt, true);
      step(demo, dt);
      state.demoStep += 1;
      // demo events: keep voxel destruction visible, no toasts
      for (const e of demo.events) {
        if (e.type === 'explosion' && e.voxels) removeVoxels(e.voxels);
        if (e.type === 'fire') { spawnParticles(e.x, e.y, e.z, 0xffa04d, 10); muzzleFlashT = MUZZLE_T; recoilT = 1; }
        if (e.type === 'explosion') { spawnParticles(e.x, e.y, e.z, 0xff7a1f, 26); shockT = 0.35; if (shockMesh) shockMesh.position.set(e.x, e.y + 0.15, e.z); }
        if (e.type === 'beacon') spawnParticles(e.x, e.y, e.z, 0xff7a1f, 30);
      }
      demo.events.length = 0;
    }
    syncVisuals(state.demoSim, elapsed);
  } else if (state.phase === 'playing' && state.sim) {
    const sim = state.sim;
    if (state.readyTimer > 0) state.readyTimer -= rawDt;
    if (state.autopilot) botTick(sim, dt, false);
    step(sim, dt);
    drainEvents(sim);
    syncVisuals(sim, elapsed);
    updateHud();
    if ((sim.phase === 'won' || sim.phase === 'lost') && state.phase === 'playing') {
      onRunEnd();
    }
  } else if (state.sim) {
    syncVisuals(state.sim, elapsed);
  }

  updateParticles(dt);
  updateDust(dt, elapsed);
  if (camera) {
    const shakeSetting = (settings.shake ?? 100) / 100;
    const amp = state.trauma * state.trauma * shakeSetting * 0.6;
    camOffset.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, 0);
    camera.position.copy(cameraPos).add(camOffset);
    camera.lookAt(cameraTarget);
  }
  if (renderer && scene && camera) renderer.render(scene, camera);
}

// ------------------------------------------------------------------ wiring
function press(id, fn) {
  $(id).addEventListener('click', () => { ensureAudio(); playSfx('ui'); fn(); });
}
function aimPress(id, axis, dir, coarse) {
  const btn = $(id);
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    btn.classList.add('flash');
    setTimeout(() => btn.classList.remove('flash'), 120);
    doStepAim(axis, dir, coarse);
  });
}
function wireUi() {
  press('btn-play', () => startRangeById(state.selectedRange));
  press('btn-ranges', () => { renderRangeCards(); pushScreen('ranges', 'btn-ranges-back'); });
  press('btn-ranges-back', () => popScreen('btn-play'));
  press('btn-howto', () => pushScreen('howto', 'btn-howto-close'));
  press('btn-howto-close', () => popScreen('btn-play'));
  press('btn-settings', () => pushScreen('settings', 'btn-settings-close'));
  press('btn-settings-close', () => popScreen('btn-play'));
  press('btn-pause', () => pauseGame());
  press('btn-resume', () => resumeGame());
  press('btn-restart', () => { resumeGame(); restartCurrent(); });
  press('btn-quit', () => quitToMenu());
  press('btn-next', () => startRangeById(Math.min(RANGES.length, state.rangeId + 1)));
  press('btn-replay', () => startRangeById(state.rangeId));
  press('btn-menu-complete', () => quitToMenu());
  press('btn-retry', () => startRangeById(state.rangeId));
  press('btn-menu-over', () => quitToMenu());

  // Azimuth sign vs screen (M4 playtest fix, v0.4.1): the camera sits
  // behind the mortar looking down +z, so screen-right is -x and
  // +az (sim +x) lands screen-LEFT. The ◀/▶ buttons and arrow keys
  // therefore step az with flipped sign so "right" moves the impact
  // right on screen. Sim/solver inputs are untouched.
  aimPress('btn-az-left-coarse', 'az', 1, true);
  aimPress('btn-az-left', 'az', 1, false);
  aimPress('btn-az-right', 'az', -1, false);
  aimPress('btn-az-right-coarse', 'az', -1, true);
  aimPress('btn-el-down-coarse', 'el', -1, true);
  aimPress('btn-el-down', 'el', -1, false);
  aimPress('btn-el-up', 'el', 1, false);
  aimPress('btn-el-up-coarse', 'el', 1, true);
  aimPress('btn-power-down-coarse', 'power', -1, true);
  aimPress('btn-power-down', 'power', -1, false);
  aimPress('btn-power-up', 'power', 1, false);
  aimPress('btn-power-up-coarse', 'power', 1, true);
  $('btn-fire').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    doFire();
  });
  for (const t of SHELL_TYPES) {
    $('btn-shell-' + t).addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudio();
      doSelectShell(t);
    });
  }
  press('btn-armory', () => openArmory());
  press('btn-armory-complete', () => openArmory());
  press('btn-armory-over', () => openArmory());
  press('btn-armory-back', () => popScreen('btn-play'));

  document.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (key === 'escape') {
      if (state.phase === 'paused') { resumeGame(); return; }
      if (state.screenStack.length > 1) { popScreen('btn-play'); return; }
      if (state.phase === 'playing') { pauseGame(); return; }
      return;
    }
    if (state.phase === 'paused' && key === 'enter') { resumeGame(); return; }
    if (key === 'r' && (state.phase === 'playing' || state.phase === 'complete' || state.phase === 'gameover')) {
      restartCurrent();
      return;
    }
    if (state.phase !== 'playing') return;
    const coarse = e.shiftKey;
    if (key === 'arrowleft' || key === 'a') { e.preventDefault(); doStepAim('az', 1, coarse); }
    else if (key === 'arrowright' || key === 'd') { e.preventDefault(); doStepAim('az', -1, coarse); }
    else if (key === 'arrowup' || key === 'w') { e.preventDefault(); doStepAim('el', 1, coarse); }
    else if (key === 'arrowdown' || key === 's') { e.preventDefault(); doStepAim('el', -1, coarse); }
    else if (key === 'q') { doStepAim('power', -1, coarse); }
    else if (key === 'e') { doStepAim('power', 1, coarse); }
    else if (key === '1') { doSelectShell('standard'); }
    else if (key === '2') { doSelectShell('cluster'); }
    else if (key === '3') { doSelectShell('bunker'); }
    else if (key === ' ' || key === 'spacebar') { e.preventDefault(); doFire(); }
    else if (key === 'p') { pauseGame(); }
    else if (key === 'm') { setMuted(!settings.muted); }
  });
  document.addEventListener('pointerdown', () => ensureAudio(), { once: true });
}

// ------------------------------------------------------------------ test hooks
function info() {
  const sim = activeSim();
  const mp = sim ? mortarPos(sim) : null;
  const mortarScreen = mp && camera ? worldToScreen(mp.x, mp.y + 1, mp.z) : { x: 0, y: 0 };
  const barrelDir = sim ? aimDirection(sim.aim) : null;
  return {
    version: VERSION,
    phase: state.phase,
    rangeId: sim ? sim.range.id : state.rangeId,
    runPhase: sim ? sim.phase : null,
    aim: sim ? { ...sim.aim } : null,
    barrelDir,
    mortarScreen,
    shellsLeft: sim ? sim.shellsLeft : 0,
    shellsUsed: sim ? sim.shellsUsed : 0,
    destroyed: sim ? beaconsDestroyed(sim) : 0,
    total: sim ? sim.range.beacons.length : 0,
    shellFlying: !!(sim && sim.shell),
    shell: sim && sim.shell ? { x: sim.shell.x, y: sim.shell.y, z: sim.shell.z } : null,
    lastImpact: sim ? sim.lastImpact : null,
    score: sim ? liveScore(sim) : 0,
    time: sim ? sim.time : 0,
    lastDenied: state.lastDenied,
    demoStep: state.demoStep,
    rangeSpanFrac: rangeSpanFrac(),
    autopilot: state.autopilot,
    wind: sim ? { ...sim.range.wind } : null,
    shellType: sim ? sim.shellType : null,
    inventory: sim ? { ...sim.inventory } : null,
    shotsResolved: sim ? sim.shotsResolved : 0,
    shieldedAlive: sim ? sim.range.beacons.filter((b, i) => b.shielded && sim.beaconsAlive[i]).length : 0,
    salvage: save.salvage || 0,
    upgrades: normalizeUpgrades(save.upgrades),
  };
}

window.__barrage = {
  version: VERSION,
  ranges: () => RANGES.map((r) => ({
    id: r.id, name: r.name, beacons: r.beacons.length,
    shells: r.shells, parShells: r.parShells, parScore: r.parScore, parTime: r.parTime,
    wind: { ...r.wind }, accent: r.accent,
    shielded: r.beacons.filter((b) => b.shielded).length,
    moving: r.beacons.filter((b) => b.moving).length,
    shellsInventory: { ...r.shellsInventory },
  })),
  get state() { return { phase: state.phase, rangeId: state.rangeId, sim: state.sim, screenStack: [...state.screenStack] }; },
  get save() { return save; },
  get dprCap() { return dprCap; },
  info,
  startRange: (n) => startRangeById(n),
  stepAim: (axis, dir, coarse) => doStepAim(axis, dir, !!coarse),
  selectShell: (t) => doSelectShell(t),
  fire: () => doFire(),
  buyUpgrade: (track) => doBuyUpgrade(track),
  openArmory: () => openArmory(),
  autopilot: (on) => { state.autopilot = !!on; if (on) botReset(); },
  pause: () => pauseGame(),
  resume: () => resumeGame(),
  quitToMenu: () => quitToMenu(),
  feel: feelInfo,
  audio: audioInfo,
  fps: fpsInfo,
  triggerFpsGuard,
  setShake: (v) => { settings.shake = Math.round(v * 100); persistSave(); applySettings(); },
  setFlash: (on) => { settings.flash = !!on; persistSave(); applySettings(); },
  setMusic: (on) => { settings.music = !!on; musicOn = !!on; persistSave(); if (on) startMusic(); else stopMusic(); },
  setTextSize: (v) => { settings.textSize = v; persistSave(); applySettings(); },
  setContrast: (on) => { settings.contrast = !!on; persistSave(); applySettings(); },
};

// ------------------------------------------------------------------ boot
initThree();
applySettings();
wireSettings();
wireUi();
state.selectedRange = nextUnclearedId();
renderRangeCards();
updateMenuLines();
if (urlRange >= 1 && urlRange <= RANGES.length) {
  startRangeById(urlRange);
} else {
  resetScreens('menu');
  startDemo();
}
requestAnimationFrame(loop);
