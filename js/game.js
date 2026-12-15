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

export class Game {
  constructor(seed, emit = () => {}) {
    this.seed = seed >>> 0;
    this.emit = emit;
    this.rnd = mulberry32(this.seed ^ 0x9e3779b9);
    this.world = new World(this.seed);
    this.particles = new Particles(340);
    this.rider = {
      x: 0, y: 0, z: 0, vz: 0,
      dir: STRAIGHT, ang: 0, speed: 0,
      air: false, avx: 0, avy: 0, airT: 0, jumpKind: '', spin: 0, spinTarget: 0,
      grab: 0, grabbed: false,
      crashed: 0, tumble: 0, tumbleDir: 1, cvx: 0, cvy: 0, invuln: 0,
      rep: 0, lean: 0, tuck: false, brake: false, onIce: false, inDrift: false,
      switchStance: false, walk: 0, ollieCD: 0, sprayAcc: 0, carve: 0, hidden: false
    };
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
    this.stats = { tricks: 0, bestTrick: 0, gates: 0, crashes: 0, items: 0, maxCombo: 0 };
    this.snapCamera();
  }

  // ---------------------------------------------------------------- queries
  get distance() { return Math.max(0, (this.maxY - this.startY) / UPM); }
  get score() { return Math.floor(this.distance) + this.points; }
  get avGap() { return this.av.active ? this.rider.y - this.av.y : Infinity; }
  get avProximity() { return this.av.active ? clamp(1 - this.avGap / AV_MAX_GAP, 0, 1) : 0; }
  vmax() { return 330 + Math.min(220, this.distance * 0.045); }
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
    const mult = combo ? Math.min(this.combo, 5) : 1;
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
      const prevY = r.y;
      if (r.crashed > 0) this.updateCrash(dt);
      else if (r.air) this.updateAir(dt, held);
      else this.updateGround(dt, held);
      this.maxY = Math.max(this.maxY, r.y);
      this.collide(prevY);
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
      const acc = (130 + 0.85 * (tgt - r.speed)) * (r.onIce ? 1.35 : 1) * (r.tuck ? 1.2 : 1);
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
    r.z += r.vz * dt;
    r.airT += dt;
    const hl = held.left && !held.right, hr = held.right && !held.left;
    if (hl || hr) this.queueSpin(hl ? -1 : 1, false);
    const d = r.spinTarget - r.spin, step = SPIN_RATE * dt;
    r.spin += Math.abs(d) <= step ? d : Math.sign(d) * step;
    if (r.grab > 0) r.grab -= dt;
    r.lean += (0 - r.lean) * damp(5, dt);
    if (r.z <= 0 && r.vz < 0) this.land();
  }

  land() {
    const r = this.rider;
    const off = Math.abs(r.spin - r.spinTarget);
    r.air = false;
    r.z = 0;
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
  }

  crash(cause, o = null) {
    const r = this.rider;
    if (r.crashed > 0 || r.invuln > 0 || this.phase !== 'run') return;
    const [vx, vy] = this.velocity();
    r.crashed = 1.3;
    r.tumble = 0;
    r.tumbleDir = vx < -20 ? -1 : vx > 20 ? 1 : (this.rnd() < 0.5 ? -1 : 1);
    if (cause === 'land' || cause === 'npc') {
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
    this.popup(words[Math.floor(this.rnd() * words.length)], '', '#ff8a7a');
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
        for (const o of c.objs) this.collideObj(r, o, prevY);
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
          if (r.invuln <= 0) this.crash('npc');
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
        if (r.crashed > 0 || r.invuln > 0) return;
        const rr = o.r + FOOT_R;
        if (dx * dx + dy * dy < rr * rr && r.z < o.h * (o.type === 'tree' ? 0.85 : 1)) this.crash('hit', o);
        return;
      }
      case 'drift':
        if (r.z < 4 && r.crashed <= 0 && inEllipse(r.x, r.y, o.x, o.y, o.rx, o.ry, 0)) r.inDrift = true;
        return;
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
          const cocoa = o.kind === 'cocoa';
          this.award(cocoa ? 200 : 25, cocoa ? 'Какао!' : '', false, cocoa ? '#ffcf8a' : '#bfe6ff');
          for (let i = 0; i < (cocoa ? 14 : 7); i++) {
            const a = this.rnd() * Math.PI * 2, s = 40 + this.rnd() * 80;
            this.particles.add(o.x, o.y, 12, Math.cos(a) * s, Math.sin(a) * s, 30, 0.6, 2.5, cocoa ? P_GOLD : P_SPARK);
          }
          this.emit('pickup');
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
