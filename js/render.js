// All drawing: procedural flat-vector slope, rider, obstacles, avalanche, HUD, screens.

import { clamp, TAU } from './util.js';
import { UPM } from './world.js';
import { AV_MAX_GAP } from './game.js';
import { P_SNOW, P_SPARK, P_CLOUD, P_GOLD } from './particles.js';

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SNOW = '#edf3fa';
const SHADOW = 'rgba(56, 86, 140, 0.17)';
const TREE_PAL = [
  ['#1d5646', '#2e7a5f', '#45a07a'],
  ['#1b4b52', '#2a6b6e', '#3f8f8c'],
  ['#265c3b', '#387e4f', '#55a066']
];
const ROCK_SHAPES = [
  [[-1, 0], [-0.9, -0.5], [-0.45, -0.95], [0.15, -1], [0.7, -0.62], [1, 0]],
  [[-1, 0], [-0.75, -0.7], [-0.15, -0.85], [0.35, -1], [0.85, -0.45], [1, 0]],
  [[-1, 0], [-0.95, -0.35], [-0.55, -0.8], [0.05, -0.7], [0.55, -0.95], [1, -0.3], [0.95, 0]]
];
const RIDER_PAL = {
  jacket: '#ff6a3d', shade: '#d64b24', stripe: '#ffe0d2', pants: '#26345a', glove: '#1e2440',
  hat: '#16b3a2', pom: '#ffffff', skin: '#f3c6a0', goggle: '#1c2440', lens: '#8fdcff',
  board: '#ffd23f', boardEdge: '#253049', boardArt: '#ff6a3d'
};
const NPC_PAL = [
  { jacket: '#7b5cff', shade: '#5a3fd6', stripe: '#e3dcff', pants: '#2b2b3d', glove: '#222', hat: '#ffcc33', pom: '#fff', skin: '#e9b48e', goggle: '#222a3a', lens: '#ffd27f', board: '#4fd1c5', boardEdge: '#1d2b36', boardArt: '#ffffff' },
  { jacket: '#22a06b', shade: '#17804f', stripe: '#d7ffe9', pants: '#3a2f2a', glove: '#222', hat: '#e8484a', pom: '#fff', skin: '#f1c9a5', goggle: '#222a3a', lens: '#9fe7ff', board: '#e8484a', boardEdge: '#2b1d1d', boardArt: '#ffffff' },
  { jacket: '#e2468a', shade: '#bb2c6a', stripe: '#ffe1ef', pants: '#23314f', glove: '#222', hat: '#2c8fe8', pom: '#fff', skin: '#c98d68', goggle: '#222a3a', lens: '#ffb3d9', board: '#2c8fe8', boardEdge: '#1b2638', boardArt: '#ffffff' },
  { jacket: '#2c8fe8', shade: '#1d6fc0', stripe: '#dcefff', pants: '#3c3c46', glove: '#222', hat: '#ff8a3d', pom: '#fff', skin: '#f3c6a0', goggle: '#222a3a', lens: '#ffe08a', board: '#ffffff', boardEdge: '#1b2638', boardArt: '#2c8fe8' }
];

