// Core simulation: rider physics, obstacles, tricks, scoring, NPCs, avalanche.

import { World, CELL, UPM } from './world.js';
import { Particles, P_SNOW, P_SPARK, P_CLOUD, P_GOLD } from './particles.js';
import { clamp, lerp, damp, mulberry32 } from './util.js';

const DEG = Math.PI / 180;
/** Board headings, from hard traverse left through straight down to hard traverse right. */
export const HEADINGS = [-90, -67.5, -45, -22.5, 0, 22.5, 45, 67.5, 90].map((d) => d * DEG);
const STRAIGHT = 4;
const GRAVITY = 950;
const SPIN_RATE = Math.PI * 3.6;          // rad/s (~650 deg/s)
const SPIN_PTS = [0, 100, 250, 450, 700, 1000, 1400, 1900, 2500];
const COMBO_TIME = 5;
export const AV_START_M = 1000;
export const AV_MAX_GAP = 1100;           // world units
const FOOT_R = 6;
export const JAGER_TIME = 6;              // seconds of Єгер-режим per bottle
const BALL_START_M = 600;
const DEER_START_M = 300;

export class Game {
  constructor(seed, emit = () => {}) {
    this.seed = seed >>> 0;
    this.emit = emit;
    this.rnd = mulberry32(this.seed ^ 0x9e3779b9);
    this.world = new World(this.seed);
    this.particles = new Particles(460);
    this.rider = {
      x: 0, y: 0, z: 0, vz: 0,
      dir: STRAIGHT, ang: 0, speed: 0,
      air: false, avx: 0, avy: 0, airT: 0, jumpKind: '', spin: 0, spinTarget: 0,
      grab: 0, grabbed: false,
      crashed: 0, tumble: 0, tumbleDir: 1, cvx: 0, cvy: 0, invuln: 0,
      rep: 0, lean: 0, tuck: false, brake: false, onIce: false, inDrift: false,
      switchStance: false, walk: 0, ollieCD: 0, sprayAcc: 0, carve: 0, hidden: false,
      grind: null, grindDist: 0, grindPaid: 0, grindPts: 0, grindSnd: 0, railBump: null
    };
    this.jager = { t: 0, max: JAGER_TIME, acc: 0, ghostT: 0, fxAcc: 0 };
    this.ghosts = [];
    this.balls = [];
    this.ballTracks = [];
    this.deer = [];
    this.ballT = 3;
    this.deerT = 5;
    this.npcs = [];
    this.popups = [];
    this.trail = [];
    this.av = { active: false, warned: false, y: -1e9, speed: 0, t: 0, emitAcc: 0 };
    this.points = 0;
    this.combo = 0;
    this.comboT = 0;
    this.time = 0;
    this.runTime = 0;
    this.phase = 'ready'; // ready | run | dying | dead
    this.dieT = 0;
    this.startY = 0;
    this.maxY = 0;
    this.cam = { x: 0, y: 0 };
    this.viewW = 460;
    this.viewH = 640;
    this.shake = 0;
    this.rumble = 0;
    this.carveLevel = 0;
    this.npcT = 6;
    this.stats = { tricks: 0, bestTrick: 0, gates: 0, crashes: 0, items: 0, maxCombo: 0, grinds: 0, smashed: 0, deer: 0 };
    this.snapCamera();
  }

  // ---------------------------------------------------------------- queries
  get distance() { return Math.max(0, (this.maxY - this.startY) / UPM); }
  get score() { return Math.floor(this.distance) + this.points; }
  get avGap() { return this.av.active ? this.rider.y - this.av.y : Infinity; }
  get avProximity() { return this.av.active ? clamp(1 - this.avGap / AV_MAX_GAP, 0, 1) : 0; }
  get boosted() { return this.jager.t > 0; }
  vmax() { return (330 + Math.min(220, this.distance * 0.045)) * (this.boosted ? 1.3 : 1); }
  velocity() {
    const r = this.rider;
    if (r.crashed > 0) return [r.cvx, r.cvy];
    if (r.air) return [r.avx, r.avy];
    return [Math.sin(r.ang) * r.speed, Math.cos(r.ang) * r.speed];
  }
  /** Speed in km/h for the HUD (1 m = UPM units). */
  get kmh() {
    const [vx, vy] = this.velocity();
    return Math.round(Math.hypot(vx, vy) / UPM * 3.6);
  }

  setView(w, h) {
    this.viewW = w;
    this.viewH = h;
  }

  camTargetY() {
    const r = this.rider;
    const [, vy] = this.velocity();
    let af = 0.3;
    if (this.av.active) af = lerp(0.44, 0.3, clamp((this.avGap - 120) / 520, 0, 1));
    return r.y - af * this.viewH + clamp(vy * 0.12, 0, this.viewH * 0.07);
  }

  snapCamera() {
    this.cam.x = this.rider.x;
    this.cam.y = this.camTargetY();
  }

  // ---------------------------------------------------------------- control
  start() {
    if (this.phase !== 'ready') return;
    this.phase = 'run';
    this.rider.speed = 90;
  }

  press(k) {
    const r = this.rider;
    if (this.phase !== 'run' || r.crashed > 0) return;
    if (r.grind) {
      if (k === 'action') this.leaveGrind('pop');
      else if (k === 'left' || k === 'right') this.leaveGrind('drop', k === 'left' ? -1 : 1);
      return;
    }
    if (r.air) {
      if (k === 'action') this.doGrab();
      else if (k === 'left' || k === 'right') this.queueSpin(k === 'left' ? -1 : 1, true);
      return;
    }
    if (k === 'left') this.steer(-1);
    else if (k === 'right') this.steer(1);
    else if (k === 'down') r.dir = STRAIGHT;
    else if (k === 'action') this.ollie();
  }

  steer(d) {
    const r = this.rider;
    r.dir = clamp(r.dir + d, 0, HEADINGS.length - 1);
    r.rep = r.onIce ? 0.3 : 0.2;
  }

  queueSpin(d, edge) {
    const r = this.rider;
    const diff = r.spinTarget - r.spin;
    if (edge) {
      // A tap adds half a turn (or reverses an in-progress half turn).
      if (Math.abs(diff) < 0.01 || Math.sign(diff) === d) r.spinTarget += d * Math.PI;
      else r.spinTarget = Math.round(r.spin / Math.PI) * Math.PI + d * Math.PI;
    } else if (Math.abs(diff) < Math.PI * 0.5 && (Math.abs(diff) < 0.01 || Math.sign(diff) === d)) {
      r.spinTarget += d * Math.PI; // held: keep spinning
    }
  }

