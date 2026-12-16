// Powder Run — bootstrap, state machine and main loop.

import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { Game } from './game.js';
import { Renderer } from './render.js';

const BEST_KEY = 'powderrun.best';
const canvas = document.getElementById('game');
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const fixedSeed = params.has('seed') ? parseInt(params.get('seed'), 10) >>> 0 : null;

const input = createInput(canvas);
const audio = createAudio();
const renderer = new Renderer(canvas);

let state = 'title'; // title | playing | paused | over
let best = loadBest();
let newRecord = false;
let overT = 0;
let unlocked = false;
let game = newGame();

function loadBest() {
  try {
    return Math.max(0, parseInt(localStorage.getItem(BEST_KEY), 10) || 0);
  } catch (_) {
    return 0;
  }
}

function saveBest(v) {
  try { localStorage.setItem(BEST_KEY, String(v)); } catch (_) { /* storage unavailable */ }
}

function onEvent(name) {
  audio.play(name);
}

function newGame() {
  const seed = fixedSeed ?? ((Math.random() * 4294967296) >>> 0);
  const g = new Game(seed, onEvent);
  g.setView(renderer.viewW, renderer.viewH);
  g.snapCamera();
  return g;
}

function startRun() {
  if (game.phase !== 'ready') game = newGame();
  game.start();
  state = 'playing';
  newRecord = false;
  audio.play('click');
}

function finishRun() {
  state = 'over';
  overT = 0;
  const score = game.score;
  newRecord = score > best;
  if (newRecord) {
    best = score;
    saveBest(best);
    setTimeout(() => audio.play('record'), 450);
  }
}

function setPaused(p) {
  if (p && state === 'playing') state = 'paused';
  else if (!p && state === 'paused') state = 'playing';
}

function handleInput() {
  for (const k of input.consume()) {
    if (!unlocked) {
      unlocked = true;
      audio.unlock();
    }
    if (k === 'mute') {
      audio.setMuted(!audio.isMuted());
      continue;
    }
    if (k === 'pause') {
      if (state === 'playing') setPaused(true);
      else if (state === 'paused') setPaused(false);
      continue;
    }
    switch (state) {
      case 'title':
        if (k === 'action') startRun();
        break;
      case 'paused':
        if (k === 'action') setPaused(false);
        break;
      case 'over':
        if (k === 'action' && overT > 0.9) {
          game = newGame();
          startRun();
        }
        break;
      case 'playing':
        game.press(k);
        break;
      default:
    }
  }
}

function onResize() {
  renderer.resize();
  game.setView(renderer.viewW, renderer.viewH);
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
if (typeof ResizeObserver === 'function') new ResizeObserver(onResize).observe(canvas);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) setPaused(true);
});
window.addEventListener('blur', () => setPaused(true));

const STEP = 1 / 60;
let last = performance.now();

function frame(now) {
  let dt = (now - last) / 1000;
  last = now;
  if (!(dt > 0)) dt = 0;
  if (dt > 0.1) dt = 0.1;

  handleInput();

  if (state === 'playing') {
    let rem = dt;
    while (rem > 1e-6) {
      const h = Math.min(rem, STEP);
      game.update(h, input.state);
      rem -= h;
    }
    if (game.phase === 'dead') finishRun();
  } else if (state === 'title' || state === 'over') {
    game.updateIdle(dt);
    if (state === 'over') overT += dt;
  }

  const live = state === 'playing';
  audio.setCarve(live ? game.carveLevel : 0);
  audio.setRumble(live || state === 'over' ? (state === 'over' ? Math.max(0, 0.6 - overT * 0.3) : game.rumble) : 0);

  renderer.draw(game, { state, best, newRecord, overT, muted: audio.isMuted() });
  requestAnimationFrame(frame);
}

if (DEBUG) {
  window.__powder = {
    get game() { return game; },
    get state() { return state; },
    get best() { return best; },
    teleport: (m) => game.debugTeleport(m),
    kicker: (d) => game.debugKicker(d),
    tree: (d) => game.debugTree(d),
    avalanche: (gap) => game.debugAvalanche(gap),
    jager: (d) => game.debugJager(d),
    rock: (d) => game.debugRock(d),
    rail: (d, len, box) => game.debugRail(d, len, box),
    snowball: (dx, warn) => game.debugSnowball(dx, warn),
    deer: (side, aheadT) => game.debugDeer(side, aheadT),
    zone: (name, offM) => game.debugZone(name, offM),
    pipe: () => game.debugZone('pipe'),
    zoneInfo: () => (game.zone ? { key: game.zone.key, name: game.zone.def.name, y0: game.zone.y0, y1: game.zone.y1, ax: game.zone.ax } : null),
    zones: (n = 12) => game.world.plan.list.slice(0, n).map((z) => z.key),
    ratrak: (mode, side) => game.debugRatrak(mode, side),
    snowman: (d) => game.debugSnowman(d),
    hut: (d, ramp) => game.debugHut(d, ramp),
    hole: (d) => game.debugHole(d),
    calm: (on = true) => { game.calm = on; },
    pause: () => { if (state === 'playing') state = 'paused'; }
  };
}

requestAnimationFrame(frame);