function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function ellipse(ctx, x, y, rx, ry, rot = 0) {
  ctx.moveTo(x + rx * Math.cos(rot), y + rx * Math.sin(rot));
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.flakes = [];
    for (let i = 0; i < 46; i++) {
      this.flakes.push({ x: Math.random(), y: Math.random(), s: 0.5 + Math.random() * 1.2, ph: Math.random() * TAU });
    }
    this.lastCam = null;
    this.list = [];
    this.touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.resize();
  }

  resize() {
    const c = this.canvas;
    const w = Math.max(1, c.clientWidth || window.innerWidth);
    const h = Math.max(1, c.clientHeight || window.innerHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (c.width !== bw) c.width = bw;
    if (c.height !== bh) c.height = bh;
    // World units visible: at least ~460 wide and ~640 tall.
    this.scale = Math.min(w / 460, h / 640);
    this.viewW = w / this.scale;
    this.viewH = h / this.scale;
    this.ui = clamp(Math.min(w / 480, h / 560), 0.82, 1.3);
    this.touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  }

  // ======================================================================
  draw(game, ui) {
    const ctx = this.ctx;
    const s = this.scale * this.dpr;
    const camL = game.cam.x - this.viewW / 2, camT = game.cam.y;
    let sx = 0, sy = 0;
    if (game.shake > 0.05) {
      sx = (Math.random() * 2 - 1) * game.shake;
      sy = (Math.random() * 2 - 1) * game.shake;
    }
    const L = camL - sx, T = camT - sy;
    ctx.setTransform(s, 0, 0, s, -L * s, -T * s);
    ctx.fillStyle = SNOW;
    ctx.fillRect(L - 20, T - 20, this.viewW + 40, this.viewH + 40);

    const vx0 = L - 40, vx1 = L + this.viewW + 40, vy0 = T - 40, vy1 = T + this.viewH + 130;
    const t = game.time;
    this.drawGround(ctx, game, vx0, vy0, vx1, vy1, t);
    this.drawTrail(ctx, game.trail);

    // Depth-sorted sprites.
    const list = this.list;
    list.length = 0;
    game.world.each(vx0, vy0, vx1, vy1, (c) => {
      for (const o of c.objs) {
        if (o.x > vx0 - 60 && o.x < vx1 + 60 && o.y > vy0 && o.y < vy1 && !(o.type === 'item' && o.taken)) list.push(o);
      }
    });
    for (const n of game.npcs) if (n.y > vy0 && n.y < vy1) list.push(n);
    const rider = game.rider;
    if (!rider.hidden) list.push(rider);
    list.sort((a, b) => a.y - b.y);
    for (const o of list) {
      if (o === rider) this.drawRider(ctx, game, rider, t);
      else if (o.kind === 'ski' || o.kind === 'board') this.drawNPC(ctx, o);
      else this.drawObj(ctx, o, t);
    }

    this.drawParticles(ctx, game.particles);
    if (game.av.active) this.drawAvalanche(ctx, game.av, L, T, this.viewW, this.viewH, t);

    // ---- screen space ----
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawSnowfall(ctx, game);
    this.drawDanger(ctx, game, t);
    this.drawPopups(ctx, game, camL, camT);
    if (ui.state === 'playing' || ui.state === 'paused') this.drawHUD(ctx, game, ui);
    if (ui.state === 'title') this.drawTitle(ctx, game, ui);
    else if (ui.state === 'paused') this.drawPause(ctx, ui);
    else if (ui.state === 'over') this.drawOver(ctx, game, ui);
  }

  // ---------------------------------------------------------------- ground
  drawGround(ctx, game, x0, y0, x1, y1, t) {
    // Soft mogul shading + wind ripples + sparkles.
    ctx.fillStyle = 'rgba(198, 214, 236, 0.2)';
    ctx.beginPath();
    game.world.each(x0, y0, x1, y1, (c) => {
      for (let i = 0; i < c.deco.length; i += 6) {
        const d = c.deco[i];
        ellipse(ctx, d.x, d.y, d.w * 4.2, d.w * 1.3);
      }
    });
    ctx.fill();

    ctx.strokeStyle = 'rgba(132, 162, 205, 0.32)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const sparks = [];
    game.world.each(x0, y0, x1, y1, (c) => {
      for (const d of c.deco) {
        if (d.x < x0 || d.x > x1 || d.y < y0 || d.y > y1) continue;
        if (d.k === 0) {
          ctx.moveTo(d.x - d.w / 2, d.y);
          ctx.quadraticCurveTo(d.x, d.y - d.w * 0.2, d.x + d.w / 2, d.y + 1);
        } else sparks.push(d);
      }
    });
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    for (const d of sparks) {
      const tw = Math.sin(t * 2.5 + d.x * 0.37 + d.y * 0.11);
      if (tw > 0.55) {
        const r = 1 + (tw - 0.55) * 4;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y - r * 1.6); ctx.lineTo(d.x + r * 0.4, d.y); ctx.lineTo(d.x, d.y + r * 1.6); ctx.lineTo(d.x - r * 0.4, d.y);
        ctx.moveTo(d.x - r * 1.6, d.y); ctx.lineTo(d.x, d.y - r * 0.4); ctx.lineTo(d.x + r * 1.6, d.y); ctx.lineTo(d.x, d.y + r * 0.4);
        ctx.fill();
      }
    }

    // Ice patches.
    game.world.each(x0, y0, x1, y1, (c) => {
      for (const g of c.ground) {
        if (g.x + g.rx < x0 || g.x - g.rx > x1 || g.y + g.ry < y0 || g.y - g.ry > y1) continue;
        ctx.save();
        ctx.translate(g.x, g.y);
        ctx.rotate(g.rot);
        ctx.beginPath();
        ellipse(ctx, 0, 0, g.rx, g.ry);
        ctx.fillStyle = 'rgba(150, 208, 238, 0.7)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(105, 170, 220, 0.75)';
        ctx.stroke();
        ctx.beginPath();
        ellipse(ctx, -g.rx * 0.12, -g.ry * 0.1, g.rx * 0.72, g.ry * 0.55);
        ctx.fillStyle = 'rgba(205, 238, 252, 0.55)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-g.rx * 0.5, -g.ry * 0.2); ctx.lineTo(-g.rx * 0.2, -g.ry * 0.45);
        ctx.moveTo(-g.rx * 0.1, g.ry * 0.25); ctx.lineTo(g.rx * 0.35, -g.ry * 0.25);
        ctx.moveTo(g.rx * 0.45, g.ry * 0.3); ctx.lineTo(g.rx * 0.6, g.ry * 0.05);
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  drawTrail(ctx, trail) {
    if (trail.length < 2) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const pass = (style, width, ox, oy) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.beginPath();
      let pen = false;
      for (const p of trail) {
        if (!p) { pen = false; continue; }
        if (!pen) { ctx.moveTo(p.x + ox, p.y + oy); pen = true; } else ctx.lineTo(p.x + ox, p.y + oy);
      }
      ctx.stroke();
    };
    pass('rgba(128, 160, 205, 0.42)', 5, 0.8, 0.6);
    pass('rgba(255, 255, 255, 0.7)', 1.3, -1.4, -0.8);
  }

  // ---------------------------------------------------------------- objects
  drawObj(ctx, o, t) {
    switch (o.type) {
      case 'tree': return this.drawTree(ctx, o);
      case 'rock': return this.drawRock(ctx, o);
      case 'stump': return this.drawStump(ctx, o);
      case 'drift': return this.drawDrift(ctx, o);
      case 'kicker': return this.drawKicker(ctx, o);
      case 'gate': return this.drawGate(ctx, o, t);
      case 'item': return o.kind === 'cocoa' ? this.drawCocoa(ctx, o, t) : this.drawFlake(ctx, o, t);
      default:
    }
  }

  drawTree(ctx, o) {
    const { x, y, s } = o;
    const pal = TREE_PAL[o.v];
    ctx.fillStyle = SHADOW;
    ctx.beginPath();
    ellipse(ctx, x + 14 * s, y + 2, 26 * s, 7 * s, 0.08);
    ctx.fill();
    ctx.fillStyle = '#6a4632';
    ctx.fillRect(x - 3 * s, y - 12 * s, 6 * s, 12 * s);
    ctx.fillStyle = '#4e3224';
    ctx.fillRect(x, y - 12 * s, 3 * s, 12 * s);
    for (let i = 0; i < 3; i++) {
      const by = y - 9 * s - i * 19 * s;
      const w = (27 - i * 7) * s;
      const h = (30 - i * 2) * s;
      const ty = by - h;
      // lit (left) and shaded (right) halves
      ctx.fillStyle = pal[1];
      ctx.beginPath();
      ctx.moveTo(x, ty); ctx.lineTo(x - w, by); ctx.lineTo(x - w * 0.5, by + 2 * s); ctx.lineTo(x, by + 1 * s);
      ctx.fill();
      ctx.fillStyle = pal[0];
      ctx.beginPath();
      ctx.moveTo(x, ty); ctx.lineTo(x + w, by); ctx.lineTo(x + w * 0.5, by + 2 * s); ctx.lineTo(x, by + 1 * s);
      ctx.fill();
      // highlight edge
      ctx.strokeStyle = pal[2];
      ctx.lineWidth = 1.4 * s;
      ctx.beginPath();
      ctx.moveTo(x - 1, ty + 2 * s); ctx.lineTo(x - w * 0.82, by - 1 * s);
      ctx.stroke();
      // snow drape
      const sy = ty + h * 0.5, sw = w * 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(x, ty - 0.5);
      ctx.lineTo(x + sw, sy);
      ctx.quadraticCurveTo(x + sw * 0.6, sy - 3 * s, x + sw * 0.35, sy + 1.5 * s);
      ctx.quadraticCurveTo(x + sw * 0.05, sy - 2 * s, x - sw * 0.2, sy + 2 * s);
      ctx.quadraticCurveTo(x - sw * 0.55, sy - 2 * s, x - sw, sy);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(170, 195, 230, 0.7)';
      ctx.beginPath();
      ctx.moveTo(x + 1, ty + 2);
      ctx.lineTo(x + sw, sy);
      ctx.quadraticCurveTo(x + sw * 0.6, sy - 3 * s, x + sw * 0.35, sy + 1.5 * s);
      ctx.lineTo(x + 1, sy - 3 * s);
      ctx.fill();
    }
  }

  drawRock(ctx, o) {
    const { x, y, s } = o;
    const w = 15 * s, h = 17 * s;
    const pts = ROCK_SHAPES[o.v];
    ctx.fillStyle = SHADOW;
    ctx.beginPath();
    ellipse(ctx, x + 6 * s, y + 1, w * 1.2, 5 * s);
    ctx.fill();
    ctx.fillStyle = '#626c7c';
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * w, y + py * h) : ctx.moveTo(x + px * w, y + py * h)));
    ctx.fill();
    // lit facet
    ctx.fillStyle = '#8f9bab';
    ctx.beginPath();
    ctx.moveTo(x + pts[0][0] * w, y);
    for (let i = 1; i < pts.length - 2; i++) ctx.lineTo(x + pts[i][0] * w, y + pts[i][1] * h);
    ctx.lineTo(x + 0.05 * w, y - 0.3 * h);
    ctx.lineTo(x - 0.2 * w, y);
    ctx.fill();
    // snow cap
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    const a = pts[1], b = pts[2], c = pts[3];
    ctx.moveTo(x + a[0] * w, y + a[1] * h);
    ctx.lineTo(x + b[0] * w, y + b[1] * h - 1.5);
    ctx.lineTo(x + c[0] * w, y + c[1] * h - 1.5);
    ctx.lineTo(x + (c[0] + 0.15) * w, y + (c[1] + 0.25) * h);
    ctx.quadraticCurveTo(x + b[0] * w, y + (b[1] + 0.35) * h, x + a[0] * w, y + a[1] * h);
    ctx.fill();
  }

  drawStump(ctx, o) {
    const { x, y } = o;
    const s = o.s;
    ctx.fillStyle = SHADOW;
    ctx.beginPath();
    ellipse(ctx, x + 6 * s, y + 1, 13 * s, 4 * s);
    ctx.fill();
    ctx.fillStyle = '#7a4c30';
    ctx.beginPath();
    rr(ctx, x - 8 * s, y - 13 * s, 16 * s, 13 * s, 2);
    ctx.fill();
    ctx.fillStyle = '#5c3622';
    ctx.fillRect(x + 2 * s, y - 13 * s, 5 * s, 12 * s);
    ctx.fillStyle = '#d9a776';
    ctx.beginPath();
    ellipse(ctx, x, y - 13 * s, 8 * s, 3.4 * s);
    ctx.fill();
    ctx.strokeStyle = '#b07a4c';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ellipse(ctx, x, y - 13 * s, 4.5 * s, 1.8 * s);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ellipse(ctx, x - 3 * s, y - 13.6 * s, 4.5 * s, 2 * s);
    ctx.fill();
  }

  drawDrift(ctx, o) {
    const { x, y, rx, ry } = o;
    ctx.fillStyle = 'rgba(120, 150, 200, 0.28)';
    ctx.beginPath();
    ellipse(ctx, x + rx * 0.12, y + ry * 0.35, rx * 1.02, ry);
    ctx.fill();
    ctx.fillStyle = '#d4e1f0';
    ctx.beginPath();
    ellipse(ctx, x, y, rx, ry);
    ctx.fill();
    ctx.fillStyle = '#fbfdff';
    ctx.beginPath();
    ellipse(ctx, x - rx * 0.12, y - ry * 0.3, rx * 0.85, ry * 0.72);
    ctx.fill();
    ctx.strokeStyle = 'rgba(150, 178, 215, 0.6)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - rx * 0.5, y - ry * 0.1);
    ctx.quadraticCurveTo(x - rx * 0.1, y - ry * 0.55, x + rx * 0.35, y - ry * 0.05);
    ctx.stroke();
  }

  drawKicker(ctx, o) {
    const { x, y, w, l } = o;
    const H = 13;
    const top = y - l / 2, lip = y + l / 2;
    ctx.fillStyle = 'rgba(56, 86, 140, 0.22)';
    ctx.beginPath();
    ellipse(ctx, x + 8, lip + 6, w * 0.58, 9);
    ctx.fill();
    // front wall of the lip
    ctx.fillStyle = '#b9cde4';
    ctx.beginPath();
    ctx.moveTo(x - w / 2, lip - H);
    ctx.lineTo(x + w / 2, lip - H);
    ctx.lineTo(x + w / 2 + 2, lip);
    ctx.lineTo(x - w / 2 - 2, lip);
    ctx.fill();
    // side wall (shaded)
    ctx.fillStyle = '#c9d9ec';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.38, top);
    ctx.lineTo(x + w / 2 + 2, lip);
    ctx.lineTo(x + w / 2, lip - H);
    ctx.fill();
    // ramp surface
    const g = ctx.createLinearGradient(0, top, 0, lip - H);
    g.addColorStop(0, '#e6eef8');
    g.addColorStop(1, '#ffffff');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - w * 0.38, top);
    ctx.lineTo(x + w * 0.38, top);
    ctx.lineTo(x + w / 2, lip - H);
    ctx.lineTo(x - w / 2, lip - H);
    ctx.closePath();
    ctx.fill();
    // groomed lines
    ctx.strokeStyle = 'rgba(140, 170, 210, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) {
      ctx.moveTo(x + i * w * 0.08, top + 3);
      ctx.lineTo(x + i * w * 0.1, lip - H - 2);
    }
    ctx.stroke();
    // lip edge
    ctx.strokeStyle = '#ff8a3d';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + 2, lip - H);
    ctx.lineTo(x + w / 2 - 2, lip - H);
    ctx.stroke();
    // marker sticks
    for (const sx of [-1, 1]) {
      const px = x + sx * (w / 2 + 5);
      ctx.strokeStyle = '#2b3550';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(px, lip);
      ctx.lineTo(px, lip - 22);
      ctx.stroke();
      ctx.fillStyle = '#ff8a3d';
      ctx.beginPath();
      ctx.moveTo(px, lip - 22);
      ctx.lineTo(px + sx * 9, lip - 19);
      ctx.lineTo(px, lip - 15);
      ctx.fill();
    }
  }

  drawGate(ctx, o, t) {
    const col = o.col ? '#2f6fe0' : '#e8484a';
    const alpha = o.missed ? 0.4 : 1;
    ctx.globalAlpha = alpha;
    for (const sx of [-1, 1]) {
      const px = o.x + sx * o.hw;
      ctx.strokeStyle = SHADOW;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(px, o.y);
      ctx.lineTo(px + 14, o.y + 4);
      ctx.stroke();
      ctx.strokeStyle = '#2b3550';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, o.y);
      ctx.lineTo(px, o.y - 36);
      ctx.stroke();
      const wave = Math.sin(t * 6 + px * 0.1) * 1.5;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(px, o.y - 36);
      ctx.quadraticCurveTo(px - sx * 8, o.y - 34 + wave, px - sx * 17, o.y - 31 + wave);
      ctx.quadraticCurveTo(px - sx * 8, o.y - 28 - wave, px, o.y - 24);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.moveTo(px, o.y - 36);
      ctx.lineTo(px - sx * 9, o.y - 33 + wave);
      ctx.lineTo(px, o.y - 31);
      ctx.fill();
    }
    if (o.passed) {
      ctx.fillStyle = 'rgba(255, 216, 74, 0.9)';
      ctx.beginPath();
      ellipse(ctx, o.x - o.hw, o.y - 38, 2.2, 2.2);
      ellipse(ctx, o.x + o.hw, o.y - 38, 2.2, 2.2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawCocoa(ctx, o, t) {
    const bob = Math.sin(t * 3 + o.x * 0.05) * 2;
    const x = o.x, y = o.y;
    ctx.fillStyle = SHADOW;
    ctx.beginPath();
    ellipse(ctx, x + 3, y + 1, 9, 3);
    ctx.fill();
    const by = y - 6 + bob;
    ctx.fillStyle = `rgba(255, 196, 90, ${0.22 + 0.1 * Math.sin(t * 4)})`;
    ctx.beginPath();
    ellipse(ctx, x, by - 8, 15, 15);
    ctx.fill();
    ctx.fillStyle = '#d93c34';
    ctx.beginPath();
    rr(ctx, x - 5.5, by - 16, 11, 17, 3);
    ctx.fill();
    ctx.fillStyle = '#ad2a24';
    ctx.fillRect(x + 1.5, by - 14, 3, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 5.5, by - 10, 11, 3.2);
    ctx.fillStyle = '#7d8796';
    ctx.beginPath();
    rr(ctx, x - 4.5, by - 20, 9, 5, 1.5);
    ctx.fill();
    // steam
    ctx.strokeStyle = 'rgba(150, 170, 200, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const k of [-2, 2]) {
      const ph = t * 3 + k;
      ctx.moveTo(x + k, by - 22);
      ctx.bezierCurveTo(x + k + Math.sin(ph) * 3, by - 26, x + k - Math.sin(ph) * 3, by - 29, x + k, by - 33);
    }
    ctx.stroke();
  }

  drawFlake(ctx, o, t) {
    const bob = Math.sin(t * 3 + o.y * 0.05) * 2;
    const x = o.x, y = o.y - 12 + bob;
    ctx.fillStyle = SHADOW;
    ctx.beginPath();
    ellipse(ctx, x + 3, o.y + 1, 6, 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(110, 185, 255, 0.25)';
    ctx.beginPath();
    ellipse(ctx, x, y, 11, 11);
    ctx.fill();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(t * 1.2 + o.x);
    ctx.strokeStyle = '#2f86e0';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU, c = Math.cos(a), sn = Math.sin(a);
      ctx.moveTo(0, 0);
      ctx.lineTo(c * 7.5, sn * 7.5);
      const bx = c * 4.5, byy = sn * 4.5;
      ctx.moveTo(bx, byy);
      ctx.lineTo(bx + Math.cos(a + 0.8) * 2.6, byy + Math.sin(a + 0.8) * 2.6);
      ctx.moveTo(bx, byy);
      ctx.lineTo(bx + Math.cos(a - 0.8) * 2.6, byy + Math.sin(a - 0.8) * 2.6);
    }
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------- riders
  /** Board seen on the (foreshortened) ground plane, pointing along heading `a`. */
  drawBoard(ctx, a, P, ski = false) {
    ctx.save();
    ctx.scale(1, 0.55);
    ctx.rotate(Math.PI / 2 - a);
    if (ski) {
      ctx.fillStyle = P.board;
      ctx.strokeStyle = P.boardEdge;
      ctx.lineWidth = 1;
      for (const o of [-3.2, 3.2]) {
        ctx.beginPath();
        rr(ctx, -15, o - 1.5, 30, 3, 1.5);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = P.boardEdge;
      ctx.beginPath();
      rr(ctx, -17, -5.2, 34, 10.4, 5.2);
      ctx.fill();
      ctx.fillStyle = P.board;
      ctx.beginPath();
      rr(ctx, -15.8, -4, 31.6, 8, 4);
      ctx.fill();
      ctx.fillStyle = P.boardArt;
      ctx.fillRect(-2, -4, 4, 8);
      ctx.fillStyle = '#1b2134';
      ctx.fillRect(-9, -3, 3.4, 6);
      ctx.fillRect(5.6, -3, 3.4, 6);
    }
    ctx.restore();
  }

  /**
   * Stylised rider standing on the board. Origin = board centre on the ground.
   * f: { a (board heading on screen), crouch, lean, wide, back, arms }
   */
  drawFigure(ctx, P, f) {
    const phi = Math.PI / 2 - f.a;
    const fx = Math.cos(phi) * 7, fy = Math.sin(phi) * 7 * 0.55;
    const hipY = -15 + f.crouch * 5;
    const tw = 3.6 + 3 * f.wide;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // legs
    ctx.strokeStyle = P.pants;
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    for (const sgn of [-1, 1]) {
      const footX = fx * sgn, footY = fy * sgn - 1.5;
      const hx = sgn * tw * 0.45;
      const kx = (footX + hx) / 2 + sgn * (1 + f.crouch * 2.5);
      const ky = (footY + hipY) / 2 - f.crouch * 1.5;
      ctx.moveTo(footX, footY);
      ctx.lineTo(kx, ky);
      ctx.lineTo(hx, hipY);
    }
    ctx.stroke();

    ctx.save();
    ctx.translate(0, hipY);
    ctx.rotate(f.lean);
    // arms (behind torso when seen from the back)
    const drawArms = () => {
      let hl, hr;
      switch (f.arms) {
        case 'tuck': hl = [-4, -3]; hr = [4, -3]; break;
        case 'brake': hl = [-tw - 6, -14]; hr = [tw + 6, -14]; break;
        case 'grab': hl = [-tw - 7, -16]; hr = [3, -hipY - 3]; break;
        case 'poles': hl = [-tw - 4, -2]; hr = [tw + 4, -2]; break;
        case 'flail': hl = [-tw - 6, -18]; hr = [tw + 7, -17]; break;
        default: hl = [-tw - 7, -3]; hr = [tw + 7, -4];
      }
      ctx.strokeStyle = P.jacket;
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(-tw + 1, -11);
      ctx.quadraticCurveTo(-tw - 3, -8, hl[0], hl[1]);
      ctx.moveTo(tw - 1, -11);
      ctx.quadraticCurveTo(tw + 3, -8, hr[0], hr[1]);
      ctx.stroke();
      ctx.fillStyle = P.glove;
      ctx.beginPath();
      ellipse(ctx, hl[0], hl[1], 2.1, 2.1);
      ellipse(ctx, hr[0], hr[1], 2.1, 2.1);
      ctx.fill();
      if (f.arms === 'poles') {
        ctx.strokeStyle = '#3a4258';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(hl[0], hl[1]); ctx.lineTo(hl[0] - 3, -hipY + 2);
        ctx.moveTo(hr[0], hr[1]); ctx.lineTo(hr[0] + 3, -hipY + 2);
        ctx.stroke();
      }
    };
    drawArms();
    // torso
    ctx.fillStyle = P.jacket;
    ctx.beginPath();
    rr(ctx, -tw, -13.5, tw * 2, 15, 4.5);
    ctx.fill();
    ctx.fillStyle = P.shade;
    ctx.beginPath();
    rr(ctx, tw * 0.3, -12.5, tw * 0.62, 13, 3);
    ctx.fill();
    ctx.fillStyle = P.stripe;
    ctx.fillRect(-tw + 0.6, -8.2, tw * 2 - 1.2, 1.8);
    // head
    ctx.translate(0, -18.6);
    ctx.fillStyle = P.skin;
    ctx.beginPath();
    ellipse(ctx, 0, 0, 5.3, 5.3);
    ctx.fill();
    ctx.fillStyle = P.hat;
    ctx.beginPath();
    if (f.back) {
      ctx.arc(0, 0.5, 5.7, Math.PI * 0.95, Math.PI * 0.05);
    } else {
      ctx.arc(0, 0, 5.7, Math.PI, 0);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-5.9, -1.4, 11.8, 2.2);
    ctx.fillStyle = P.pom;
    ctx.beginPath();
    ellipse(ctx, 0, -6.4, 2.1, 2.1);
    ctx.fill();
    if (!f.back) {
      ctx.fillStyle = P.goggle;
      ctx.beginPath();
      rr(ctx, -4.8, 0.4, 9.6, 3.6, 1.7);
      ctx.fill();
      ctx.fillStyle = P.lens;
      ctx.beginPath();
      rr(ctx, -4, 1, 8, 2.4, 1.2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(-3, 1.2, 2, 0.9);
    } else {
      ctx.fillStyle = P.goggle;
      ctx.fillRect(-5.4, 0.9, 10.8, 1.4);
    }
    ctx.restore();
  }

  drawRider(ctx, game, r, t) {
    const P = RIDER_PAL;
    const blink = r.invuln > 0 && Math.floor(t * 14) % 2 === 0;
    // ground shadow
    ctx.fillStyle = 'rgba(56, 86, 140, 0.24)';
    ctx.beginPath();
    const shk = 1 / (1 + r.z / 70);
    ellipse(ctx, r.x + 4 + r.z * 0.35, r.y + 2 + r.z * 0.12, 14 * shk, 5 * shk);
    ctx.fill();
    if (blink) ctx.globalAlpha = 0.45;
    ctx.save();
    ctx.translate(r.x, r.y - r.z);
    if (r.crashed > 0) {
      // tumble -> lie in the snow -> get back up
      const tt = r.tumble;
      let rot;
      if (tt < 0.55) rot = (tt / 0.55) * (TAU + Math.PI / 2);
      else if (tt < 1.02) rot = Math.PI / 2;
      else rot = (Math.PI / 2) * (1 - (tt - 1.02) / 0.28);
      rot = Math.max(0, rot) * r.tumbleDir;
      ctx.translate(0, -9);
      ctx.rotate(rot);
      ctx.translate(0, 9);
      this.drawBoard(ctx, r.ang + tt * 6 * r.tumbleDir * (tt < 0.55 ? 1 : 0), P);
      this.drawFigure(ctx, P, { a: r.ang, crouch: 0.6, lean: 0, wide: 1, back: false, arms: 'flail' });
      ctx.restore();
      if (tt > 0.5 && tt < 1.1) this.drawDizzy(ctx, r.x + r.tumbleDir * 14, r.y - 12, t);
      ctx.globalAlpha = 1;
      return;
    }
    const spin = r.air ? r.spin : 0;
    const a = r.ang + spin;
    const c = Math.cos(spin);
    const scale = 1 + r.z / 260;
    ctx.scale(scale, scale);
    this.drawBoard(ctx, a, P);
    let arms = 'out';
    if (r.air && r.grab > 0) arms = 'grab';
    else if (r.tuck && !r.air) arms = 'tuck';
    else if (r.brake && !r.air) arms = 'brake';
    const wide = 0.25 + 0.75 * Math.abs(Math.sin(a)) * 0.6 + 0.4 * Math.abs(c);
    this.drawFigure(ctx, P, {
      a,
      crouch: arms === 'grab' ? 1 : r.tuck && !r.air ? 1 : r.air ? 0.4 : 0.25 + r.carve * 0.4,
      lean: r.lean,
      wide: clamp(wide, 0.3, 1),
      back: c < -0.1,
      arms
    });
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  drawDizzy(ctx, x, y, t) {
    ctx.fillStyle = '#ffcf3a';
    for (let i = 0; i < 3; i++) {
      const a = t * 5 + (i * TAU) / 3;
      const px = x + Math.cos(a) * 9, py = y - 6 + Math.sin(a) * 3;
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const aa = -Math.PI / 2 + (k * TAU * 2) / 5;
        const fn = k ? 'lineTo' : 'moveTo';
        ctx[fn](px + Math.cos(aa) * 2.6, py + Math.sin(aa) * 2.6);
      }
      ctx.fill();
    }
  }

  drawNPC(ctx, n) {
    const P = NPC_PAL[n.pal];
    ctx.fillStyle = 'rgba(56, 86, 140, 0.22)';
    ctx.beginPath();
    ellipse(ctx, n.x + 4, n.y + 2, 13, 4.5);
    ctx.fill();
    ctx.save();
    ctx.translate(n.x, n.y);
    const ski = n.kind === 'ski';
    if (n.down > 0) {
      ctx.translate(0, -9);
      ctx.rotate((Math.PI / 2) * n.tumbleDir);
      ctx.translate(0, 9);
    }
    this.drawBoard(ctx, n.ang, P, ski);
    this.drawFigure(ctx, P, {
      a: ski ? 0 : n.ang, crouch: 0.35, lean: n.lean, wide: ski ? 0.85 : clamp(0.3 + Math.abs(Math.sin(n.ang)), 0.3, 1),
      back: false, arms: ski ? 'poles' : (n.down > 0 ? 'flail' : 'out')
    });
    ctx.restore();
  }

  // ---------------------------------------------------------------- fx
  drawParticles(ctx, ps) {
    for (const p of ps.items) {
      if (!p.alive) continue;
      const k = p.life / p.max;
      const y = p.y - p.z;
      if (p.kind === P_SNOW) {
        ctx.globalAlpha = Math.min(1, k * 1.6);
        ctx.fillStyle = 'rgba(140, 170, 212, 0.75)';
        ctx.beginPath();
        ellipse(ctx, p.x + 0.7, y + 0.9, p.size, p.size);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ellipse(ctx, p.x, y, p.size * 0.92, p.size * 0.92);
        ctx.fill();
      } else if (p.kind === P_CLOUD) {
        ctx.globalAlpha = Math.min(1, k * 1.4);
        ctx.fillStyle = '#c9d7e8';
        ctx.beginPath();
        ellipse(ctx, p.x + 1.5, y + 2, p.size, p.size);
        ctx.fill();
        ctx.fillStyle = '#fbfdff';
        ctx.beginPath();
        ellipse(ctx, p.x, y, p.size, p.size);
        ctx.fill();
      } else {
        ctx.globalAlpha = Math.min(1, k * 2);
        ctx.fillStyle = p.kind === P_GOLD ? '#ffb02e' : '#3d9cf0';
        const r = p.size * (0.6 + 0.4 * Math.sin(k * 20));
        ctx.beginPath();
        ctx.moveTo(p.x, y - r * 1.8); ctx.lineTo(p.x + r * 0.45, y); ctx.lineTo(p.x, y + r * 1.8); ctx.lineTo(p.x - r * 0.45, y);
        ctx.moveTo(p.x - r * 1.8, y); ctx.lineTo(p.x, y - r * 0.45); ctx.lineTo(p.x + r * 1.8, y); ctx.lineTo(p.x, y + r * 0.45);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  drawAvalanche(ctx, av, L, T, vw, vh, t) {
    const fy = av.y;
    if (fy < T - 110) return;
    const x0 = L - 80, x1 = L + vw + 80;
    // shadow cast on the snow ahead
    const g = ctx.createLinearGradient(0, fy, 0, fy + 110);
    g.addColorStop(0, 'rgba(70, 100, 160, 0.32)');
    g.addColorStop(1, 'rgba(70, 100, 160, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x0, fy, x1 - x0, 110);
    // main body
    const top = T - 80;
    if (fy - 40 > top) {
      const bg = ctx.createLinearGradient(0, top, 0, fy);
      bg.addColorStop(0, '#e3ebf5');
      bg.addColorStop(1, '#f3f7fc');
      ctx.fillStyle = bg;
      ctx.fillRect(x0, top, x1 - x0, fy - 30 - top);
    }
    const step = 46;
    const i0 = Math.floor(x0 / step) - 1, i1 = Math.ceil(x1 / step) + 1;
    const row = (dy, rad, amp, color, phase) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        const bx = i * step + Math.sin(t * 1.3 + i * 2.1 + phase) * 9;
        const by = fy + dy + Math.sin(t * 2.2 + i * 1.7 + phase) * amp;
        const r = rad + Math.sin(t * 1.9 + i * 0.9 + phase) * rad * 0.22;
        ctx.moveTo(bx + r, by);
        ctx.arc(bx, by, r, 0, TAU);
      }
      ctx.fill();
    };
    // churning volume: rows of billows all the way up the visible mass
    const span = fy - top;
    const rows = Math.min(12, Math.floor(span / 70));
    for (let k = rows; k >= 1; k--) {
      const dy = -k * 70 + ((t * 40) % 70);
      if (fy + dy < top - 40) continue;
      row(dy - 10, 42, 10, '#dce5ef', k * 1.9);
      row(dy - 22, 40, 10, '#eff4f9', k * 2.7);
    }
    // front edge
    row(4, 34, 12, '#b7c8de', 0);
    row(-6, 31, 12, '#f8fbff', 0.6);
    row(-14, 18, 8, '#ffffff', 1.2);
  }

  drawSnowfall(ctx, game) {
    const W = this.cssW, H = this.cssH;
    const cam = game.cam;
    let dx = 0, dy = 0;
    if (this.lastCam) {
      dx = (cam.x - this.lastCam.x) * this.scale;
      dy = (cam.y - this.lastCam.y) * this.scale;
      if (Math.abs(dx) > W || Math.abs(dy) > H) { dx = 0; dy = 0; }
    } else this.lastCam = { x: 0, y: 0 };
    this.lastCam.x = cam.x;
    this.lastCam.y = cam.y;
    const t = game.time;
    for (const f of this.flakes) {
      f.x -= (dx * 0.35 * f.s) / W;
      f.y += (0.4 * f.s - dy * 0.35 * f.s) / H;
      f.x = ((f.x % 1) + 1) % 1;
      f.y = ((f.y % 1) + 1) % 1;
      const px = f.x * W + Math.sin(t * 0.9 + f.ph) * 10;
      const py = f.y * H;
      const r = f.s * 1.7 * Math.max(1, this.ui);
      ctx.fillStyle = 'rgba(120, 150, 195, 0.35)';
      ctx.beginPath();
      ellipse(ctx, px + 0.8, py + 0.8, r, r);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.beginPath();
      ellipse(ctx, px, py, r, r);
      ctx.fill();
    }
  }

  drawDanger(ctx, game, t) {
    const W = this.cssW, H = this.cssH;
    if (game.phase === 'dying' || game.phase === 'dead') {
      const k = clamp((game.dieT - 0.3) / 1.5, 0, 1) * 0.35;
      ctx.fillStyle = `rgba(244, 248, 253, ${k})`;
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const p = game.avProximity;
    if (p > 0.55) {
      // pulsing red frame
      const k = (p - 0.55) / 0.45;
      const pulse = 0.55 + 0.45 * Math.sin(t * (6 + k * 6));
      const e = 26 * this.ui;
      const a = 0.4 * k * pulse;
      const edge = (x0, y0, x1, y1, x, y, w, h) => {
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, `rgba(225, 50, 50, ${a})`);
        g.addColorStop(1, 'rgba(225, 50, 50, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h);
      };
      edge(0, 0, 0, e, 0, 0, W, e);
      edge(0, H, 0, H - e, 0, H - e, W, e);
      edge(0, 0, e, 0, 0, 0, e, H);
      edge(W, 0, W - e, 0, W - e, 0, e, H);
    }
  }

  // ---------------------------------------------------------------- text
  text(ctx, s, x, y, size, opt = {}) {
    ctx.font = `${opt.weight || 700} ${size}px ${FONT}`;
    ctx.textAlign = opt.align || 'left';
    ctx.textBaseline = opt.baseline || 'alphabetic';
    if (opt.stroke) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = opt.strokeW || Math.max(2, size * 0.16);
      ctx.strokeStyle = opt.stroke;
      ctx.strokeText(s, x, y);
    }
    ctx.fillStyle = opt.color || '#ffffff';
    ctx.fillText(s, x, y);
  }

  panel(ctx, x, y, w, h, r = 12, fill = 'rgba(16, 34, 64, 0.62)') {
    ctx.fillStyle = fill;
    ctx.beginPath();
    rr(ctx, x, y, w, h, r);
    ctx.fill();
  }

  drawPopups(ctx, game, camL, camT) {
    const u = this.ui;
    for (const p of game.popups) {
      const k = p.t / p.life;
      const pop = p.t < 0.12 ? 0.6 + (p.t / 0.12) * 0.55 : p.t < 0.22 ? 1.15 - ((p.t - 0.12) / 0.1) * 0.15 : 1;
      const alpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      let x, y;
      if (p.screen) {
        x = this.cssW / 2;
        y = this.cssH * 0.52 - p.t * 12;
      } else {
        x = clamp((p.x - camL) * this.scale, 70 * u, this.cssW - 70 * u);
        y = (p.y - camT) * this.scale - p.t * 46;
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.scale(pop, pop);
      const size = (p.screen && p.big ? 44 : p.big ? 26 : 20) * u;
      const stroke = 'rgba(14, 30, 58, 0.85)';
      if (p.text) this.text(ctx, p.text, 0, 0, size, { weight: 900, align: 'center', color: p.color, stroke, strokeW: size * 0.2 });
      if (p.sub) this.text(ctx, p.sub, 0, (p.text ? size * 0.95 : 0), size * 0.68, { weight: 800, align: 'center', color: '#ffffff', stroke, strokeW: size * 0.16 });
      ctx.restore();
    }
  }

  drawHUD(ctx, game, ui) {
    const u = this.ui, W = this.cssW;
    const pad = 10 * u;
    // left: distance + score
    const lw = 150 * u, lh = 58 * u;
    this.panel(ctx, pad, pad, lw, lh, 12 * u);
    this.text(ctx, `${Math.floor(game.distance)} м`, pad + 12 * u, pad + 27 * u, 24 * u, { weight: 900 });
    this.text(ctx, `Очки: ${game.score}`, pad + 12 * u, pad + 48 * u, 14 * u, { weight: 700, color: '#bfe3ff' });

    // right: speed (+ mute) — below the on-screen buttons on touch devices
    const rw = 104 * u, rh = 40 * u;
    const ry = this.touch ? pad + 52 : pad;
    const rx = W - pad - rw;
    this.panel(ctx, rx, ry, rw, rh, 12 * u);
    this.text(ctx, `${game.kmh}`, rx + 12 * u, ry + 27 * u, 21 * u, { weight: 900 });
    ctx.font = `900 ${21 * u}px ${FONT}`;
    const nw = ctx.measureText(`${game.kmh}`).width;
    this.text(ctx, 'км/год', rx + 16 * u + nw, ry + 26 * u, 11 * u, { weight: 700, color: '#bfe3ff' });
    if (ui.muted) this.drawMuteIcon(ctx, rx + rw - 18 * u, ry + rh / 2, 7 * u);

    // avalanche proximity
    let y = Math.max(pad + lh, W >= 640 ? 0 : ry + rh) + 8 * u;
    const av = game.av;
    if (av.active || av.warned) {
      const wide = W >= 640;
      const bw = wide ? Math.min(300 * u, W - 2 * (lw + 2 * pad) - 20) : Math.min(W - 2 * pad, 340 * u);
      const bx = (W - bw) / 2;
      const by = wide ? pad : y;
      const bh = 40 * u;
      const prox = av.active ? game.avProximity : 0;
      this.panel(ctx, bx, by, bw, bh, 12 * u);
      const gapM = av.active ? Math.max(0, Math.round(game.avGap / UPM)) : null;
      const label = av.active ? `Лавина: ${gapM} м` : 'Лавина наближається';
      this.text(ctx, label, bx + 12 * u, by + 16 * u, 12 * u, { weight: 800, color: prox > 0.6 ? '#ffb0a6' : '#ffffff' });
      const tx = bx + 12 * u, tw = bw - 24 * u, ty = by + 23 * u, th = 8 * u;
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      rr(ctx, tx, ty, tw, th, th / 2);
      ctx.fill();
      if (prox > 0) {
        const pulse = prox > 0.7 ? 0.75 + 0.25 * Math.sin(game.time * 12) : 1;
        const r = Math.round(120 + 135 * prox), gg = Math.round(200 - 140 * prox);
        ctx.fillStyle = `rgba(${r}, ${gg}, 80, ${pulse})`;
        ctx.beginPath();
        rr(ctx, tx, ty, Math.max(th, tw * prox), th, th / 2);
        ctx.fill();
      }
      if (!wide) y = by + bh + 8 * u;
    }

    // combo
    if (game.combo > 1 && game.comboT > 0) {
      const text = `Комбо ×${Math.min(game.combo, 5)}`;
      const cw = 116 * u, ch = 30 * u;
      const cx = pad;
      this.panel(ctx, cx, y, cw, ch, 10 * u, 'rgba(70, 40, 10, 0.62)');
      this.text(ctx, text, cx + 10 * u, y + 20 * u, 15 * u, { weight: 900, color: '#ffd84a' });
      ctx.fillStyle = '#ffd84a';
      ctx.fillRect(cx + 8 * u, y + ch - 4 * u, (cw - 16 * u) * clamp(game.comboT / 5, 0, 1), 2 * u);
    }

    // off-screen avalanche arrow
    if (av.active && game.phase === 'run') {
      const frontY = (av.y - game.cam.y) * this.scale;
      if (frontY < 0 && game.avProximity > 0.25) {
        const k = game.avProximity;
        const ax = W / 2, ay = (W >= 640 ? pad + 48 * u : y + 6 * u) + 6 * u;
        ctx.fillStyle = `rgba(255, 110, 90, ${0.5 + 0.5 * Math.sin(game.time * 10) * k})`;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + 9 * u, ay + 10 * u);
        ctx.lineTo(ax - 9 * u, ay + 10 * u);
        ctx.fill();
      }
    }
  }

  drawMuteIcon(ctx, x, y, s) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x - s, y - s * 0.4);
    ctx.lineTo(x - s * 0.4, y - s * 0.4);
    ctx.lineTo(x + s * 0.2, y - s);
    ctx.lineTo(x + s * 0.2, y + s);
    ctx.lineTo(x - s * 0.4, y + s * 0.4);
    ctx.lineTo(x - s, y + s * 0.4);
    ctx.fill();
    ctx.strokeStyle = '#ff7a6b';
    ctx.lineWidth = Math.max(1.5, s * 0.25);
    ctx.beginPath();
    ctx.moveTo(x + s * 0.5, y - s * 0.5); ctx.lineTo(x + s * 1.2, y + s * 0.5);
    ctx.moveTo(x + s * 1.2, y - s * 0.5); ctx.lineTo(x + s * 0.5, y + s * 0.5);
    ctx.stroke();
  }

  // ---------------------------------------------------------------- screens
  card(ctx, w, h, yc) {
    const x = (this.cssW - w) / 2, y = yc - h / 2;
    ctx.fillStyle = 'rgba(10, 24, 48, 0.25)';
    ctx.beginPath();
    rr(ctx, x + 4, y + 6, w, h, 20 * this.ui);
    ctx.fill();
    this.panel(ctx, x, y, w, h, 20 * this.ui, 'rgba(14, 32, 62, 0.86)');
    return { x, y };
  }

  drawTitleLogo(ctx, cx, y, u) {
    const size = 46 * u;
    ctx.save();
    ctx.translate(cx, y);
    ctx.rotate(-0.05);
    this.text(ctx, 'POWDER', 0, 0, size, { weight: 900, align: 'center', color: '#ffffff', stroke: '#ff6a3d', strokeW: size * 0.14 });
    this.text(ctx, 'RUN', 0, size * 0.92, size * 0.9, { weight: 900, align: 'center', color: '#8fdcff', stroke: '#16b3a2', strokeW: size * 0.12 });
    ctx.restore();
  }

  drawTitle(ctx, game, ui) {
    const u = this.ui, W = this.cssW, H = this.cssH;
    ctx.fillStyle = 'rgba(12, 30, 60, 0.2)';
    ctx.fillRect(0, 0, W, H);
    const touch = this.touch;
    const lines = touch
      ? [['◀ ▶', 'поворот дошки'], ['▼', 'присісти й розігнатися'], ['▲', 'гальмувати'], ['★', 'стрибок, у повітрі — ґреб'], ['◀ ▶ у повітрі', 'оберти 180°/360°…']]
      : [['← →', 'поворот дошки'], ['↓', 'прямо вниз і розгін'], ['↑', 'гальмувати'], ['Пробіл', 'стрибок, у повітрі — ґреб'], ['← → у повітрі', 'оберти 180°/360°…'], ['P · M', 'пауза · звук']];
    const lh = 21 * u;
    const w = Math.min(400 * u, W - 24);
    const h = 150 * u + lines.length * lh + 92 * u;
    const yc = Math.min(H / 2, H - h / 2 - (touch ? 150 : 16));
    const { y } = this.card(ctx, w, h, Math.max(h / 2 + 8, yc));
    let cy = y + 58 * u;
    this.drawTitleLogo(ctx, W / 2, cy, u);
    cy += 72 * u;
    this.text(ctx, 'Мчи вниз схилом і тікай від лавини!', W / 2, cy, 14 * u, { weight: 700, align: 'center', color: '#ffd84a' });
    cy += 30 * u;
    const kx = (W - w) / 2 + 22 * u;
    const dx = kx + (touch ? 110 : 116) * u;
    for (const [k, d] of lines) {
      this.text(ctx, k, kx, cy, 13 * u, { weight: 900, color: '#8fdcff' });
      this.text(ctx, d, dx, cy, 13 * u, { weight: 600, color: '#e8f1ff' });
      cy += lh;
    }
    cy += 10 * u;
    this.text(ctx, `Рекорд: ${ui.best}`, W / 2, cy, 15 * u, { weight: 800, align: 'center', color: '#ffffff' });
    cy += 34 * u;
    const blink = 0.55 + 0.45 * Math.sin(game.time * 4);
    ctx.globalAlpha = blink;
    this.text(ctx, touch ? 'Торкнись ★ або екрана, щоб почати' : 'Натисни Пробіл, щоб почати', W / 2, cy, 16 * u, { weight: 900, align: 'center', color: '#ffffff' });
    ctx.globalAlpha = 1;
  }

  drawPause(ctx, ui) {
    const u = this.ui, W = this.cssW, H = this.cssH;
    ctx.fillStyle = 'rgba(10, 22, 44, 0.45)';
    ctx.fillRect(0, 0, W, H);
    const w = Math.min(320 * u, W - 24), h = 130 * u;
    const { y } = this.card(ctx, w, h, H * 0.42);
    this.text(ctx, 'Пауза', W / 2, y + 56 * u, 34 * u, { weight: 900, align: 'center' });
    this.text(ctx, this.touch ? 'Торкнись ★ або ❚❚, щоб грати далі' : 'Пробіл або P — грати далі', W / 2, y + 94 * u, 14 * u, { weight: 700, align: 'center', color: '#bfe3ff' });
  }

  drawOver(ctx, game, ui) {
    const u = this.ui, W = this.cssW, H = this.cssH;
    ctx.fillStyle = 'rgba(10, 22, 44, 0.22)';
    ctx.fillRect(0, 0, W, H);
    const w = Math.min(360 * u, W - 24), h = (ui.newRecord ? 300 : 270) * u;
    const yc = Math.min(H * 0.45, H - h / 2 - (this.touch ? 150 : 16));
    const { y } = this.card(ctx, w, h, Math.max(h / 2 + 8, yc));
    let cy = y + 46 * u;
    this.text(ctx, 'Лавина наздогнала!', W / 2, cy, 24 * u, { weight: 900, align: 'center', color: '#ff8a7a' });
    cy += 30 * u;
    if (ui.newRecord) {
      const pulse = 1 + 0.06 * Math.sin(ui.overT * 6);
      ctx.save();
      ctx.translate(W / 2, cy + 4 * u);
      ctx.scale(pulse, pulse);
      this.panel(ctx, -86 * u, -16 * u, 172 * u, 30 * u, 15 * u, '#ffd84a');
      this.text(ctx, 'Новий рекорд!', 0, 5 * u, 16 * u, { weight: 900, align: 'center', color: '#3a2500' });
      ctx.restore();
      cy += 34 * u;
    }
    this.text(ctx, 'Рахунок', W / 2, cy + 6 * u, 13 * u, { weight: 700, align: 'center', color: '#bfe3ff' });
    cy += 52 * u;
    this.text(ctx, `${game.score}`, W / 2, cy, 46 * u, { weight: 900, align: 'center', color: ui.newRecord ? '#ffd84a' : '#ffffff' });
    cy += 30 * u;
    const st = game.stats;
    this.text(ctx, `Відстань: ${Math.floor(game.distance)} м   ·   Бонуси: ${game.points}`, W / 2, cy, 13 * u, { weight: 700, align: 'center', color: '#e8f1ff' });
    cy += 21 * u;
    this.text(ctx, `Трюки: ${st.tricks}   ·   Ворота: ${st.gates}   ·   Падіння: ${st.crashes}`, W / 2, cy, 13 * u, { weight: 700, align: 'center', color: '#e8f1ff' });
    cy += 26 * u;
    this.text(ctx, `Рекорд: ${ui.best}`, W / 2, cy, 15 * u, { weight: 800, align: 'center', color: '#ffffff' });
    cy += 32 * u;
    if (ui.overT > 1) {
      ctx.globalAlpha = 0.55 + 0.45 * Math.sin(ui.overT * 4);
      this.text(ctx, this.touch ? 'Торкнись, щоб спробувати ще' : 'Пробіл — ще раз', W / 2, cy, 16 * u, { weight: 900, align: 'center' });
      ctx.globalAlpha = 1;
    }
  }
}