  doGrab() {
    const r = this.rider;
    if (r.airT < 0.05 && r.z < 6) return;
    r.grab = 0.45;
    r.grabbed = true;
  }

  ollie() {
    const r = this.rider;
    if (r.ollieCD > 0 || r.air) return;
    this.takeoff(250, 'ollie');
  }

  takeoff(vz, kind) {
    const r = this.rider;
    const [vx, vy] = this.velocity();
    r.air = true;
    r.vz = vz;
    r.z = Math.max(r.z, 0.5);
    r.avx = vx;
    r.avy = vy;
    r.airT = 0;
    r.jumpKind = kind;
    r.spin = 0;
    r.spinTarget = 0;
    r.grab = 0;
    r.grabbed = false;
    this.trailBreak();
    for (let i = 0; i < 10; i++) this.puff(r.x, r.y, vx * 0.2, vy * 0.2, 40);
    this.emit('jump');
  }

  // ---------------------------------------------------------------- effects
  puff(x, y, vx, vy, spread, size = 2 + this.rnd() * 3) {
    const a = this.rnd() * Math.PI * 2, s = this.rnd() * spread;
    this.particles.add(x, y, 0, vx + Math.cos(a) * s, vy + Math.sin(a) * s * 0.7, 60 + this.rnd() * 120, 0.35 + this.rnd() * 0.45, size, P_SNOW);
  }

  popup(text, sub = '', color = '#ffffff', opt = {}) {
    const r = this.rider;
    this.popups.push({
      text, sub, color,
      x: opt.x ?? r.x, y: opt.y ?? r.y - 50,
      t: 0, life: opt.life ?? 1.4,
      big: !!opt.big, screen: !!opt.screen
    });
    if (this.popups.length > 8) this.popups.shift();
  }

  award(pts, label, combo, color = '#ffffff') {
    if (combo) {
      this.combo++;
      this.comboT = COMBO_TIME;
      this.stats.maxCombo = Math.max(this.stats.maxCombo, this.combo);
    }
    const mult = (combo ? Math.min(this.combo, 5) : 1) * (this.boosted ? 2 : 1);
    const total = Math.round(pts * mult);
    this.points += total;
    this.popup(label, '+' + total + (mult > 1 ? '  ×' + mult : ''), color, { big: combo });
    return total;
  }

  trailBreak() {
    if (this.trail.length && this.trail[this.trail.length - 1] !== null) this.trail.push(null);
  }

  // ---------------------------------------------------------------- update
  update(dt, held) {
    this.time += dt;
    const r = this.rider;
    if (this.phase === 'run') {
      this.runTime += dt;
      if (r.invuln > 0) r.invuln -= dt;
      if (r.ollieCD > 0) r.ollieCD -= dt;
      const prevY = r.y, prevMax = this.maxY;
      if (r.crashed > 0) this.updateCrash(dt);
      else if (r.grind) this.updateGrind(dt);
      else if (r.air) this.updateAir(dt, held);
      else this.updateGround(dt, held);
      this.maxY = Math.max(this.maxY, r.y);
      if (this.boosted) {
        // Distance counts double while the mode is on.
        const j = this.jager;
        j.acc += (this.maxY - prevMax) / UPM;
        const whole = Math.floor(j.acc);
        this.points += whole;
        j.acc -= whole;
      }
      this.collide(prevY);
      this.updateJager(dt);
      if (this.comboT > 0) {
        this.comboT -= dt;
        if (this.comboT <= 0) this.combo = 0;
      }
    } else if (this.phase === 'dying') {
      this.dieT += dt;
      if (this.dieT > 0.25) r.hidden = true;
      if (this.dieT > 2.2) this.phase = 'dead';
    }
    this.updateWorld();
    this.updateNPCs(dt);
    this.updateBalls(dt);
    this.updateDeer(dt);
    this.updateAvalanche(dt);
    this.updateCamera(dt);
    this.updateFx(dt);
  }

  /** Light update for title / game-over screens (animations only). */
  updateIdle(dt) {
    this.time += dt;
    if (this.phase === 'dying' || this.phase === 'dead') {
      this.dieT += dt;
      this.updateAvalanche(dt);
    }
    this.updateFx(dt);
    this.updateWorld();
  }

  updateGround(dt, held) {
    const r = this.rider;
    const hl = held.left && !held.right, hr = held.right && !held.left;
    if (hl || hr) {
      r.rep -= dt;
      if (r.rep <= 0) {
        this.steer(hl ? -1 : 1);
        r.rep = r.onIce ? 0.22 : 0.12;
      }
    } else r.rep = 0;

    r.tuck = !!held.down;
    r.brake = !!held.up && !held.down;

    const target = HEADINGS[r.dir];
    const turnRate = r.onIce ? 2.4 : 10;
    const prevAng = r.ang;
    r.ang += (target - r.ang) * damp(turnRate, dt);

    const vmax = this.vmax();
    const c = Math.max(0, Math.cos(r.ang));
    let tgt = vmax * Math.pow(c, 1.4) * (r.tuck ? 1.18 : 1);
    if (r.brake) tgt *= 0.12;
    if (r.inDrift) tgt *= 0.45;
    if (r.speed < tgt) {
      const acc = (130 + 0.85 * (tgt - r.speed)) * (r.onIce ? 1.35 : 1) * (r.tuck ? 1.2 : 1) * (this.boosted ? 1.5 : 1);
      r.speed = Math.min(tgt, r.speed + acc * dt);
    } else {
      const dec = ((r.brake ? 520 : 220) + 1.3 * (r.speed - tgt)) * (r.onIce ? 0.3 : 1) * (r.inDrift ? 2 : 1);
      r.speed = Math.max(tgt, r.speed - dec * dt);
    }

    // Side-stepping when fully across the slope and nearly stopped.
    let walk = 0;
    if (r.speed < 45 && ((r.dir === 0 && hl) || (r.dir === HEADINGS.length - 1 && hr))) {
      walk = hl ? -70 : 70;
      r.walk += dt;
    }

    const vx = Math.sin(r.ang) * r.speed + walk;
    const vy = Math.cos(r.ang) * r.speed;
    r.x += vx * dt;
    r.y += vy * dt;

    // Body lean into the carve.
    const turning = (r.ang - prevAng) / Math.max(dt, 1e-4);
    const leanT = clamp(turning * 0.08 * (r.speed / vmax) + Math.sin(r.ang) * 0.12, -0.45, 0.45);
    r.lean += (leanT - r.lean) * damp(10, dt);

    // Snow spray from carving / braking / drifts.
    const sp = r.speed / vmax;
    r.carve = clamp(Math.abs(target - r.ang) * 1.4 * sp + (r.brake ? sp : 0) + Math.abs(Math.sin(r.ang)) * sp * 0.35, 0, 1);
    r.sprayAcc += dt * (r.carve * 70 + sp * 6 + (r.inDrift ? 45 * sp + 8 : 0));
    let guard = 0;
    while (r.sprayAcc >= 1 && guard++ < 6) {
      r.sprayAcc -= 1;
      // Spray kicks out to the outside of the turn, a bit forward.
      const side = Math.sign(target - r.ang) || Math.sign(Math.sin(r.ang)) || (this.rnd() < 0.5 ? -1 : 1);
      const px = -Math.cos(r.ang) * side, py = Math.sin(r.ang) * side;
      const k = 70 + this.rnd() * 110 * (0.4 + r.carve);
      this.particles.add(r.x - px * 4, r.y + 2, 1, vx * 0.35 - px * k, vy * 0.35 - py * k * 0.6, 50 + this.rnd() * 110, 0.3 + this.rnd() * 0.4, 1.6 + this.rnd() * 2.6, P_SNOW);
    }
    if (r.sprayAcc > 3) r.sprayAcc = 0;

    if (r.onIce && this.rnd() < sp * 0.4) {
      this.particles.add(r.x + (this.rnd() - 0.5) * 20, r.y + (this.rnd() - 0.5) * 8, 2, 0, 0, 10, 0.4, 2, P_SPARK);
    }

    this.addTrail(r.x, r.y);
  }

  addTrail(x, y) {
    const t = this.trail;
    const last = t.length ? t[t.length - 1] : null;
    if (!last || Math.abs(last.x - x) + Math.abs(last.y - y) > 7) {
      t.push({ x, y, w: 2.6 + this.rider.carve * 2.2 });
      if (t.length > 700) t.splice(0, 100);
    }
  }

  updateAir(dt, held) {
    const r = this.rider;
    r.x += r.avx * dt;
    r.y += r.avy * dt;
    r.vz -= GRAVITY * dt;
    const prevZ = r.z;
    r.z += r.vz * dt;
    r.airT += dt;
    const hl = held.left && !held.right, hr = held.right && !held.left;
    if (hl || hr) this.queueSpin(hl ? -1 : 1, false);
    const d = r.spinTarget - r.spin, step = SPIN_RATE * dt;
    r.spin += Math.abs(d) <= step ? d : Math.sign(d) * step;
    if (r.grab > 0) r.grab -= dt;
    r.lean += (0 - r.lean) * damp(5, dt);
    if (r.vz < 0) {
      // Touch down on a rail / box if roughly aligned with it.
      const o = this.railUnder(r.x, r.y, 12);
      if (o && prevZ >= o.h && r.z <= o.h && Math.abs(r.avx) < Math.abs(r.avy) * 0.6 + 60) {
        this.land(o);
        return;
      }
    }
    if (r.z <= 0 && r.vz < 0) this.land();
  }

  land(rail = null) {
    const r = this.rider;
    const off = Math.abs(r.spin - r.spinTarget);
    r.air = false;
    r.z = rail ? rail.h : 0;
    r.vz = 0;
    r.ollieCD = 0.2;
    if (off > 0.7) {
      this.crash('land');
      return;
    }
    const halves = Math.round(Math.abs(r.spinTarget) / Math.PI);
    if (halves % 2 === 1) r.switchStance = !r.switchStance;
    r.spin = 0;
    r.spinTarget = 0;
    const [vx, vy] = this.velocity();
    for (let i = 0; i < 14; i++) this.puff(r.x, r.y, vx * 0.3, vy * 0.3, 90);
    this.shake = Math.max(this.shake, r.airT > 0.7 ? 2.5 : 1);

    const names = [];
    let pts = 0;
    if (halves > 0) {
      names.push(String(halves * 180));
      pts += SPIN_PTS[Math.min(halves, SPIN_PTS.length - 1)];
    }
    if (r.grabbed) {
      names.push('Ґреб');
      pts += 150;
    }
    const big = r.jumpKind === 'kicker';
    if (names.length) {
      if (big) pts += Math.round(r.airT * 60);
      const label = names.join(' + ') + (halves % 2 === 1 ? ' світч' : '') + '!';
      const total = this.award(pts, label, true, '#ffd84a');
      this.stats.tricks++;
      this.stats.bestTrick = Math.max(this.stats.bestTrick, total);
      this.emit('trick');
    } else if (big && r.airT > 0.55) {
      this.award(Math.round(r.airT * 60), 'Політ!', false, '#dff3ff');
      this.emit('land');
    } else {
      this.emit('land');
    }
    if (rail) this.startGrind(rail);
  }

  // ---------------------------------------------------------------- rails
  /** A rail/box whose footprint (widened by `extra`) contains the point. */
  railUnder(x, y, extra) {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let j = cy - 1; j <= cy; j++) {
      for (let i = cx - 1; i <= cx + 1; i++) {
        const c = this.world.cells.get(i + ',' + j);
        if (!c) continue;
        for (const o of c.objs) {
          if (o.type === 'rail' && Math.abs(x - o.x) < o.hw + extra && y > o.y - 4 && y < o.y + o.len - 12) return o;
        }
      }
    }
    return null;
  }

  startGrind(o) {
    const r = this.rider;
    r.grind = o;
    r.air = false;
    r.z = o.h;
    r.vz = 0;
    r.dir = STRAIGHT;
    r.ang = 0;
    r.spin = 0;
    r.spinTarget = 0;
    r.speed = Math.max(r.speed, 150);
    r.grindDist = 0;
    r.grindPaid = 0;
    r.grindPts = 0;
    r.grindSnd = 0.28;
    r.railBump = null;
    this.trailBreak();
    this.stats.grinds++;
    this.award(50, 'Ґрайнд!', true, '#9fe3ff');
    this.emit('grind');
  }

  updateGrind(dt) {
    const r = this.rider, o = r.grind;
    r.speed = Math.max(150, r.speed - 16 * dt);
    r.x += (o.x - r.x) * damp(25, dt);
    r.y += r.speed * dt;
    r.z = o.h;
    r.carve = 0.15;
    r.lean += (Math.sin(this.time * 9) * 0.1 - r.lean) * damp(8, dt);
    r.grindDist += r.speed * dt;
    this.comboT = COMBO_TIME;
    while (r.grindDist - r.grindPaid >= UPM) {
      // Points tick per metre, scaled by the trick combo.
      r.grindPaid += UPM;
      const p = 5 * Math.min(Math.max(this.combo, 1), 5) * (this.boosted ? 2 : 1);
      this.points += p;
      r.grindPts += p;
    }
    for (let i = 0; i < 2; i++) {
      this.particles.add(r.x + (this.rnd() - 0.5) * 12, r.y + 1, o.h + 1,
        (this.rnd() - 0.5) * 140, -r.speed * 0.35 - this.rnd() * 60, 30 + this.rnd() * 70, 0.25 + this.rnd() * 0.2, 1.6 + this.rnd() * 1.4, P_GOLD);
    }
    r.grindSnd -= dt;
    if (r.grindSnd <= 0) {
      r.grindSnd = 0.3;
      this.emit('grind');
    }
    if (r.y >= o.y + o.len) this.leaveGrind('end');
  }

  /** kind: 'end' (ran off the end), 'pop' (action), 'drop' (steered off to side d). */
  leaveGrind(kind, d = 0) {
    const r = this.rider, o = r.grind;
    if (!o) return;
    r.grind = null;
    r.railBump = o.id;
    if (r.grindPts > 0) this.popup(`Ґрайнд ${Math.round(r.grindDist / UPM)} м`, '+' + r.grindPts, '#9fe3ff', { y: r.y - 30 });
    r.ang = 0;
    r.dir = STRAIGHT;
    if (kind === 'pop') this.takeoff(270, 'rail');
    else if (kind === 'drop') {
      r.dir = STRAIGHT + d * 2;
      this.takeoff(130, 'rail');
      r.avx += d * 130;
    } else this.takeoff(170, 'rail');
  }

  // ---------------------------------------------------------------- Єгер
  startJager() {
    const j = this.jager, r = this.rider;
    const fresh = j.t <= 0;
    j.t = j.max;
    j.ghostT = 0;
    if (!r.air && !r.grind && r.crashed <= 0) r.speed = Math.min(r.speed + 110, this.vmax() * 1.1);
    if (this.av.active) this.av.y = Math.max(this.av.y - 280, r.y - AV_MAX_GAP);
    this.shake = Math.max(this.shake, 3);
    if (fresh) this.popup('Єгер-режим!', 'швидкість · таран · очки ×2', '#ffb35a', { screen: true, big: true, life: 1.9 });
    this.emit('boost');
  }

  updateJager(dt) {
    const j = this.jager, r = this.rider;
    if (j.t <= 0) return;
    j.t -= dt;
    if (j.t <= 0) {
      j.t = 0;
      this.ghosts.length = 0;
      r.invuln = Math.max(r.invuln, 0.6);
      this.popup('Єгер-режим скінчився', '', '#ffcf8a', { y: r.y - 70 });
      this.emit('expire');
      return;
    }
    // Afterimages for the renderer.
    j.ghostT -= dt;
    if (j.ghostT <= 0 && r.crashed <= 0) {
      j.ghostT = 0.04;
      this.ghosts.push({ x: r.x, y: r.y, z: r.z, a: this.riderAngle(), lean: r.lean });
      if (this.ghosts.length > 6) this.ghosts.shift();
    }
    j.fxAcc += dt * 18;
    while (j.fxAcc >= 1) {
      j.fxAcc -= 1;
      const [vx, vy] = this.velocity();
      this.particles.add(r.x + (this.rnd() - 0.5) * 14, r.y - 2, r.z + 6 + this.rnd() * 18,
        -vx * 0.15 + (this.rnd() - 0.5) * 30, -vy * 0.15, 10 + this.rnd() * 30, 0.35 + this.rnd() * 0.3, 1.5 + this.rnd() * 1.5, P_GOLD);
    }
  }

  /** On-screen board heading (used for drawing). */
  riderAngle() {
    const r = this.rider;
    if (r.grind) return Math.PI / 2;
    return r.ang + (r.air ? r.spin : 0);
  }

  /** Break a small obstacle while in Єгер-режим. */
  smash(o) {
    o.smashed = true;
    this.world.taken.add(o.id);
    this.stats.smashed++;
    const big = o.type === 'drift' ? 1.6 : 1;
    for (let i = 0; i < 16 * big; i++) this.puff(o.x, o.y - 4, 0, 0, 170, 2 + this.rnd() * 4);
    for (let i = 0; i < 3; i++) {
      this.particles.add(o.x + (this.rnd() - 0.5) * 20, o.y, 6, (this.rnd() - 0.5) * 80, (this.rnd() - 0.5) * 60, 60, 0.5, 6 + this.rnd() * 5, P_CLOUD);
    }
    this.shake = Math.max(this.shake, 3);
    this.award(25, 'Бах!', false, '#ffb35a');
    this.emit('smash');
  }

  crash(cause, o = null, word = null) {
    const r = this.rider;
    if (r.crashed > 0 || r.invuln > 0 || this.phase !== 'run') return;
    const [vx, vy] = this.velocity();
    r.crashed = 1.3;
    r.tumble = 0;
    r.tumbleDir = vx < -20 ? -1 : vx > 20 ? 1 : (this.rnd() < 0.5 ? -1 : 1);
    if (cause === 'land' || cause === 'npc' || cause === 'ball') {
      r.cvx = vx * 0.5;
      r.cvy = vy * 0.5;
    } else {
      r.cvx = -vx * 0.12;
      r.cvy = -vy * 0.12;
    }
    if (o) {
      // Put the rider beside the obstacle so recovery doesn't re-hit it.
      const side = Math.sign(r.x - o.x) || (this.rnd() < 0.5 ? -1 : 1);
      r.x = o.x + side * ((o.r || 8) + FOOT_R + 6);
      r.cvx = Math.abs(r.cvx) * side + side * 30;
    }
    if (!r.air) r.vz = 0;
    r.air = false;
    r.grind = null;
    r.speed = 0;
    r.grab = 0;
    r.spin = 0;
    r.spinTarget = 0;
    this.combo = 0;
    this.comboT = 0;
    this.stats.crashes++;
    this.shake = Math.max(this.shake, 7);
    for (let i = 0; i < 26; i++) this.puff(r.x, r.y, vx * 0.15, vy * 0.15, 160, 2 + this.rnd() * 4);
    this.trailBreak();
    const words = ['Ой!', 'Бум!', 'Гуп!', 'Овва!'];
    this.popup(word || words[Math.floor(this.rnd() * words.length)], '', '#ff8a7a');
    this.emit('crash');
  }

  updateCrash(dt) {
    const r = this.rider;
    r.crashed -= dt;
    r.tumble += dt;
    const k = Math.exp(-2.8 * dt);
    r.cvx *= k;
    r.cvy *= k;
    r.x += r.cvx * dt;
    r.y += r.cvy * dt;
    if (r.z > 0 || r.vz > 0) {
      r.vz -= GRAVITY * dt;
      r.z += r.vz * dt;
      if (r.z <= 0) { r.z = 0; r.vz = 0; }
    }
    if (Math.hypot(r.cvx, r.cvy) > 40 && this.rnd() < 0.5) this.puff(r.x, r.y, r.cvx * 0.3, r.cvy * 0.3, 50);
    r.lean *= k;
    if (r.crashed <= 0) {
      r.crashed = 0;
      r.dir = STRAIGHT;
      r.ang = 0;
      r.speed = 20;
      r.invuln = 1.5;
      r.switchStance = false;
    }
  }

  collide(prevY) {
    const r = this.rider;
    if (this.phase !== 'run') return;
    r.onIce = false;
    r.inDrift = false;
    const cx = Math.floor(r.x / CELL), cy = Math.floor(r.y / CELL);
    for (let j = cy - 1; j <= cy + 1; j++) {
      for (let i = cx - 1; i <= cx + 1; i++) {
        const c = this.world.cell(i, j);
        for (const g of c.ground) {
          if (r.z < 2 && inEllipse(r.x, r.y, g.x, g.y, g.rx, g.ry, g.rot)) r.onIce = true;
        }
        if (r.grind) continue;
        let smashed = false;
        for (const o of c.objs) {
          this.collideObj(r, o, prevY);
          if (o.smashed) smashed = true;
        }
        if (smashed) c.objs = c.objs.filter((o) => !o.smashed);
      }
    }
    // NPC riders
    if (r.crashed <= 0) {
      for (const n of this.npcs) {
        if (n.down > 0) continue;
        const dx = n.x - r.x, dy = n.y - r.y;
        if (dx * dx + dy * dy < 15 * 15 && r.z < 22) {
          n.down = 2.2;
          n.tumbleDir = Math.sign(dx) || 1;
          if (this.boosted) {
            n.vx += (Math.sign(dx) || 1) * 160;
            for (let i = 0; i < 12; i++) this.puff(n.x, n.y, 0, 0, 140);
            this.shake = Math.max(this.shake, 3);
            this.award(50, 'Бах!', false, '#ffb35a');
            this.emit('smash');
          } else if (r.invuln <= 0) this.crash('npc');
          else n.vx += Math.sign(dx) * 60;
        }
      }
    }
  }

  collideObj(r, o, prevY) {
    const dx = r.x - o.x, dy = r.y - o.y;
    switch (o.type) {
      case 'tree':
      case 'rock':
      case 'stump': {
        if (r.crashed > 0) return;
        const rr = o.r + FOOT_R;
        if (dx * dx + dy * dy < rr * rr && r.z < o.h * (o.type === 'tree' ? 0.85 : 1)) {
          if (this.boosted && o.type !== 'tree') this.smash(o);
          else if (r.invuln <= 0) this.crash('hit', o);
        }
        return;
      }
      case 'drift':
        if (r.z < 4 && r.crashed <= 0 && inEllipse(r.x, r.y, o.x, o.y, o.rx, o.ry, 0)) {
          if (this.boosted) this.smash(o);
          else r.inDrift = true;
        }
        return;
      case 'rail': {
        if (r.crashed > 0 || r.air || r.z > 2) return;
        const inY = r.y > o.y - 4 && r.y < o.y + o.len;
        const adx = Math.abs(dx);
        if (r.railBump === o.id) {
          if (!inY || adx > o.hw + 14) r.railBump = null;
          return;
        }
        if (!inY) return;
        const aligned = Math.abs(Math.sin(r.ang)) < 0.45 && r.speed > 50;
        if (aligned && adx < o.hw + 11 && r.y < o.y + o.len - 24) {
          this.startGrind(o);
        } else if (adx < o.hw + 4) {
          // Crossing it sideways: a small bump, no crash.
          r.railBump = o.id;
          r.speed *= 0.82;
          this.shake = Math.max(this.shake, 1.5);
          for (let i = 0; i < 6; i++) this.puff(r.x, r.y, 0, 0, 60);
          this.emit('land');
        }
        return;
      }
      case 'kicker':
        if (!r.air && r.crashed <= 0 && Math.abs(dx) < o.w / 2 && Math.abs(dy) < o.l / 2 && r.speed > 60) {
          this.takeoff(190 + r.speed * 0.62, 'kicker');
        }
        return;
      case 'item':
        if (!o.taken && r.crashed <= 0 && dx * dx + dy * dy < (o.r + 12) ** 2 && r.z < 50) {
          o.taken = true;
          this.world.taken.add(o.id);
          this.stats.items++;
          const jager = o.kind === 'jager';
          this.award(jager ? 200 : 25, jager ? 'Єгер!' : '', false, jager ? '#ffb35a' : '#bfe6ff');
          for (let i = 0; i < (jager ? 18 : 7); i++) {
            const a = this.rnd() * Math.PI * 2, s = 40 + this.rnd() * 80;
            this.particles.add(o.x, o.y, 12, Math.cos(a) * s, Math.sin(a) * s, 30, 0.6, 2.5, jager ? P_GOLD : P_SPARK);
          }
          this.emit('pickup');
          if (jager) this.startJager();
        }
        return;
      case 'gate':
        if (o.passed || o.missed) return;
        if (prevY < o.y && r.y >= o.y) {
          if (Math.abs(dx) < o.hw && r.crashed <= 0) {
            o.passed = true;
            this.stats.gates++;
            this.award(100, 'Ворота!', true, o.col ? '#8fc1ff' : '#ff9b93');
            for (let i = 0; i < 10; i++) {
              const a = this.rnd() * Math.PI * 2;
              this.particles.add(o.x + Math.cos(a) * o.hw * 0.6, o.y - 20, 10, Math.cos(a) * 60, Math.sin(a) * 40, 40, 0.7, 2.5, P_SPARK);
            }
            this.emit('gate');
          } else if (Math.abs(dx) < 260) {
            o.missed = true;
          }
        }
        return;
      default:
    }
  }

  updateWorld() {
    const camL = this.cam.x - this.viewW / 2, camT = this.cam.y;
    this.world.ensure(camL - 160, camT - 200, camL + this.viewW + 160, camT + this.viewH + 400);
    this.world.cull(camL - 1600, camT - 1400, camL + this.viewW + 1600, camT + this.viewH + 1800);
  }

  updateNPCs(dt) {
    const camL = this.cam.x - this.viewW / 2, camT = this.cam.y;
    if (this.phase === 'run' && this.distance > 150) {
      this.npcT -= dt;
      const diff = clamp(this.distance / 4000, 0, 1);
      if (this.npcT <= 0) {
        this.npcT = 3.5 + this.rnd() * 4 - diff * 2;
        if (this.npcs.length < 1 + Math.floor(diff * 4)) {
          const side = this.rnd() < 0.5 ? -1 : 1;
          const pal = Math.floor(this.rnd() * 4);
          this.npcs.push({
            x: this.cam.x + (this.rnd() - 0.5) * this.viewW * 0.8,
            y: camT + this.viewH + 80,
            vx: side * (40 + this.rnd() * 60), vy: 120 + this.rnd() * 90,
            amp: 50 + this.rnd() * 70, ph: this.rnd() * 6, side,
            kind: this.rnd() < 0.5 ? 'ski' : 'board', pal, down: 0, tumbleDir: 1, t: 0, ang: 0, lean: 0
          });
        }
      }
    }
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      n.t += dt;
      if (n.down > 0) {
        n.down -= dt;
        const k = Math.exp(-3 * dt);
        n.vx *= k; n.vy *= k;
        if (n.down <= 0) { n.vy = 60; }
      } else {
        // Gentle slalom while drifting across the slope.
        const tvx = n.side * 35 + Math.sin(n.t * 1.1 + n.ph) * n.amp;
        n.vx += (tvx - n.vx) * damp(2, dt);
        n.vy += (150 - n.vy) * damp(0.8, dt);
        // Steer clear of trees directly ahead.
        const c = this.world.cells.get(Math.floor(n.x / CELL) + ',' + Math.floor(n.y / CELL));
        if (c) {
          for (const o of c.objs) {
            if (!o.hard) continue;
            const dx = n.x - o.x, dy = o.y - n.y;
            if (dy > 0 && dy < 80 && Math.abs(dx) < 26) n.vx += (Math.sign(dx) || 1) * 500 * dt;
          }
        }
        n.ang = Math.atan2(n.vx, n.vy);
        n.lean += (clamp(-(tvx - n.vx) * 0.004, -0.3, 0.3) - n.lean) * damp(6, dt);
      }
      n.x += n.vx * dt;
      n.y += n.vy * dt;
      if (n.y < camT - 400 || n.y > camT + this.viewH + 700 || Math.abs(n.x - this.cam.x) > this.viewW * 1.5) this.npcs.splice(i, 1);
    }
  }

  // ---------------------------------------------------------------- snowballs
  updateBalls(dt) {
    const r = this.rider;
    if (this.phase === 'run' && this.distance > BALL_START_M) {
      this.ballT -= dt;
      if (this.ballT <= 0) {
        const diff = clamp((this.distance - BALL_START_M) / 3400, 0, 1);
        this.ballT = 9 + this.rnd() * 7 - diff * 4.5;
        if (this.balls.length < 2) this.spawnBall();
      }
    }
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      if (b.warn > 0) {
        // Waiting just above the top edge while the warning arrow shows.
        b.warn -= dt;
        b.y = this.cam.y - b.r - 50;
        if (b.warn <= 0) {
          const [, vy] = this.velocity();
          b.vy = clamp(Math.max(vy, 0) + 240, 380, 900);
          this.emit('roll');
        }
        continue;
      }
      if (b.y < r.y) {
        // Gathers speed downhill: always noticeably faster than the rider until it passes.
        const [, vy] = this.velocity();
        b.vy = Math.min(900, Math.max(b.vy + 120 * dt, Math.max(vy, 0) + 170));
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += (b.vy * dt) / b.r;
      const pts = b.track.pts, last = pts[pts.length - 1];
      if (!last || b.y - last.y > 8) pts.push({ x: b.x, y: b.y });
      if (this.rnd() < 0.25) this.puff(b.x + (this.rnd() - 0.5) * b.r, b.y, b.vx * 0.2, b.vy * 0.15, 30, 1.5 + this.rnd() * 2);
      if (this.ballHits(b)) {
        this.breakBall(i);
        continue;
      }
      for (const n of this.npcs) {
        if (n.down <= 0 && (n.x - b.x) ** 2 + (n.y - b.y) ** 2 < (b.r + 8) ** 2) {
          n.down = 2.2;
          n.tumbleDir = Math.sign(n.x - b.x) || 1;
        }
      }
      if (this.phase === 'run' && r.crashed <= 0) {
        const dx = r.x - b.x, dy = r.y - b.y;
        if (dx * dx + dy * dy < (b.r + FOOT_R) ** 2 && r.z < b.r * 1.7) {
          if (this.boosted) {
            this.breakBall(i);
            this.award(50, 'Бах!', false, '#ffb35a');
            continue;
          }
          if (r.invuln <= 0) {
            this.crash('ball', null, 'Сніжка!');
            this.breakBall(i);
            continue;
          }
        }
      }
      if (b.y > this.cam.y + this.viewH + 300) {
        b.track.done = true;
        this.balls.splice(i, 1);
      }
    }
  }

  ballHits(b) {
    const cx = Math.floor(b.x / CELL), cy = Math.floor(b.y / CELL);
    for (let j = cy - 1; j <= cy + 1; j++) {
      for (let i = cx - 1; i <= cx + 1; i++) {
        const c = this.world.cells.get(i + ',' + j);
        if (!c) continue;
        for (const o of c.objs) {
          if (!o.hard) continue;
          const rr = o.r + b.r * 0.8;
          if ((o.x - b.x) ** 2 + (o.y - b.y) ** 2 < rr * rr) return true;
        }
      }
    }
    return false;
  }

  spawnBall(warn = 1.2, x = null) {
    const r = this.rider;
    const [vx] = this.velocity();
    const bx = x ?? r.x + clamp(vx * 1.2, -150, 150) + (this.rnd() - 0.5) * 100;
    const b = {
      type: 'ball', x: bx, y: this.cam.y - 80, vx: (this.rnd() - 0.5) * 40, vy: 0,
      r: 17 + this.rnd() * 6, rot: this.rnd() * 6, warn, warnMax: warn, track: { pts: [], done: false }
    };
    b.track.w = b.r;
    this.balls.push(b);
    this.ballTracks.push(b.track);
    this.emit('warn');
    return b;
  }

  breakBall(i) {
    const b = this.balls[i];
    this.balls.splice(i, 1);
    b.track.done = true;
    for (let k = 0; k < 20; k++) this.puff(b.x, b.y - b.r * 0.6, b.vx * 0.2, b.vy * 0.25, 180, 2.5 + this.rnd() * 4);
    for (let k = 0; k < 4; k++) {
      this.particles.add(b.x + (this.rnd() - 0.5) * b.r, b.y, b.r * 0.6, (this.rnd() - 0.5) * 90, b.vy * 0.2, 50, 0.5, 6 + this.rnd() * 5, P_CLOUD);
    }
    this.emit('smash');
  }

  // ---------------------------------------------------------------- deer
  updateDeer(dt) {
    const r = this.rider;
    if (this.phase === 'run' && this.distance > DEER_START_M) {
      this.deerT -= dt;
      if (this.deerT <= 0) {
        const diff = clamp((this.distance - DEER_START_M) / 3700, 0, 1);
        this.deerT = 11 + this.rnd() * 9 - diff * 5;
        if (this.deer.length < 1) this.spawnDeer();
      }
    }
    for (let i = this.deer.length - 1; i >= 0; i--) {
      const d = this.deer[i];
      d.t += dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      const prevPh = d.ph;
      d.ph = (d.ph + dt * d.hop) % 1;
      d.z = Math.sin(d.ph * Math.PI) * 11;
      if (d.ph < prevPh) {
        // Landed a bound: a little snow puff.
        for (let k = 0; k < 5; k++) this.puff(d.x, d.y, -d.vx * 0.2, 0, 50, 1.5 + this.rnd() * 2);
      }
      if (this.phase === 'run' && r.crashed <= 0 && !d.hit) {
        const dx = r.x - d.x, dy = r.y - d.y;
        if (Math.abs(dx) < 19 && Math.abs(dy) < 11) {
          if (r.z >= d.z + 18) {
            if (!d.cleared && r.air) {
              d.cleared = true;
              this.stats.deer++;
              this.award(300, 'Через оленя!', true, '#ffd84a');
              this.emit('trick');
            }
          } else if (!d.cleared && r.invuln <= 0) {
            d.hit = true;
            d.vx *= 1.7;
            this.crash('hit', d, 'Олень!');
          }
        }
      }
      const away = (d.x - this.cam.x) * Math.sign(d.vx);
      if ((away > this.viewW * 0.9 && d.t > 1) || d.y < this.cam.y - 300) this.deer.splice(i, 1);
    }
  }

  spawnDeer(side = null, aheadT = null) {
    const r = this.rider;
    const [vx, vy] = this.velocity();
    side = side ?? (this.rnd() < 0.5 ? -1 : 1);
    // Aim to cross the rider's line about T seconds from now. On wide screens
    // the deer starts further out, so it may begin below the visible area;
    // it is always on screen for >1 s before it reaches the rider's line.
    let T = aheadT ?? 1.5 + this.rnd() * 0.8;
    const x0 = this.cam.x + side * (this.viewW / 2 + 40);
    const dist = Math.abs(x0 - (r.x + clamp(vx, -200, 200) * T));
    const speed = clamp(dist / T, 120, 300);
    T = dist / speed;
    const ahead = clamp(Math.max(vy, 0) * T, 200, 900);
    const d = { type: 'deer', x: x0, y: r.y + ahead, vx: -side * speed, vy: 12, z: 0, ph: 0, hop: 2.3, t: 0, r: 14, hit: false, cleared: false };
    this.deer.push(d);
    return d;
  }

  updateAvalanche(dt) {
    const av = this.av, r = this.rider;
    const d = this.distance;
    if (!av.active) {
      if (this.phase === 'run') {
        if (!av.warned && d > AV_START_M - 120) {
          av.warned = true;
          this.popup('Чути гуркіт згори…', '', '#ffe2a8', { screen: true, life: 2.4 });
        }
        if (d >= AV_START_M) {
          av.active = true;
          av.t = 0;
          av.y = r.y - AV_MAX_GAP;
          av.speed = 250;
          this.popup('ЛАВИНА!', 'Не зупиняйся!', '#ff6b5e', { screen: true, big: true, life: 2.6 });
        }
      }
      this.rumble = av.warned ? 0.12 : 0;
      return;
    }
    av.t += dt;
    if (this.phase === 'run') {
      av.speed = Math.min(800, 250 + 2.4 * av.t);
      av.y += av.speed * dt;
      if (r.y - av.y > AV_MAX_GAP) av.y = r.y - AV_MAX_GAP;
      if (r.y - av.y < 8) {
        this.phase = 'dying';
        this.dieT = 0;
        r.air = false;
        r.grind = null;
        this.jager.t = 0;
        this.ghosts.length = 0;
        this.shake = 14;
        this.emit('gameover');
      }
    } else {
      av.y += av.speed * 0.9 * dt;
    }
    const prox = this.phase === 'run' ? this.avProximity : 1;
    this.rumble = clamp(0.15 + 0.85 * Math.pow(prox, 1.5), 0, 1);
    if (this.phase !== 'dead') this.shake = Math.max(this.shake, Math.pow(prox, 3) * 7);

    // Chunks of snow flung ahead of the front, only when it's on screen.
    const camT = this.cam.y;
    if (av.y > camT - 80) {
      av.emitAcc += dt * 40;
      while (av.emitAcc >= 1) {
        av.emitAcc -= 1;
        const x = this.cam.x + (this.rnd() - 0.5) * (this.viewW + 80);
        this.particles.add(x, av.y + this.rnd() * 20, 10 + this.rnd() * 30, (this.rnd() - 0.5) * 80,
          av.speed * 0.6 + 60 + this.rnd() * 140, 80 + this.rnd() * 140, 0.5 + this.rnd() * 0.4, 4 + this.rnd() * 7, P_CLOUD);
      }
    }
  }

  updateCamera(dt) {
    const r = this.rider;
    const [vx] = this.velocity();
    const tx = r.x + clamp(vx * 0.3, -this.viewW * 0.2, this.viewW * 0.2);
    this.cam.x += (tx - this.cam.x) * damp(3.5, dt);
    this.cam.y += (this.camTargetY() - this.cam.y) * damp(9, dt);
  }

  updateFx(dt) {
    this.particles.update(dt);
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.t += dt;
      if (p.t > p.life) this.popups.splice(i, 1);
    }
    this.shake = Math.max(0, this.shake - dt * 14);
    // Trim the board trail behind the camera.
    const t = this.trail;
    let k = 0;
    while (k < t.length && (t[k] === null || t[k].y < this.cam.y - 80)) k++;
    if (k > 0) t.splice(0, k);
    // Snowball tracks.
    for (let i = this.ballTracks.length - 1; i >= 0; i--) {
      const tr = this.ballTracks[i];
      let n = 0;
      while (n < tr.pts.length && tr.pts[n].y < this.cam.y - 80) n++;
      if (n > 0) tr.pts.splice(0, n);
      if (tr.done && tr.pts.length < 2) this.ballTracks.splice(i, 1);
    }
    // Carve/wind sound level.
    const r = this.rider;
    let carve = 0;
    if (this.phase === 'run') {
      const sp = clamp(Math.hypot(...this.velocity()) / this.vmax(), 0, 1.2);
      if (r.air) carve = sp * 0.35;
      else if (r.crashed <= 0) carve = clamp(sp * 0.45 + r.carve * 0.6, 0, 1);
    }
    this.carveLevel += (carve - this.carveLevel) * damp(10, dt);
  }

  // ---------------------------------------------------------------- debug
  debugTeleport(m) {
    const r = this.rider;
    r.y = this.startY + m * UPM;
    this.maxY = r.y;
    r.invuln = 1;
    this.trail.length = 0;
    this.snapCamera();
    this.updateWorld();
    this.clearAround(r.x, r.y - 40, 120, 200);
  }

  clearAround(x, y, hw, len) {
    this.world.each(x - hw - CELL, y - CELL, x + hw + CELL, y + len + CELL, (c) => {
      c.objs = c.objs.filter((o) => !(o.x > x - hw && o.x < x + hw && o.y > y && o.y < y + len));
    });
  }

  debugKicker(dist = 140) {
    const r = this.rider;
    this.clearAround(r.x, r.y + 10, 110, dist + 500);
    const c = this.world.cell(Math.floor(r.x / CELL), Math.floor((r.y + dist) / CELL));
    c.objs.push({ id: 'dbg-k' + this.time, type: 'kicker', x: r.x, y: r.y + dist, w: 74, l: 42, r: 44 });
  }

  debugTree(dist = 120) {
    const r = this.rider;
    this.clearAround(r.x, r.y + 10, 80, dist + 60);
    const c = this.world.cell(Math.floor(r.x / CELL), Math.floor((r.y + dist) / CELL));
    c.objs.push({ id: 'dbg-t' + this.time, type: 'tree', x: r.x, y: r.y + dist, s: 1.2, r: 9, h: 91, v: 0, hard: true });
  }

  debugAvalanche(gapUnits) {
    const av = this.av;
    this.maxY = Math.max(this.maxY, this.startY + AV_START_M * UPM);
    av.warned = true;
    av.active = true;
    av.y = this.rider.y - gapUnits;
    av.speed = Math.max(av.speed, 300);
  }

  debugPlace(o, dist, clearW = 80, clearLen = 120) {
    const r = this.rider;
    this.clearAround(r.x, r.y + 10, clearW, dist + clearLen);
    o.x = r.x + (o.dx || 0);
    o.y = r.y + dist;
    o.id = 'dbg-' + o.type + this.time;
    this.world.cell(Math.floor(o.x / CELL), Math.floor(o.y / CELL)).objs.push(o);
    return o;
  }

  debugJager(dist = 100) {
    return this.debugPlace({ type: 'item', kind: 'jager', r: 12 }, dist);
  }

  debugRock(dist = 120) {
    return this.debugPlace({ type: 'rock', s: 1.1, r: 13, h: 20, v: 0, hard: true }, dist, 80, 60);
  }

  debugRail(dist = 100, len = 260, box = false) {
    return this.debugPlace({ type: 'rail', box, len, hw: box ? 10 : 4.5, h: box ? 9 : 11, r: 20 }, dist, 90, len + 200);
  }

  debugSnowball(dx = 0, warn = 1.2) {
    return this.spawnBall(warn, this.rider.x + dx);
  }

  debugDeer(side = 1, aheadT = 1.6) {
    return this.spawnDeer(side, aheadT);
  }
}

function inEllipse(px, py, cx, cy, rx, ry, rot) {
  let dx = px - cx, dy = py - cy;
  if (rot) {
    const c = Math.cos(-rot), s = Math.sin(-rot);
    const x = dx * c - dy * s;
    dy = dx * s + dy * c;
    dx = x;
  }
  return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) < 1;
}
